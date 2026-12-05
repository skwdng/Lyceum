package com.siyige.judges;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.siyige.ai.LlmClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * 终局双裁判：结构 + 交锋，独立打分后由服务端汇总。
 *
 * <p>异步执行：finish() 先写规则分，再触发这里；20 秒内出分，
 * 超时/失败回退规则分，不阻塞结束页。
 */
@Service
public class FinalJudgeService {

    private static final Logger log = LoggerFactory.getLogger(FinalJudgeService.class);
    private static final int TIMEOUT_SEC = 20;

    private final LlmClient llm;
    private final ObjectMapper json = new ObjectMapper();
    private final ExecutorService pool = Executors.newFixedThreadPool(2);

    public FinalJudgeService(LlmClient llm) { this.llm = llm; }

    public boolean enabled() { return llm.enabled(); }

    public record Result(boolean ok, int score, List<Map<String, Object>> judges, String summary) { }

    public void scoreAsync(String matchId, String topic, String myText, String oppLast,
                           int ruleScore, Map<String, Integer> ruleDims, Consumer<Result> callback) {
        if (!enabled() || myText == null || myText.isBlank()) {
            callback.accept(new Result(false, ruleScore, List.of(), "没有可评的发言或模型未配置"));
            return;
        }
        AtomicBoolean done = new AtomicBoolean(false);
        Consumer<Result> once = r -> { if (done.compareAndSet(false, true)) callback.accept(r); };

        CompletableFuture.runAsync(() -> {
            try {
                String base = buildBrief(topic, myText, oppLast, ruleScore, ruleDims);
                List<JudgePersonas.Judge> two = JudgePersonas.ALL.stream()
                        .filter(j -> "structure".equals(j.key()) || "clash".equals(j.key()))
                        .toList();
                List<CompletableFuture<Map<String, Object>>> futures = new ArrayList<>();
                for (JudgePersonas.Judge j : two) {
                    futures.add(CompletableFuture.supplyAsync(() -> callOne(j, base), pool));
                }
                CompletableFuture.allOf(futures.toArray(new CompletableFuture[0]))
                        .get(TIMEOUT_SEC, TimeUnit.SECONDS);

                List<Map<String, Object>> judges = new ArrayList<>();
                int sum = 0, n = 0;
                for (CompletableFuture<Map<String, Object>> f : futures) {
                    Map<String, Object> m = f.getNow(null);
                    if (m == null) continue;
                    judges.add(m);
                    if (!Boolean.TRUE.equals(m.get("failed"))) {
                        sum += ((Number) m.get("score")).intValue();
                        n++;
                    }
                }
                if (n == 0) {
                    once.accept(new Result(false, ruleScore, judges, "两位裁判都没有返回有效分数"));
                    return;
                }
                int avg = Math.round((float) sum / n);
                int blended = Math.round(0.6f * avg + 0.4f * ruleScore);
                int low = Math.max(0, ruleScore - 15), high = Math.min(100, ruleScore + 15);
                int finalScore = Math.max(low, Math.min(high, blended));
                String summary = "结构 " + scoreOf(judges, "structure") + " / 交锋 " + scoreOf(judges, "clash")
                        + "，规则 " + ruleScore + "，综合 " + finalScore;
                once.accept(new Result(true, finalScore, judges, summary));
            } catch (Exception e) {
                log.warn("终局双裁判失败 match={}: {}", matchId, e.toString());
                once.accept(new Result(false, ruleScore, List.of(), "AI 评审超时或失败，已回退规则分"));
            }
        }, pool);
    }

    private Map<String, Object> callOne(JudgePersonas.Judge j, String base) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", j.key());
        out.put("name", j.name());
        out.put("lens", j.lens());
        try {
            String raw = llm.chatJson(j.systemPrompt() + "\n" + DIMS_HINT, base, 45);
            JsonNode n = json.readTree(raw);
            out.put("score", Math.max(0, Math.min(100, n.path("score").asInt(60))));
            out.put("comment", n.path("comment").asText(""));
            out.put("failed", false);
        } catch (Exception e) {
            log.warn("裁判 {} 失败：{}", j.key(), e.toString());
            out.put("score", 0);
            out.put("comment", "这次没有给出有效意见");
            out.put("failed", true);
        }
        return out;
    }

    private static int scoreOf(List<Map<String, Object>> judges, String key) {
        return judges.stream().filter(m -> key.equals(m.get("key")))
                .mapToInt(m -> ((Number) m.getOrDefault("score", 0)).intValue()).findFirst().orElse(0);
    }

    private String buildBrief(String topic, String myText, String oppLast, int ruleScore,
                              Map<String, Integer> dims) {
        StringBuilder sb = new StringBuilder();
        sb.append("【辩题】").append(topic == null ? "（未知）" : topic).append("\n");
        if (oppLast != null && !oppLast.isBlank())
            sb.append("【对方最近一次发言（节选）】").append(truncate(oppLast, 300)).append("\n");
        sb.append("\n【本场我的发言】\n").append(truncate(myText, 6000)).append("\n");
        sb.append("\n【规则引擎参照】总分 ").append(ruleScore).append("；");
        if (dims != null) dims.forEach((k, v) -> sb.append(k).append(' ').append(v).append(' '));
        sb.append("\n请独立评分，不要照抄规则分；只输出 JSON。");
        return sb.toString();
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max) + "…";
    }

    private static final String DIMS_HINT = """
            另外在 JSON 中加一个 dims 对象（可只填你负责的维度）：
            structure 裁判填 {"立论":0-100,"论证":0-100,"论据":0-100}；
            clash 裁判填 {"应变":0-100,"表达":0-100}。
            仍然保留 score、strengths、weaknesses、scoringPoints、comment 字段。""";
}