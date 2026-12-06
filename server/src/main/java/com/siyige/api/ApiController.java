package com.siyige.api;

import com.siyige.auth.MatchAccess;
import com.siyige.auth.UserContext;
import com.siyige.domain.Format;
import com.siyige.hot.HotRank;
import com.siyige.repo.Store;
import com.siyige.service.AuditService;
import com.siyige.service.MatchService;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ApiController {

    private final Store store;
    private final AuditService audit;
    private final MatchService matches;
    private final HotRank hot;
    private final SseHub sse;
    private final com.siyige.service.EvidenceService evidence;
    private final com.siyige.service.BriefService brief;
    private final com.siyige.ai.AiTier aiTier;
    /** 对局归属校验的唯一入口：owner 或同房间席位成员。控制器不许自己拼 SQL 判归属。 */
    private final MatchAccess matchAccess;
    private final com.siyige.ai.LlmClient llm;

    // ---- 健康检查的可选探测源 ----
    // 用字段注入（required=false）而不是构造器参数：这个 Controller 的构造器有 8/10 参两种，
    // standalone MockMvc 的单测都在直接 new 它，加参数会把一堆测试打断。
    /** 库探针（null = 没接数据库，db.ok 记为 false）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.jdbc.core.JdbcTemplate healthJdbc;
    /** 读生效 profile。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.core.env.Environment healthEnv;
    /** 版本号（application.yml 里 spring.application.version，缺省 0.1.0）。 */
    @org.springframework.beans.factory.annotation.Value("${spring.application.version:0.1.0}")
    private String buildVersion;

    /** 库探测的硬上限：库卡住不能把 /health 拖慢。 */
    private static final long DB_PROBE_TIMEOUT_MS = 200;

    /** 探针线程（守护线程）：查询超时就取消，不占 Tomcat 线程。 */
    private final java.util.concurrent.ExecutorService healthPool =
            java.util.concurrent.Executors.newFixedThreadPool(2, r -> {
                Thread t = new Thread(r, "health-db-probe");
                t.setDaemon(true);
                return t;
            });

    @org.springframework.beans.factory.annotation.Autowired
    public ApiController(Store store, AuditService audit, MatchService matches, HotRank hot, SseHub sse,
                          com.siyige.ai.LlmClient llm,
                         com.siyige.service.EvidenceService evidence,
                         com.siyige.service.BriefService brief, MatchAccess matchAccess,
                         com.siyige.ai.AiTier aiTier) {
        this.store = store; this.audit = audit; this.matches = matches; this.hot = hot; this.sse = sse;
        this.evidence = evidence;
        this.brief = brief;
        this.aiTier = aiTier;
        this.llm = llm;
        this.matchAccess = matchAccess;
    }

    /**
     * 两个统一入口之一：**身份 + 归属**一次做完。
     *
     * <p>所有 {@code /matches/&#123;id&#125;/**} 端点第一行都调它：
     * 未登录 → 401（过滤器已兜底，这里再兜一次），不是这场的人 → 403 FORBIDDEN。
     */
    private String guard(String matchId) {
        String userId = UserContext.requireId();
        matchAccess.requireAccess(matchId, userId);
        return userId;
    }

    /**
     * 不含 LlmClient 的构造：给单测用（standalone MockMvc 不想拖一个模型客户端）。
     * 用法统计接口在 llm == null 时返回 0，不影响其它端点。
     */
    public ApiController(Store store, AuditService audit, MatchService matches, HotRank hot, SseHub sse,
                         com.siyige.service.EvidenceService evidence,
                         com.siyige.service.BriefService brief, MatchAccess matchAccess) {
        this(store, audit, matches, hot, sse, null, evidence, brief, matchAccess, null);
    }

    // ---------- 基础 ----------

    /**
     * 健康检查。
     *
     * <p>原字段（ok/service/hotKey/hotSize）**一个都不能少**：脚本、探针、前端都读它们。
     * 在此基础上补两块「上线才看得出问题」的信息：
     * <ul>
     *   <li>{@code db}：库连不上时 {@code ok:false}，但**接口仍然是 200** ——
     *       健康检查自己挂掉就没法排障了；</li>
     *   <li>{@code build}：版本号 + 生效的 profile（mysql / default），
     *       排查「线上到底跑的哪一套配置」时省一次登机器。</li>
     * </ul>
     * 探测有 200ms 硬上限：库卡住也不能把健康检查拖慢。
     */
    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("service", "siyige");
        out.put("hotKey", hot.key());
        out.put("hotSize", hot.zcard());
        out.put("db", dbStatus());
        out.put("build", buildInfo());
        return out;
    }

    /** {@code {ok, product}}：探测失败一律降级为 ok=false，不抛、不 500。 */
    private Map<String, Object> dbStatus() {
        boolean up = false;
        String product = "unknown";
        if (healthJdbc != null) {
            java.util.concurrent.Future<Integer> f = null;
            try {
                f = healthPool.submit(() -> healthJdbc.queryForObject("select 1", Integer.class));
                Integer v = f.get(DB_PROBE_TIMEOUT_MS, java.util.concurrent.TimeUnit.MILLISECONDS);
                up = v != null && v == 1;
            } catch (java.util.concurrent.TimeoutException te) {
                if (f != null) f.cancel(true);          // 库卡住：不等它，直接判不可用
            } catch (Exception e) {
                up = false;
            }
            try (java.sql.Connection c = healthJdbc.getDataSource().getConnection()) {
                String p = c.getMetaData().getDatabaseProductName();
                if (p != null) {
                    String lp = p.toLowerCase(java.util.Locale.ROOT);
                    product = lp.contains("mysql") ? "MySQL" : lp.contains("h2") ? "H2" : p;
                }
            } catch (Exception ignored) {
                // 拿不到产品名不影响 ok；此时 product 保持 unknown
            }
        }
        Map<String, Object> db = new LinkedHashMap<>();
        db.put("ok", up);
        db.put("product", product);
        return db;
    }

    /** {@code {version, profile}}：profile 取生效的 spring profile，空就是 default。 */
    private Map<String, Object> buildInfo() {
        String version = (buildVersion == null || buildVersion.isBlank()) ? "0.1.0" : buildVersion;
        String profile = "default";
        if (healthEnv != null) {
            String[] active = healthEnv.getActiveProfiles();
            if (active != null && active.length > 0) profile = String.join(",", active);
        }
        Map<String, Object> build = new LinkedHashMap<>();
        build.put("version", version);
        build.put("profile", profile);
        return build;
    }

    // 注：原 POST /auth/login（返回硬编码 demo-token）已于 2026-11-03 移除，
    // 登录接口由 com.siyige.auth.AuthController 提供（独立模块，见 docs/认证接口契约.md）。

    // ---------- 辩题 ----------

    @GetMapping("/topics")
    public List<Map<String, Object>> topics(@RequestParam(required = false) String cat,
                                            @RequestParam(required = false) String kw) {
        List<Map<String, Object>> rows = store.topics(cat, kw);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : rows) {
            Map<String, Object> m = new LinkedHashMap<>(t);
            m.put("hot", Math.round(hot.zscore(String.valueOf(t.get("id"))) * 10) / 10.0);
            out.add(m);
        }
        out.sort((a, b) -> Double.compare((double) b.get("hot"), (double) a.get("hot")));
        return out;
    }

    @PostMapping("/topics/audit")
    public Map<String, Object> auditTopic(@RequestBody Map<String, Object> body) {
        String title = String.valueOf(body.getOrDefault("title", ""));
        AuditService.Result r = audit.audit(title);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("result", r.result());
        out.put("reason", r.reason());
        out.put("suggestions", r.suggestions());
        out.put("cached", r.cached());
        return out;
    }

    /** 赛前材料包：定义 / 立论骨架 / 对方攻击 / 回应模板 / 论据卡 */
    @GetMapping("/topics/{id}/brief")
    public Map<String, Object> brief(@PathVariable String id,
                                     @RequestParam(defaultValue = "A") String side) throws Exception {
        return brief.brief(id, side);
    }

    /** 论据库：某道题的可引用论据卡 */
    @GetMapping("/topics/{id}/evidence")
    public Map<String, Object> evidence(@PathVariable String id) {
        var cards = evidence.publicCards(id);
        return Map.of("topicId", id, "count", cards.size(), "cards", cards);
    }

    // ---------- 对局 ----------

    /** AI 档位说明（基础版/高级版/自带 Key）。 */
    @GetMapping("/ai-tiers")
    public Map<String, Object> aiTiers() {
        return aiTier == null ? Map.of() : aiTier.describe();
    }

    @PostMapping("/matches")
    public Map<String, Object> createMatch(@RequestBody Map<String, Object> body) throws Exception {
        // 身份只认令牌（JWT 的 sub）。body 里若还带 userId 一律**忽略**（不报错）
        String userId = UserContext.requireId();
        String mode = String.valueOf(body.getOrDefault("mode", "FULL"));
        String seats = body.get("seats") instanceof List<?> l
                ? String.join(",", l.stream().map(String::valueOf).toList())
                : String.valueOf(body.getOrDefault("seats", ""));

        if (seats.isBlank()) throw new IllegalArgumentException("SEATS_REQUIRED: 先选一个席位再开局");
        String topicId = body.get("topicId") == null ? null : String.valueOf(body.get("topicId"));
        if (topicId == null || topicId.isBlank()) {
            String title = String.valueOf(body.getOrDefault("title", ""));
            topicId = audit.ensureTopic(title);   // 自填题先过审，不过直接抛
        }
        int turnSec = body.get("turnSeconds") instanceof Number n ? n.intValue() : 0;
        String pace = String.valueOf(body.getOrDefault("pace", "normal"));
        String difficulty = String.valueOf(body.getOrDefault("difficulty", "pro"));
        String kind = String.valueOf(body.getOrDefault("kind", "solo"));
        // AI 档位：BASIC(本地免费) / PRO(平台) / BYOK(自带 Key)，默认 PRO
        String tier = String.valueOf(body.getOrDefault("tier", "PRO"));
        String id = matches.create(userId, topicId, seats, mode, turnSec, pace, difficulty, kind, tier, null);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("matchId", id);
        out.put("topicId", topicId);
        out.put("seats", seats);
        out.put("turnSeconds", turnSec > 0 ? turnSec : matches.defaultTurnSeconds());
        return out;
    }

    @GetMapping("/matches/{id}")
    public Map<String, Object> detail(@PathVariable String id) throws Exception {
        guard(id);
        return matches.detail(id);
    }

    /**
     * 单人页「进行中的对局」：只列 RUNNING，且只列跟我有关系的（owner 或房间席位）。
     *
     * <p>注意放在 {@code /matches/{id}} 之前不冲突：Spring 的路径匹配把 {@code mine} 当字面量，
     * 但为保险起见这里仍用独立路径 {@code /matches/mine}（无变量模板歧义）。
     */
    @GetMapping("/matches/mine")
    public List<Map<String, Object>> myMatches() {
        return matches.mine(UserContext.requireId());
    }

    /**
     * 发言审核官：发送前先检查（前端在打字框里实时调）。
     * 纯规则、不调模型，返回 {@code {ok, issues:[{code,message,fix}], tips:[...]}}。
     */
    @PostMapping("/matches/{id}/speech-check")
    public Map<String, Object> speechCheck(@PathVariable String id, @RequestBody Map<String, Object> body) {
        String userId = guard(id);
        String content = body.get("content") == null ? "" : String.valueOf(body.get("content"));
        return matches.speechCheck(id, content, userId);
    }

    /** 对局板块「已结束对局」：我打过（owner 或房间席位成员）的 FINISHED，最多 20 条。 */
    @GetMapping("/matches/history")
    public List<Map<String, Object>> myHistory() {
        return matches.history(UserContext.requireId());
    }

    /**
     * 删除（放弃）一场对局。
     *
     * <p>先判存在再判归属：不存在的要 404，别人的才 403。顺序反了的话
     * {@link MatchAccess#requireAccess} 会先把「不存在」也判成 403（它只数得到 0 行）。
     */
    @DeleteMapping("/matches/{id}")
    public Map<String, Object> deleteMatch(@PathVariable String id) {
        String userId = UserContext.requireId();
        if (store.match(id) == null) throw new IllegalArgumentException("对局不存在: " + id);
        matchAccess.requireAccess(id, userId);
        return matches.abandon(id);
    }

    /**
     * 房间局「重新加入继续打」：这场收缩成单人局，除我之外的席位全部交给 AI。
     * 已经是单人局时是幂等操作（my_seats 收敛成我的席位）。
     */
    @PostMapping("/matches/{id}/continue-solo")
    public Map<String, Object> continueSolo(@PathVariable String id) throws Exception {
        String userId = guard(id);
        return matches.continueSolo(id, userId);
    }

    /**
     * 辅助库：我这轮能说什么（3–5 条可直接说出口的提示 + 需核实的论据卡）。
     * 有 key 走模型、没 key/失败走规则，结果按场·步·席位缓存 30 秒。
     */
    @GetMapping("/matches/{id}/assist")
    public Map<String, Object> assist(@PathVariable String id) throws Exception {
        String userId = guard(id);
        return matches.assist(id, userId);
    }

    /** 单人模式「催一下」：跳过 AI 的 10–15 秒思考 */
    @PostMapping("/matches/{id}/skip")
    public Map<String, Object> skip(@PathVariable String id) {
        guard(id);
        return matches.skip(id);
    }

    /** 自由辩抢拍：抢到就拿发言权（必须带身份：席位按抢拍者定，不再取集合第一个） */
    @PostMapping("/matches/{id}/buzz")
    public Map<String, Object> buzz(@PathVariable String id) {
        String userId = guard(id);
        return matches.buzz(id, userId);
    }

    /** 抓漏：指出某轮 AI 发言的逻辑漏洞 */
    @PostMapping("/matches/{id}/point")
    public Map<String, Object> point(@PathVariable String id, @RequestBody Map<String, Object> body) {
        guard(id);
        int step = body.get("step") instanceof Number n ? n.intValue() : 0;
        String type = String.valueOf(body.getOrDefault("type", ""));
        return matches.point(id, step, type);
    }

    /** 某场对局的埋雷记录（复盘用） */
    @GetMapping("/matches/{id}/flaws")
    public java.util.List<Map<String, Object>> flaws(@PathVariable String id) {
        guard(id);
        return store.flaws(id);
    }

    /** 打字续命 */
    @PostMapping("/matches/{id}/keepalive")
    public Map<String, Object> keepalive(@PathVariable String id) {
        guard(id);
        return matches.keepalive(id);
    }

    @PostMapping("/matches/{id}/turns")
    public Map<String, Object> submit(@PathVariable String id, @RequestBody Map<String, Object> body) throws Exception {
        guard(id);
        String content = String.valueOf(body.getOrDefault("content", ""));
        String inputType = String.valueOf(body.getOrDefault("inputType", "kb"));
        // 身份要带下去：联机对局靠它判断「这轮该不该你说话」
        return matches.submit(id, content, inputType, UserContext.requireId());
    }

    @GetMapping(value = "/matches/{id}/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(@PathVariable String id, @RequestParam(defaultValue = "0") int since) {
        // 归属校验必须在建 SseEmitter **之前**：不通过就直接 403，不留一条挂着的连接
        guard(id);
        return sse.subscribe(id, since);
    }

    @GetMapping("/matches/{id}/review")
    public Map<String, Object> review(@PathVariable String id) throws Exception {
        guard(id);
        return matches.review(id);
    }


    // ---------- 热辩榜 ----------

    /** 模型用量：一场比赛花了多少 token */
    @GetMapping("/usage")
    public Map<String, Object> usage() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("calls", llm == null ? 0 : llm.calls());
        out.put("promptTokens", llm == null ? 0 : llm.promptTokensTotal());
        out.put("completionTokens", llm == null ? 0 : llm.completionTokensTotal());
        out.put("totalTokens", llm == null ? 0 : llm.totalTokens());
        return out;
    }

    /** 清零用量统计（测一场干净的对局用） */
    @PostMapping("/usage/reset")
    public Map<String, Object> resetUsage() { if (llm != null) llm.resetUsage(); return Map.of("ok", true); }
    @GetMapping("/hot")
    public Map<String, Object> hot(@RequestParam(defaultValue = "10") int n) {
        List<Map.Entry<String, Double>> list = hot.zrevrangeWithScores(0, n - 1);
        List<Map<String, Object>> rows = new ArrayList<>();
        int rank = 1;
        for (Map.Entry<String, Double> e : list) {
            Map<String, Object> topic = store.topic(e.getKey());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("rank", rank++);
            row.put("topicId", e.getKey());
            row.put("title", topic == null ? "（已删除）" : topic.get("title"));
            row.put("source", topic == null ? "unknown" : topic.get("source"));
            row.put("score", Math.round(e.getValue() * 10) / 10.0);
            rows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", hot.key());
        out.put("card", hot.zcard());
        out.put("list", rows);
        return out;
    }

    @PostMapping("/hot/{topicId}/boost")
    public Map<String, Object> boost(@PathVariable String topicId,
                                     @RequestBody(required = false) Map<String, Object> body) {
        double delta = body != null && body.get("delta") instanceof Number n ? n.doubleValue() : 1;
        return Map.of("topicId", topicId, "score", hot.zincrby(topicId, delta));
    }

    // ---------- 记录 / 画像 ----------

    /** 社区帖里「转发的那一场」卡片数据（公开摘要，不含逐句原文）。 */
    /**
     * 被别人点开「分享出来的记录」：只有**作者真的发过帖子**（正文带记录引用）才放行。
     * 返回同一套 match / review 结构，前端复用记录页渲染，只是顶部提示「作者分享」。
     */
    @GetMapping("/records/{matchId}/shared")
    public Map<String, Object> sharedRecord(@PathVariable String matchId) throws Exception {
        if (!store.isSharedInPost(matchId)) {
            throw new IllegalStateException("NOT_SHARED: 这场没有被作者分享过");
        }
        Map<String, Object> m = store.match(matchId);
        if (m == null) throw new IllegalStateException("NOT_FOUND: 对局不存在");
        Map<String, Object> safe = new java.util.LinkedHashMap<>();
        safe.put("id", m.get("id"));
        safe.put("topic_title", m.get("topic_title"));
        safe.put("my_seats", m.get("my_seats"));
        safe.put("status", m.get("status"));
        safe.put("total_score", m.get("total_score"));
        safe.put("mode", m.get("mode"));
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("ok", true);
        out.put("shared", true);
        out.put("match", safe);
        out.put("review", matches.review(matchId));
        return out;
    }
    @GetMapping("/records/{matchId}/card")
    public Map<String, Object> recordCard(@PathVariable String matchId) {
        return matches.card(matchId);
    }
    @GetMapping("/records")
    public List<Map<String, Object>> records() {
        // 只查自己的：不再收 ?userId=，身份来自令牌
        return store.records(UserContext.requireId());
    }

    /**
     * 能力分析。
     *
     * @param n 只看最近 n 场；n<=0 或省略表示累计滑动平均（全部场次）
     */
    @GetMapping("/diag")
    public Map<String, Object> diag(@RequestParam(value = "n", defaultValue = "0") int n) throws Exception {
        return diagOf(UserContext.requireId(), n);
    }

    private Map<String, Object> diagOf(String userId, int n) {
        Map<String, Object> d = store.diag(userId);
        if (d == null) return Map.of("dims", Map.of(), "flaws", Map.of(), "streak", 0,
                "total", 0, "window", Math.max(0, n), "samples", 0, "empty", true);
        Map<String, Object> out = new LinkedHashMap<>();
        var om = new com.fasterxml.jackson.databind.ObjectMapper();
        Map<String, Object> dims = Map.of(), flaws = Map.of(), last = Map.of(), delta = new LinkedHashMap<String, Object>();
        try {
            if (d.get("dims_json") != null) dims = om.readValue(String.valueOf(d.get("dims_json")), Map.class);
            if (d.get("flaws_json") != null) flaws = om.readValue(String.valueOf(d.get("flaws_json")), Map.class);
            if (d.get("last_json") != null) last = om.readValue(String.valueOf(d.get("last_json")), Map.class);
            for (var e : last.entrySet()) {
                int now = ((Number) e.getValue()).intValue();
                int avg = dims.get(e.getKey()) instanceof Number num0 ? num0.intValue() : now;
                delta.put(e.getKey(), now - avg);
            }
        } catch (Exception e) {
            // 保持空
        }
        // 「最近 n 场」：拿记录里的每场六维重新平均，最准（不受滑动平均的先后影响）
        int total = store.recordCount(userId);
        if (total == 0) {
            // 有旧的滑动平均但没有逐场记录：也不能当作有效画像
            return Map.of("dims", Map.of(), "flaws", flaws, "streak", d.get("streak"),
                    "total", 0, "window", Math.max(0, n), "samples", 0, "empty", true);
        }
        int window = n > 0 ? Math.min(n, Math.max(total, 1)) : total;
        if (n > 0) {
            var rows = store.recentDims(userId, n);
            if (!rows.isEmpty()) {
                Map<String, Double> sum = new LinkedHashMap<>();
                for (var row : rows) {
                    try {
                        Map<String, Object> one = om.readValue(String.valueOf(row.get("dims_json")), Map.class);
                        for (var e : one.entrySet()) {
                            double v = ((Number) e.getValue()).doubleValue();
                            sum.merge(e.getKey(), v, Double::sum);
                        }
                    } catch (Exception ignore) { }
                }
                Map<String, Integer> win = new LinkedHashMap<>();
                int cnt = rows.size();
                sum.forEach((k, v) -> win.put(k, (int) Math.round(v / cnt)));
                if (!win.isEmpty()) {
                    // delta 用「本场 vs 这个窗口的均值」
                    Map<String, Object> d2 = new LinkedHashMap<>();
                    for (var e : last.entrySet()) {
                        int now = ((Number) e.getValue()).intValue();
                        int base = win.getOrDefault(e.getKey(), now);
                        d2.put(e.getKey(), now - base);
                    }
                    dims = new LinkedHashMap<>(win);
                    delta = d2;
                }
            }
        }

        out.put("dims", dims);
        out.put("last", last);
        out.put("delta", delta);
        out.put("flaws", flaws);
        out.put("samples", d.get("samples") == null ? 0 : d.get("samples"));
        out.put("streak", d.get("streak"));
        out.put("total", total);
        out.put("window", n > 0 ? window : 0);
        return out;
    }

    // ---------- 赛制信息 ----------

    @GetMapping("/format")
    public Map<String, Object> format(@RequestParam(defaultValue = "FULL") String mode) {
        List<Format.Step> steps = Format.stepsOf(mode);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Format.Step s : steps) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("no", s.no()); m.put("seg", s.seg()); m.put("seat", s.seat()); m.put("sec", s.sec());
            m.put("role", Format.role(s.seat())); m.put("side", Format.side(s.seat()));
            rows.add(m);
        }
        return Map.of("mode", mode, "steps", rows, "total", rows.size());
    }
}
