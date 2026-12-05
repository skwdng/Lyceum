# scripts/regress —— 对局节奏 / 超时兜底双气泡 回归工具

配套报告：`docs/REGRESSION-2026-12-05.md`

## 文件

| 文件 | 作用 |
|---|---|
| `pacing-double-bubble-probe.mjs` | 主探针。对一个**本地**服务造一局单人对局，轮询 `GET /api/matches/{id}`，记录每条发言的首次观测时间，算「相邻 AI 发言间隔」并检测「同一 step 出现两条内容」。非 `127.0.0.1` / `localhost` / `::1` 一律 `exit 2`（防止误打线上）。 |
| `slow-llm-stub.mjs` | 模型桩：接受连接后永不回应，用来把单步生成拖过 MatchService 的 15 秒兜底阈值。 |
| `raw/` | 历次运行的原始输出（JSON + 控制台 + 服务端日志）。 |

## 最快路径（不启服务，验证探针自身）

```powershell
node scripts\regress\pacing-double-bubble-probe.mjs --self-test
```

内置一个 mock 服务，时间线里故意放了一对「兜底 + 真实回复同回合（间隔 616ms）」，
探针必须抓出来，否则自检失败。

## 打本地真服务

```powershell
# 1) 打包（先停本地 java，否则可能 thin jar）
Get-Process java -ErrorAction SilentlyContinue | Stop-Process -Force
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\dev\locked-build.ps1 package -DskipTests

# 2) 起服务（H2 内存库 + 模板发言，不依赖 MySQL / Redis / 模型密钥）
java -jar server\target\siyige-backend-0.1.0.jar --server.port=18080 --spring.profiles.active=smoke

# 3) 探针
node scripts\regress\pacing-double-bubble-probe.mjs --base=http://127.0.0.1:18080 --steps=4
```

## 验兜底路径（慢模型）

```powershell
node scripts\regress\slow-llm-stub.mjs --port=18181
java -jar server\target\siyige-backend-0.1.0.jar --server.port=18081 --spring.profiles.active=smoke `
  --siyige.llm.api-key=dummy --siyige.llm.speech-enabled=true --siyige.llm.base-url=http://127.0.0.1:18181/v1
node scripts\regress\pacing-double-bubble-probe.mjs --base=http://127.0.0.1:18081 --steps=3 --poll=400 --timeout=300
```

收尾：`Get-Process java,node | Stop-Process -Force`

## 参数

`--base` `--steps` `--poll` `--timeout` `--topic` `--seat` `--mode` `--window-min` `--window-max` `--out` `--json` `--self-test`

退出码：`0` 通过 / `1` 采到问题 / `2` 参数或环境不对（含非本地主机）/ `3` 采集中断。
