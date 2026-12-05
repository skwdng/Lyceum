# 思弈阁 · 回归审计（2026-12-05）：对局节奏 6–8 秒 与「超时兜底 + 真实回复」双气泡

> 审计基线：`D:\siyige` HEAD = `49bead7`（含 `20335c1` / `829a870` / `e653894`），审计开始时工作区干净。
> 范围：只读静态审计 + 本地实跑探针。**线上只发了 4 个只读 GET**（`/api/health`、`/v2/index.html`、入口 JS、入口 CSS），没有注册、没有开局、没有消耗 demo 余额。
> 行号一律指上述 HEAD 的文件行号。

---

## 结论（一句话）

**节奏与双气泡可以放行**：线上跑的确实是含三个修复的版本（静态产物与本地 HEAD 逐字节相同），本地实测相邻 AI 发言 6022/6039 ms 落在 6–8 秒带内，`20335c1` 的两处 `remove` 覆盖了正常成功 / 重试放弃 / 异常 / 重启四个出口，兜底与真实回复在库里不会同回合共存、在界面上也只会显示一条。**但有一处不阻塞上线的残留缺陷要排期**：生成状态（`generating` / `genStartedAt`）以 `matchId` 为键而不是 `(matchId, step)`，慢模型下会出现「兜底连发、真实回复被丢弃、可见间隔劣化到约 19 秒」，并且旧任务的 `finally` 有机会把**下一步**的兜底计时一起清掉（详见 A1/A2 与风险 R1/R2）。**现在不需要部署**。

---

## A. `genStartedAt` 的全部点位与出口覆盖

### A.1 全部 set / get / remove（全仓只此 6 处）

| 位置 | 代码 | 作用 |
|---|---|---|
| `MatchService.java:307` | `private final Map<String, Long> genStartedAt = new ConcurrentHashMap<>()` | 唯一声明；纯内存，不落库 |
| `MatchService.java:308` | `AI_FALLBACK_AFTER_MS = 15_000L` | 兜底阈值 |
| **set** `MatchService.java:470` | `genStartedAt.put(id, System.currentTimeMillis())` | 在 `submitAi` 里、`generating.add(id)` 成功之后 |
| **get** `MatchService.java:338` | `Long at = genStartedAt.get(id)` | 唯一读取点，在 `aiTimedOut` |
| **remove** `MatchService.java:322` | `genStartedAt.remove(id)` | `fallbackAi` 开头（插兜底**之前**） |
| **remove** `MatchService.java:480` | `genStartedAt.remove(id)` | 重试 >3 次判 ABANDONED 分支（`20335c1` 新增） |
| **remove** `MatchService.java:532` | `genStartedAt.remove(id)` | 生成任务的 `finally`（`20335c1` 新增） |

### A.2 阈值在哪读、怎么比

```java
// MatchService.java:337-340
private boolean aiTimedOut(String id) {
    Long at = genStartedAt.get(id);
    return at != null && System.currentTimeMillis() - at > AI_FALLBACK_AFTER_MS;   // >15_000ms，严格大于
}
```

- 调用点只有两处：`MatchService.java:437`（老 BUZZ 分支）与 `:454`（正常 AI 步）。判定句式都是 `if (aiTimedOut(id)) { fallbackAi(...); return; }`。
- **只有 `tick` 能问这个问题**，而 `tickOne` 在 `MatchService.java:406` 先做 `if (Instant.now().isBefore(deadline)) return;`。所以顺序恒为：**deadline 到 → 提交生成（470 打时间戳）→ 至少 15 秒后 tick 才可能判超时**。用户可见的兜底最早出现在「本步 deadline + 15 秒」。
- `tick` 是 `@Scheduled(fixedDelay = 250)`（`:345-351`），扫描精度 250ms。

### A.3 出口覆盖矩阵

| 出口 | 是否清理 | 证据 | 判定 |
|---|---|---|---|
| 正常成功 | 是 | `:526 advance(...)` → `:531 generating.remove` → `:532 genStartedAt.remove`（同一 `finally`） | 覆盖。注意**先清 `generating`、后清 `genStartedAt`**，两者之间有纳秒级窗口（见 A1） |
| 异常（模型报错 / 插入失败） | 是 | `:528 catch` 只记日志，`:530-533 finally` 清理 | 覆盖 |
| 重试放弃（同一步第 4 次） | 是 | `:476-483`：`attempts.remove` → `generating.remove` → `genStartedAt.remove` → `finishMatch(ABANDONED)` | 覆盖（`20335c1` 补的正是这里） |
| 超时兜底本身 | 是 | `:321-322` 在插兜底与 `advance` **之前**清 | 覆盖；顺序正确（先清再推进，避免下一步读到上一步的旧值） |
| 用户主动结束对局（`DELETE /api/matches/{id}` → `abandon`） | **无显式清理** | `:1185-1198` 只做 CAS 收尾 + 清 `attempts`（`:1196`），不碰 `generating` / `genStartedAt` | 实际仍被覆盖：在飞的生成任务总会走 `:530 finally`。副作用见风险 R5 |
| 进程重启后内存残留 | 天然为空 | `:307` 是纯内存 `ConcurrentHashMap`，`@PreDestroy` 只 `aiPool.shutdownNow()`（`:313-316`），没有跨进程持久化；重启后 `generating` 为空、`genStartedAt` 为空 | 覆盖（重启后 tick 会重新 `submitAi`） |

### A.4 仍然可能误判 / 漏判的路径

**A1（关键，漏判）：旧任务的 `finally` 会清掉下一步刚写的时间戳。**
键只有 `matchId`，所以"清"这个动作不认领自己的归属。设旧任务总时长 `D`（分析 12s + 生成 25s = 37s 上限，`AiService.java:649` / `:622` / `:628`），兜底触发点 `F = S + 15s`（S 为生成开始），下一步的生成开始 `P ≈ F + 4~6s`：

```
S+0     step N 生成开始              → genStartedAt = S
S+15    tick 判超时 → fallbackAi：清 generating + genStartedAt(:321-322)，插兜底，advance 到 N+1
S+19~21 step N+1 生成开始            → genStartedAt = P
S+D     旧任务跑完 → finally(:531-532) 无条件 remove(id)
        ⇒ 若 D ∈ (15s, P+15s)，被清掉的是 **N+1 的 P**：
          N+1 从此不再有 15 秒兜底，只能干等模型自己回来（最长约 37 秒，期间界面没有任何兜底）
```

- **危险带是 `D ∈ (15s, 19~21s)`**，也就是"模型刚好慢一点、16–20 秒回来"这一档——比它更快就不触发兜底，比它更慢（如 37 秒）则旧任务是在 N+1 自己兜底之后才结束，清到的是一条已经被用掉的旧值，没有副作用。
- 本次慢模型实测正落在后一种（`D≈37s`），所以**没有观测到该症状**（`raw/20261205-190502-live.json` 里三步都正常兜底）——这是"没撞上"，不是"不存在"。
- `:531` 与 `:532` 相邻两行之间还有同一形态的窄窗（纳秒级，仅当 tick 恰好在两行之间插进来）。

**A2（关键，串行化失效）：兜底把 `generating` 放掉，但没取消在飞的任务。**
`fallbackAi:321` 的 `generating.remove(id)` 让 tick 认为"这场没人生成"，于是下一步立刻又能 `submitAi`。结果是**同一个对局同时有 2–3 路生成在跑**。本地实测（`scripts/regress/raw/local-server-slow-llm.log`、`raw/slow-llm.log`）：75 秒内模型桩收到 12 个请求，`ai-gen` 线程在 19:04:21 / 19:04:40 / 19:04:59 交错打「对手发言分析失败」，即同一场存在重叠生成。后果是 token 翻倍 + A1 的清理串台；**不会**产生同回合两条发言（`:506 hasTurn` 挡住了）。

**A3（边角）：`aiPool.submit` 被拒时残留。**
`:470` 已经 `put`，若 `:484 aiPool.submit` 抛 `RejectedExecutionException`（只可能在 `@PreDestroy shutdownNow()` 之后），`:530 finally` 永不执行 → 该 `matchId` 永久残留 → 此后每次 tick 都直接判超时并插兜底。停机瞬间才有意义，但属于未处理异常（`tick` 的 `:349 catch` 只记 warn）。

**A4（口径）：15 秒阈值与 25 秒模型超时重叠。**
`AiService.java:432/622/628` 单次生成超时 25 秒，`LlmClient.java:32-33` 连接超时 10 秒。所以模型真正卡住时，**15 秒兜底必然先于 25 秒的失败超时发生**——handoff §3 说这是"预期"，但代价是真实回复被丢弃（见 B2）。

---

## B. 双气泡防线

### B.1 两条路径怎么落库、怎么推前端

| | 兜底发言 | 真实回复 |
|---|---|---|
| 入口 | `MatchService.fallbackAi` `:319-335` | `MatchService.submitAi` 的线程池任务 `:484-534` |
| 落库 | `:325 insertTurn(id, step+1, seat, seg, 兜底句, "TEMPLATE", "timeout")` | `:508 insertTurn(..., "OK"\|"TEMPLATE", "ai", aiReason)` |
| 前置去重 | `:323 if (!store.hasTurn(id, step+1))` | `:506 boolean already = store.hasTurn(id, step+1); if (!already)` |
| 推送 | `:332 hub.emit(id,"turn",{...,"fallback":true})` | `:520 hub.emit(id,"turn",{...})` — **在 `if (!already)` 之外，即使没落库也会发一次** |
| 推进 | `:334 advance(...)` → `advance:636` CAS `updateStepIf(step → next)` | `:526 advance(...)`，同一 CAS：后到的那个 `updateStepIf` 返回 0 直接 return（`:637-638`） |

**幂等键**：应用层是 `(match_id, step)`，靠 `Store.hasTurn`（`Store.java:302-307`）先查后插；步进靠 `Store.updateStepIf` 的 `where id=? and step=?` CAS（`Store.java:210-221`）。
**数据库层没有唯一约束**：`schema-mysql-full.sql:102` 是 `key ix_turn (match_id, step)`——普通索引，不是 unique。所以"同回合两条"在 DB 层是**允许**的，防线全在应用层（先查后插存在 TOCTOU 窗，见风险 R4）。

### B.2 「超时兜底」标签怎么渲染，会不会和真实发言同时出现

- 标签位置 `MatchView.vue:1018`，条件是 `t.degraded` **且** `t.text.includes('对方暂未回应')`；不满足正文嗅探时同一条降级显示为「离线草稿」。
- `t.degraded` 来自 `debate.js:303`：`!!t.degraded || t.status === 'TEMPLATE'`——即**只认 status**，兜底落库的 status 正是 `TEMPLATE`。
- 后端在 `:331` 带了 `"fallback": true`，但**前端全仓没有任何地方读这个字段**（`web/src/**` grep `fallback` 只命中 ReviewView 的局部变量）。也就是说：**标签靠正文里那句「对方暂未回应」识别**，兜底文案一改，标签就退回「离线草稿」。
- 能不能同时出现，分三种情况：
  1. **同 step + 同 seat**（正常单人/房间路径，`:437/:454` 传的都是 `cur.seat()`）：前端 `turnsView` 在 `debate.js:250-255` 按 `step|seat` 去重并**保留最后一条**（`sorted.reverse()` 后先到先留），`v-for` 的 `:key` 也是同一个键（`MatchView.vue:1009`）。⇒ 界面上只有一条；若两条都在库里，显示的是后插入的那条（`store.turns` 按 `id` 升序，`Store.java:309-314`）。**复盘/库里仍是两条**。
  2. **同 step + 不同 seat**：只可能出现在老 BUZZ 对局——`:437` 兜底用 `cur.seat()`，`:438` 真实生成用 `aiSeat`，两者不同 ⇒ 去重键不同 ⇒ **真的会渲染成两个气泡**。（`advance:616` 现在把 `isBuzz` 恒置 false，新对局不会再进这条分支。）
  3. **不同 step**（就是 handoff §3 记录的历史症状）：`兜底(step N)` 紧跟 `真实回复(step N+1)`，本来就是两条合法发言，去重管不到——**只能靠 6–8 秒间隔让它看起来正常**。这才是 `20335c1` 真正修掉的东西。

**小结**：真正挡住双气泡的是「兜底不再误触发（`20335c1`）+ 兜底后仍有 6–8 秒间隔（`aiDeadline`）+ 应用层 `hasTurn` + 步进 CAS」；前端去重只是最后一道"让重复看不见"的兜底，不是主防线。

### B.3 一个附带发现（会被误算成"有真人队友"）

`MatchService.java:925-935` 的 `hasTeammate` 用 `!"ai".equalsIgnoreCase(input_type)` 认定"真人队友"，而兜底行落的是 `input_type = "timeout"`。单人局里同侧 AI 席位（如 A2）一旦走兜底，`hasTeammate` 就会返回 true，把 `finish()` 里 `:974-977` 的**协同维从 60 中性基线改成按协同分算**（无队友内容时基本是 0）。本次慢模型实测的第 3 条就是 `step3 A2 fallback`，可直接复现。建议改成 `!"ai".equals(input) && !"timeout".equals(input)`。

---

## C. 节奏 6–8 秒的实现位置

**结论：完全在后端（`deadline_at` 的推进），前端只负责"播放速度"。**

| 环节 | 位置 | 说明 |
|---|---|---|
| 目标间隔常量 | `MatchService.java:701-702` | `AI_GAP_MIN_MS = 6_000`、`AI_GAP_MAX_MS = 8_000` |
| 参数来源 | `MatchService.java:68-73` | `@Value("${siyige.pace.ai-gap-ms:4000}")` / `"${...ai-gap-jitter-ms:3000}"`；`application.yml` 没有这两个键，线上走默认 4000/3000 |
| 抽签 + 席位系数 | `:707-710` | `pick = 4000 + rand*3000`；A2/B2 ×0.9，A3/B4 ×1.1 |
| 夹到带宽 | `:711` | `target = clamp(pick * ai-delay-scale, 6000, 8000)` |
| 扣掉生成耗时 | `:712-713` | `wait = clamp(target - lastGenMs, 800, 8000)`，`lastGenMs` 在 `:497` 记录 |
| 写进 `deadline_at` | `advance:623-631`（AI 步走 `aiDeadline`）、`tickOne:406` | tick 每 250ms 问一次"到点没有"，到点才 `submitAi` |
| 前端"呼吸" | `debate.js:731` | 条与条之间 1.2–2.0s |
| 前端打字速度 | `debate.js:758` | 每条约 6.5 秒打完（单字 26–160ms），串行推进 `:735-764` |

- **口径偏差（值得记一笔）**：`pick ∈ [4000,7000)` 之后被夹到 ≥6000，所以名义"6–8 秒"实际是 **6.0–7.0 秒**；只有 A3/B4 的 ×1.1 能摸到约 7.7 秒。想让上限真的到 8 秒，把 `siyige.pace.ai-gap-ms` 调成 5000 即可（纯配置，不动代码）。
- **实测**：本地 jar + smoke profile（模板即时应答，生成耗时≈0），相邻 AI 发言 **6039 ms / 6022 ms**，全部落在带内（`scripts/regress/raw/20261205-190342-live.json`）。
- **用户看到的间隔只会更长**：后端间隔是从"上一句落库"到"下一句落库"，前端打字机是串行的，若上一句还没打完，下一句要排队 ⇒ 可见间隔 = 后端间隔 + 上一句剩余打字时间。

### C.1 如果 DeepSeek 慢于 15 秒会怎样

1. 15 秒到点，`tick` 判定超时 → `fallbackAi` 插一条模板兜底句、`advance` 推进下一步；**真实回复还在飞**。
2. 真实回复到达时 `hasTurn` 已为真 ⇒ `:506-510` 不落库（内容被丢弃），但 `:520` 仍会 emit 一次 `turn`——前端收到后只做 `load()`（`debate.js:663-684`），库里没有这条，所以**界面上看不到它，也不会出现双气泡**。
3. 下一步的生成要等自己的 deadline（约 4–6 秒）才开始，再等 15 秒兜底 ⇒ **相邻 AI 发言间隔劣化到约 19 秒，而且每一步都变成兜底**。
4. 实测证据：`raw/20261205-190502-live.json` —— 三次间隔 18957 / 19021 ms，3 条兜底、0 条真实回复、0 个同回合重复。

所以「慢于 15 秒」的后果是**劣化（含实质内容丢失）而不是崩溃，也不会出双气泡**。真正的产品损失是"AI 说的话变成模板句"，这与 handoff §6.4 的判断一致。

---

## D. 线上版本核对

### D.1 只读 GET 结果（2026-12-05 18:59–19:03）

| 检查 | 线上 | 本地 HEAD | 结论 |
|---|---|---|---|
| `GET /siyige/api/health` | `{"ok":true,...,"db":{"ok":true,"product":"MySQL"},"build":{"version":"0.1.0","profile":"mysql"}}` | — | 生产库确实是 MySQL，profile=mysql（不是 H2） |
| `GET /siyige/v2/index.html` | `index-C7U8m9Eu.js` + `index-B8FJwkUF.css` | 同一个 index.html，逐字节相同（543 字节） | 一致 |
| `GET .../v2/assets/index-C7U8m9Eu.js` | 855,786 字节，SHA256 `4F5E642476A8F67FD9E83D7D77A0016FBA897F09A92E93BB0CA544A2A2923A0C` | 同字节数、同 SHA256 | **逐字节相同** |
| `GET .../v2/assets/index-B8FJwkUF.css` | 143,289 字节，SHA256 `10EC9411CBBB24E3E6620E302BC21FC0C016188DBB968882753E184056E75815` | 同字节数、同 SHA256 | **逐字节相同** |

### D.2 推论链（为什么这就等于"三个修复都在线上"）

1. 这两个 hash 是 `829a870`（HEAD）那次前端构建的产物名（`git show 829a870 --stat` 里 `index-C7U8m9Eu.js` / `index-B8FJwkUF.css` 就是重命名目标）。
2. 线上静态资源**只能来自 jar 内部**：`v2` 在 `server/src/main/resources/static/v2/`，打包进 `BOOT-INF/classes/static/v2/`（我直接打开本地 `server/target/siyige-backend-0.1.0.jar` 核对过这条路径，里面引用的正是这两个 hash）；`application.yml:11-13` 只配了 `spring.web.resources.cache.period: 0`，全仓没有 `addResourceHandler` / `static-locations` 覆盖。
3. 线上吐出的静态产物与 HEAD 构建逐字节相同 ⇒ 正在跑的 jar 是用 **不早于 `829a870` 的源码树**打出来的。
4. `20335c1`、`e653894` 都是 `829a870` 的祖先 ⇒ 那棵树里必然包含 `MatchService` 的两处 `remove` 与 `RoomController` 的 `viewer`。

**结论：线上已含 `20335c1` / `829a870` / `e653894` 三个修复，本次不需要部署。**

唯一无法用只读 GET 直接验证的是 `e653894` 的**运行期行为**（`GET /api/rooms/{code}` 需要登录态），已放进人工清单第 3 项。

### D.3 附：万一需要重部署 / 回滚（handoff §5 口径，本次**未执行**）

```bash
# ① 打包前先停本地 java（否则可能打出 thin jar）
#    PowerShell：
Get-Process java -ErrorAction SilentlyContinue | Stop-Process -Force
mvn -f server/pom.xml clean package -DskipTests

# ② 传上去（不覆盖线上的 jar，先放在 .new）
scp server/target/siyige-backend-0.1.0.jar root@120.24.204.138:/opt/siyige/siyige.jar.new

# ③ 备份旧 jar → 原子替换 → 重启 → 自检（predeploy_check.sh 在服务器上）
ssh root@120.24.204.138 "cp /opt/siyige/siyige.jar /opt/siyige/siyige.jar.bak-\$(date +%m%d-%H%M) && mv /opt/siyige/siyige.jar.new /opt/siyige/siyige.jar && systemctl restart siyige && sleep 24 && systemctl is-active siyige && bash /opt/siyige/predeploy_check.sh"

# ④ 回滚（选定要回的那个备份）
ssh root@120.24.204.138 "ls -lt /opt/siyige/siyige.jar.bak-*"
ssh root@120.24.204.138 "cp /opt/siyige/siyige.jar.bak-MMDD-HHMM /opt/siyige/siyige.jar && systemctl restart siyige && sleep 24 && systemctl is-active siyige && curl -s http://127.0.0.1:8090/siyige/api/health"
```

> 部署后必须让用户 **Ctrl+F5**：旧标签页里还是旧 JS，会继续表现旧 bug（handoff §6.3）。

---

## E. 测试面

### E.1 现有自动化覆盖（135 个测试文件里的实际情况）

| 关注点 | 有测试吗 | 证据 |
|---|---|---|
| 节奏参数（time-scale / turn-seconds / 续时 / thinkMs） | 有 | `MatchPaceConfigTest.java:106-210` |
| 玩家侧"超时推进不能与已提交发言重复" | 有 | `AuditConcurrencyTest.java:57-68`（`expireDeadline` + `tick()` + `turnCount==1`） |
| 弃局状态闸门、BUZZ 不再进、结算幂等 | 有 | `AuditConcurrencyTest.java:44-55 / 70-87 / 104-114` |
| `TIMEOUT` 计分口径 | 有 | `ScoreServiceTest`、`ScoreRubricTest` |
| **AI 15 秒兜底分支（`fallbackAi` / `aiTimedOut`）** | **没有** | 全仓 grep `genStartedAt` / `AI_FALLBACK` / `fallbackAi` 在 `server/src/test` 下 0 命中 |
| **`genStartedAt` 清理（三个 remove）** | **没有** | 同上 |
| **同回合两条内容（兜底 + 真实回复）** | **没有** | 只有玩家 `TIMEOUT` 那一侧有；AI 侧没有 |

**结论：兜底分支目前只有本次的探针在守，CI 里没有。** 台架是现成的——`AuditSupport.java:122-134` 已有 `expireDeadline()` / `jumpTo()` / `turnCount()`，AI 是 `mock(AiService.class)`，加用例很便宜（建议见 R8，需要改一处业务代码，不在本次只写文档+脚本的范围内）。

### E.2 新写的探针（`scripts/regress/`）

| 文件 | 作用 |
|---|---|
| `scripts/regress/pacing-double-bubble-probe.mjs` | 主探针：注册一次性本地账号 → 备余额 → 开单人局 → 轮询 `GET /api/matches/{id}`，记录每条 turn 的**首次观测时间**，算相邻 AI 发言间隔 + 检测同 step 两条内容；**只允许本地主机**（其他主机直接 exit 2） |
| `scripts/regress/slow-llm-stub.mjs` | 模型桩：接受连接后**永不回应**，用来把单步生成拖过 15 秒，强制走兜底 |
| `scripts/regress/raw/` | 本次全部原始输出（见 E.4） |

探针判定项：相邻 AI 发言 `ms` 是否落在 `[window-min, window-max]`（默认 6000/8000）、是否 `< 1500ms`（几乎同时到达＝双气泡观感）、同一 `step` 是否出现 >1 条、是否有「兜底 + 真实回复」并存的回合、同回合两条是否换了席位（换了就一定渲染成两个气泡）。

### E.3 本地怎么起服务跑它

（②③④⑤ 本次都实际跑过，输出见 E.4；① 打包这一步本次没重跑——`server/target/siyige-backend-0.1.0.jar` 已经存在（18:47 打的，晚于 `20335c1`），我直接用它起的服务。）

```powershell
# ① 打包（先停本地 java，否则可能打出 thin jar）
Get-Process java -ErrorAction SilentlyContinue | Stop-Process -Force
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\dev\locked-build.ps1 package -DskipTests

# ② 起一个不依赖 MySQL / Redis / 模型密钥的服务（H2 内存库 + 模板发言）
#    smoke profile 就是 CI 里用的那套：application-smoke.yml（H2 + redis off + llm off）
java -jar server\target\siyige-backend-0.1.0.jar --server.port=18080 --spring.profiles.active=smoke
#    等它起来：curl http://127.0.0.1:18080/api/health  → db.product = H2

# ③ 跑探针（只打 18080；--steps 是"采够几条 AI 发言就收工"）
node scripts\regress\pacing-double-bubble-probe.mjs --base=http://127.0.0.1:18080 --steps=4 --poll=250

# ④ 想验兜底路径：再起一个实例，把模型指向"永不回应"的桩
node scripts\regress\slow-llm-stub.mjs --port=18181
java -jar server\target\siyige-backend-0.1.0.jar --server.port=18081 --spring.profiles.active=smoke `
  --siyige.llm.api-key=dummy --siyige.llm.speech-enabled=true --siyige.llm.base-url=http://127.0.0.1:18181/v1
node scripts\regress\pacing-double-bubble-probe.mjs --base=http://127.0.0.1:18081 --steps=3 --poll=400 --timeout=300

# ⑤ 不启服务也能验证探针自己的判定逻辑（内置 mock，约 25 秒）
node scripts\regress\pacing-double-bubble-probe.mjs --self-test
```

跑完记得把两个实例收掉：`Get-Process java,node | Stop-Process -Force`。
探针里写死了闸门：`--base` 不是 `127.0.0.1` / `localhost` / `::1` 就 `exit 2`（实测对线上地址返回：

```
[FATAL] 拒绝执行：--base 指向 120.24.204.138，本探针只允许打本地端口（127.0.0.1 / localhost / ::1）。
```
）。

### E.4 本次原始输出（可直接复核）

| 文件 | 内容 | 关键数字 |
|---|---|---|
| `raw/20261205-190342-live.json` | 本地真跑（模板 AI），4 条 turn | 间隔 **6039 / 6022 ms**，0 重复，0 兜底 → PASS |
| `raw/20261205-190502-live.json` | 本地真跑（慢模型桩），4 条 turn | 间隔 **18957 / 19021 ms**，3 条兜底，同回合 0 重复 |
| `raw/20261205-190820-selftest.json` | 探针自检（最新一次；`190247` 是同一条用例的首次运行） | 抓到 `616ms` 的「兜底 + 真实回复」同回合样本 → 判定器两条断言 PASS |
| `raw/*-console.txt` | 三次运行的完整控制台输出 | — |
| `raw/local-server-*.log` / `raw/slow-llm.log` | 服务端与模型桩日志 | 证明同一对局存在重叠生成（A2） |

---

## 人工两局回归清单（照着打勾即可）

准备：两个浏览器 profile（`sy_jwt` 共用，同浏览器两个标签页会串号），**专开一个新号**，别用 `demo1205`。每局开始前 Ctrl+F5。

### 第 1 局：单人快速（SPRINT，坐 A1）

- [ ] 开局能进，第一句 AI 在 2–3 秒内开口（`openingDelay` 2.2s）
- [ ] **AI 接话间隔肉眼在 6–8 秒**：掐 3 次秒表，允许 6–8 秒（实测后端是 6.0–7.0 秒）
- [ ] 全场**没有出现过「超时兜底」标签**（`MatchView.vue:1018`）——出现即说明模型慢于 15 秒或兜底被误触发
- [ ] **没有任何一步出现两个连续气泡且间隔 < 1.5 秒**
- [ ] 「显示全文」按钮：AI 正在打字时出现；打完后**消失**（`829a870`）；点它会立刻补全并保留 1.2–2s 呼吸
- [ ] 「催一下」：只有 `aiState = waiting/generating` 时可点；已生成时点它提示"已生成"
- [ ] 我发言后**不再出现「对方暂未回应」**
- [ ] 结束卡片等最后一句打完才弹（不会半句截断）

### 第 2 局：全流程（FULL，含质询/自由辩/结辩）

- [ ] 12 步全部推进，不跳步、不重复步（步号连续 +1）
- [ ] 质询环节 AI 先正面回答再反问（不是纯问句）
- [ ] 自由辩**不再有抢拍按钮/不再卡住**（`advance:616` 恒 STEP）
- [ ] 任意一轮"我发完 → AI 立刻接"之间仍有 ≥6 秒
- [ ] 复盘页的回合数/评分能对上（若出现同一 step 两条，复盘会显示两条——这就是要盯的地方）
- [ ] 断网 5 秒再恢复：轮询（400ms）能自己接上，不重复渲染旧气泡

### 第 3 项：房间/串号（对应 `e653894`，只读验证不了，必须人工）

- [ ] 两个标签页分别登录两个账号 → 页面自动整页重载、侧栏账号与房间座位一致（不再显示别人的昵称）
- [ ] `GET /api/rooms/{code}` 返回里带 `viewer` 字段（DevTools → Network → Response）

### 第 4 项：慢模型兜底（可选，线上不建议造）

- [ ] 只有在这一步才允许看到「超时兜底」标签，并且**同一回合不应该再冒出一条真实回复**（哪怕它稍后到达）

---

## 风险与建议

| # | 优先级 | 问题 | 建议 |
|---|---|---|---|
| R1 | P1 | `generating` / `genStartedAt` 以 `matchId` 为键，旧任务的 `finally` 会清掉下一步刚写的时间戳（A1，危险带＝模型 16–20 秒回来）；兜底放开锁后同场并发 2–3 路生成（A2，已实测） | 键改成 `id + "#" + (step+1)`，或在 `finally` 里加"归属校验"：`genStartedAt.remove(id, myStart)`（`ConcurrentHashMap.remove(k,v)` 只有值还是自己的才删）。改动仅 3 行，不动状态机 |
| R2 | P1 | 15 秒兜底必然赢过 25 秒模型超时 ⇒ 慢模型下每一步都变成模板句、真实内容被丢（实测间隔劣化到 19 秒） | 二选一：兜底阈值提到 20–25 秒（handoff §6.4 的建议），或把 `AiService` 的生成超时降到 12 秒让"失败降级"先发生（走模板但至少不丢已经生成的半句）。**注意**：改了阈值就要同步改人工清单第 1 局的秒表口径 |
| R3 | P2 | `fallback:true` 是死字段；「超时兜底」标签靠正文嗅探「对方暂未回应」 | 前端改读 `fallback`，或后端在 `ai_reason` 落一个显式值（如 `timeout-fallback`），前端按它出标签。否则文案一改，标签静默变「离线草稿」 |
| R4 | P2 | `ix_turn(match_id, step)` 不是唯一索引，去重全靠"先查后插"（`Store.java:302-307` + `:506/:323`） | 加 `unique key ux_turn_step (match_id, step)`；或 `insertTurn` 冲突即忽略。这条是"兜底/真实回复同回合"的最后一道保险 |
| R5 | P2 | `advance` 不看 `status`：弃局后仍在飞的任务还能再插一条发言、再推一步（`abandon:1185-1198` 不清生成状态） | `advance` 前加 `if (!"RUNNING".equals(status)) return;`；`abandon` 里顺手清 `generating` / `genStartedAt` |
| R6 | P2 | 兜底行 `input_type='timeout'` 被 `hasTeammate` 当成"真人队友"，把协同维从 60 中性基线打成按协同分算（`MatchService.java:925-935` + `:974-977`） | `hasTeammate` 里排除 `timeout`：`!"ai".equals(input) && !"timeout".equals(input)` |
| R7 | P3 | 名义 6–8 秒实际 6.0–7.0 秒（`ai-gap-ms` 默认 4000 + jitter 3000，再夹到 ≥6000） | 要真到 8 秒就调 `siyige.pace.ai-gap-ms=5000`；不改也行，和产品口径书面确认一下 |
| R8 | P3 | 兜底分支零自动化覆盖 | 把 `AI_FALLBACK_AFTER_MS` 从 `static final` 改成可注入字段，然后在 `AuditSupport` 台架上加一条：阈值设 200ms + mock AI 用 `CountDownLatch` 卡住 → `tick()` → 断言 `turnCount==1 && status=="TEMPLATE"` → 放行 latch → 断言仍是 1 条（这就是"兜底不会出双气泡"的回归锁） |
| R9 | P3 | `aiPool.submit` 抛拒绝时 `genStartedAt` 残留（A3） | `submitAi` 里把 `aiPool.submit(...)` 包 try/catch，失败就回滚 `generating` + `genStartedAt` |

---

## 复核入口（一句话导航）

- 兜底实现：`server/src/main/java/com/siyige/service/MatchService.java:318-340`（`fallbackAi` / `aiTimedOut`）
- 生成与清理：同文件 `:467-535`（`submitAi`，两个 `remove` 在 `:480` 与 `:532`）
- 节奏：同文件 `:701-715`（`aiDeadline`），写入点在 `advance:623-631`
- 前端去重与标签：`web/src/stores/debate.js:245-321`、`web/src/views/MatchView.vue:1009-1034`
- 线上核对结果：本文件 D.1/D.2
- 探针：`scripts/regress/pacing-double-bubble-probe.mjs`（`--self-test` 可离线自证）

---

## 附：Lead 复核（2026-12-05 19:09）与待应用补丁

**复核了什么**：本报告引用的行号我逐条开文件对过（`MatchService.java:307/308/322/338/470/480/532/701-713/925-935` 全部命中，措辞一致）；`raw/20261205-190342-live.json` 里 `analysis.verdict=PASS`、`gaps=6039/6022ms`、`dupSteps=[]`、`fallbackCount=0` 与本报告 C 节数字一致；`raw/20261205-190502-live.json` 的 `fallbackCount=3`、间隔 18957/19021ms 同样对得上。结论接受：**可以放行，不需要部署**。

**我没有改业务代码**。R1 与 R2 都会动状态机/产品节奏，属于下一轮单独提交的活；下面是可直接应用的文本，谁来做都不会走样。

### 补丁 A（R1 最小版，2 处改动 + 1 行新增）

只解决 A1「旧任务清掉下一步时间戳」。`generating` 的并发问题（A2）要单独做，别混进同一提交。

```diff
--- a/server/src/main/java/com/siyige/service/MatchService.java
+++ b/server/src/main/java/com/siyige/service/MatchService.java
@@ -467,7 +467,8 @@
     private void submitAi(String id, Map<String, Object> m, List<Format.Step> steps, int step,
                           Format.Step cur, String seat, boolean buzzed) {
         if (!generating.add(id)) return;                 // 这场已经在生成，跳过
-        genStartedAt.put(id, System.currentTimeMillis());
+        long myStart = System.currentTimeMillis();       // 记住"这一次"的归属
+        genStartedAt.put(id, myStart);
@@ -477,7 +478,7 @@
             log.error("对局 {} 第 {} 步连续生成 {} 次仍未推进，判 ABANDONED", id, step + 1, tries);
             attempts.remove(akey);
             generating.remove(id);
-            genStartedAt.remove(id);
+            genStartedAt.remove(id, myStart);            // 值还是自己的才删
@@ -529,7 +530,7 @@
             } finally {
                 generating.remove(id);
-                genStartedAt.remove(id);
+                genStartedAt.remove(id, myStart);        // 别清掉下一步刚写的时间戳
             }
```

为什么够：`Map.remove(k,v)` 是「值相等才删」的 CAS 语义，旧任务回来时 `genStartedAt` 里已经是下一步的 `P`，`remove(id, S)` 不匹配就不动。**兜底入口 `fallbackAi:322` 保持无条件 `remove(id)` 不变**——它就是要消费掉当前这个值。

验证方式（不需要 MySQL、不需要真模型）：

```powershell
Get-Process java -ErrorAction SilentlyContinue | Stop-Process -Force
mvn -f server/pom.xml package -DskipTests
java -jar server\target\siyige-backend-0.1.0.jar --server.port=18080 --spring.profiles.active=smoke
node scripts\regress\pacing-double-bubble-probe.mjs --base=http://127.0.0.1:18080 --steps=4 --poll=250
# 期望仍为 PASS、间隔 6.0–7.0 秒、dupSteps 为空；再跑一次 --self-test 确认判定器没被碰坏
Get-Process java,node -ErrorAction SilentlyContinue | Stop-Process -Force
```

### 补丁 B（R2 只改配置，不动代码）

```yaml
# server/src/main/resources/application.yml（siyige.pace 段下新增）
siyige:
  pace:
    ai-gap-ms: 5000        # 让上限真到 8 秒（默认 4000 再夹 ≥6000 ⇒ 实际 6.0–7.0）
```

兜底阈值 `AI_FALLBACK_AFTER_MS` 从 15 秒调到 20–25 秒这件事**不建议现在做**：它会把「慢模型」从 19 秒劣化变成 24 秒劣化，还要同步改人工清单的秒表口径。更划算的组合是补丁 A + 把 `AiService` 的生成超时降到 12 秒（让"失败降级"先于"超时兜底"发生，至少不丢已生成内容），这一条需要先看一眼 `AiService.java:432/622/628` 的降级路径再定。

### 补丁 C（R6，一行，独立提交）

```diff
-            if (!"ai".equalsIgnoreCase(input)) return true;   // 真人队友
+            if (!"ai".equalsIgnoreCase(input) && !"timeout".equalsIgnoreCase(input)) return true;   // 兜底不算真人队友
```

`MatchService.java:933`。改完单人局走兜底时，协同维不会从 60 中性基线掉成 0 分。
