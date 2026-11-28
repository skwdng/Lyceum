package com.siyige.judges;

import com.siyige.repo.Store;
import com.siyige.service.MatchService;
import com.siyige.service.ScoreService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * AI 评审团的 HTTP 方法兼容（2026-11-28）。
 *
 * <p><b>这里修的是一个线上 bug</b>：前端 {@code debateApi.panel()} 一直是 POST，
 * 而 {@link JudgeController#panel} 从落地起只写了 {@code @GetMapping}，
 * 于是复盘页点「AI 评审团」永远是 405 —— 按钮从来没能成功过。
 * 后端改成两种方法都收（不把前端改成 GET：评审团是触发型动作，会烧 4 次模型调用）。
 *
 * <p>顺带钉住：同一场第二次请求走缓存（{@code cached=true}），不重复烧 token。
 */
class JudgePanelMethodTest {

    private final AiJudgeService judges = mock(AiJudgeService.class);
    private final MatchService matches = mock(MatchService.class);
    private final Store store = mock(Store.class);
    private final ScoreService scorer = mock(ScoreService.class);

    private MockMvc mvc() {
        return MockMvcBuilders
                .standaloneSetup(new JudgeController(judges, matches, store, scorer))
                .build();
    }

    /** 判定不可用时（没配 key）也必须 200 + ok:false —— 405 是方法不匹配，不是降级。 */
    @Test
    void GET与POST都能进到方法体_都不再是405() throws Exception {
        when(judges.enabled()).thenReturn(false);
        MockMvc mvc = mvc();

        mvc.perform(get("/api/matches/m1/panel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(false));

        mvc.perform(post("/api/matches/m1/panel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(false));
    }

    @Test
    void POST跑出评审团_再POST一次命中缓存() throws Exception {
        AiJudgeService.Panel panel = new AiJudgeService.Panel(
                82, 78, 86, 3, List.of(), List.of(), List.of(), "共识摘要", 1234);
        when(judges.enabled()).thenReturn(true);
        when(store.match("m1")).thenReturn(Map.of(
                "topic_title", "AI 是否会取代辩手", "my_seats", "A1", "topic_id", "t3"));
        when(store.turns("m1")).thenReturn(List.of(
                Map.of("seat", "A1", "content", "我方立论", "seg", "立论", "status", "OK")));
        when(store.flaws("m1")).thenReturn(List.of());
        when(scorer.score(anyList(), anySet(), any(), anyList())).thenReturn(null);
        when(judges.judge(anyString(), anyString(), anyString(), anyString(), anyInt(), anyMap()))
                .thenReturn(panel);
        MockMvc mvc = mvc();

        // 第一次：真的跑
        mvc.perform(post("/api/matches/m1/panel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.cached").value(false))
                .andExpect(jsonPath("$.panel.average").value(82));

        // 第二次：走缓存，不再调模型
        mvc.perform(post("/api/matches/m1/panel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cached").value(true));
        verify(judges, times(1)).judge(anyString(), anyString(), anyString(), anyString(), anyInt(), anyMap());
    }

    @Test
    void refresh参数仍然能强制重跑() throws Exception {
        AiJudgeService.Panel panel = new AiJudgeService.Panel(
                70, 65, 75, 0, List.of(), List.of(), List.of(), "摘要", 100);
        when(judges.enabled()).thenReturn(true);
        when(store.match("m2")).thenReturn(Map.of(
                "topic_title", "题", "my_seats", "A1", "topic_id", "t3"));
        when(store.turns("m2")).thenReturn(List.of(
                Map.of("seat", "A1", "content", "我方发言", "seg", "立论", "status", "OK")));
        when(store.flaws("m2")).thenReturn(List.of());
        when(scorer.score(anyList(), anySet(), any(), anyList())).thenReturn(null);
        when(judges.judge(anyString(), anyString(), anyString(), anyString(), anyInt(), anyMap()))
                .thenReturn(panel);
        MockMvc mvc = mvc();

        mvc.perform(post("/api/matches/m2/panel")).andExpect(jsonPath("$.cached").value(false));
        mvc.perform(post("/api/matches/m2/panel").param("refresh", "true")).andExpect(jsonPath("$.cached").value(false));
        verify(judges, times(2)).judge(anyString(), anyString(), anyString(), anyString(), anyInt(), anyMap());
    }
}
