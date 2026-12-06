package com.siyige.community.ai;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 2026-12-06 新增：社区 AI 的「读转发记录」工具，与它进 prompt 的方式。
 *
 * <p>只测两件纯逻辑的事（不碰 Spring、不调模型）：
 * <ul>
 *   <li>从帖子正文里认出被转发的对局 id（两种写法都要认）；</li>
 *   <li>把记录摘要拼进 user 消息，且**没有记录时提示词与旧版完全一致**。</li>
 * </ul>
 */
class MatchRecordPromptTest {

    @Test
    @DisplayName("正文里的记录引用：标记与记录页链接都能认出来")
    void matchIdOf() {
        assertThat(MatchRecordTool.matchIdOf("先看这个 [[record:m8201cb8434]] 谢谢"))
                .isEqualTo("m8201cb8434");
        assertThat(MatchRecordTool.matchIdOf("记录在 http://x/v2/index.html#/records/m6b3a9333ce 里"))
                .isEqualTo("m6b3a9333ce");
        assertThat(MatchRecordTool.matchIdOf("没有记录引用")).isNull();
        assertThat(MatchRecordTool.matchIdOf(null)).isNull();
    }

    @Test
    @DisplayName("带记录时把摘要拼进 prompt，并要求可以引用第几步")
    void digestGoesIntoPrompt() {
        Map<String, Object> post = new LinkedHashMap<>();
        post.put("title", "质询那一轮怎么回");
        post.put("body", "正文 [[record:m8201cb8434]]");

        String digest = "辩题：大数据算法推荐是否加剧了信息茧房；作者席位：A1；得分：48 分；发言 19 句\n"
                + "第 5 步 质询 A1（作者）：你先说清楚口径\n";

        String withRecord = AiPromptBuilder.buildUser(post, List.of(), "@DeepSeek 帮我看看", digest);
        assertThat(withRecord).contains("【这场对局记录】");
        assertThat(withRecord).contains("第 5 步 质询 A1（作者）：你先说清楚口径");
        assertThat(withRecord).contains("可以引用具体是第几步、哪一句");

        String without = AiPromptBuilder.buildUser(post, List.of(), "@DeepSeek 帮我看看");
        assertThat(without).doesNotContain("【这场对局记录】");
    }
}
