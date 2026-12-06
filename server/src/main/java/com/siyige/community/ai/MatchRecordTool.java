package com.siyige.community.ai;

import com.siyige.service.MatchService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 社区 AI 的一个**工具**：读「转发到帖子里」的那场对局记录。
 *
 * <p>2026-12-06 加。以前社区 AI 只能看帖子正文和评论；作者转发自己的复盘时，
 * 记录只在前端渲染成一张卡片，AI 完全读不到，于是被问「我第三轮那句该怎么改」
 * 只能泛泛而谈。现在两处对齐：
 * <ul>
 *   <li>正文里带 <code>[[record:&lt;matchId&gt;]]</code> 或记录页链接时，这里把它取出来；</li>
 *   <li>{@link #digest} 返回「辩题 / 席位 / 得分 / 逐句（截断）」的纯文本，交给
 *       {@link AiPromptBuilder#buildUser} 拼进 user 消息。</li>
 * </ul>
 * 只读摘要与逐句，不写任何表；任何异常都吃掉落空，AI 照常回答（宁缺勿错）。
 */
@Component
public class MatchRecordTool {

    private static final Logger log = LoggerFactory.getLogger(MatchRecordTool.class);

    /** 正文里的记录引用：`[[record:m123abc]]` 或记录页链接 `#/records/m123abc`。 */
    private static final Pattern REF =
            Pattern.compile("(?:\\[\\[record:|#/records/)([A-Za-z0-9_-]{6,40})");

    /** 最多带多少句。 */
    private static final int MAX_TURNS = 16;
    /** 每句最多多少字。 */
    private static final int TURN_MAX = 60;

    private final ObjectProvider<MatchService> matches;

    public MatchRecordTool(ObjectProvider<MatchService> matches) {
        this.matches = matches;
    }

    /** 从帖子正文里取出被转发的对局 id；没有就返回 null。 */
    public static String matchIdOf(String body) {
        if (body == null || body.isEmpty()) return null;
        Matcher m = REF.matcher(body);
        return m.find() ? m.group(1) : null;
    }

    /** 把那一场拼成给模型看的纯文本；取不到就返回空串（不报错）。 */
    public String digest(String matchId) {
        if (matchId == null || matchId.isBlank()) return "";
        try {
            MatchService svc = matches.getObject();
            Map<String, Object> card = svc.card(matchId);
            if (!Boolean.TRUE.equals(card.get("ok"))) return "";
            StringBuilder sb = new StringBuilder(512);
            sb.append("辩题：").append(str(card.get("topic")))
              .append("；作者席位：").append(str(card.get("seats")))
              .append("；得分：").append(card.get("total") == null ? "待出分" : card.get("total") + " 分")
              .append("；发言 ").append(card.get("turns")).append(" 句\n");

            Object turnsRaw = svc.review(matchId).get("turns");
            if (turnsRaw instanceof List<?> turns) {
                String mine = str(card.get("seats"));
                int n = 0;
                for (Object o : turns) {
                    if (n++ >= MAX_TURNS) { sb.append("…（后续略）\n"); break; }
                    if (!(o instanceof Map<?, ?> t)) continue;
                    String seat = str(t.get("seat"));
                    String who = mine.contains(seat) ? "作者" : "AI";
                    sb.append("第 ").append(t.get("step")).append(" 步 ")
                      .append(str(t.get("seg"))).append(' ').append(seat)
                      .append("（").append(who).append("）：")
                      .append(clip(str(t.get("content")), TURN_MAX)).append('\n');
                }
            }
            return sb.toString();
        } catch (Exception e) {
            log.warn("读转发记录失败（AI 照常回答）matchId={} 原因={}", matchId, e.toString());
            return "";
        }
    }

    private static String str(Object v) { return v == null ? "" : String.valueOf(v); }

    private static String clip(String s, int max) {
        if (s == null) return "";
        return s.codePointCount(0, s.length()) <= max ? s : s.substring(0, s.offsetByCodePoints(0, max)) + "…";
    }
}
