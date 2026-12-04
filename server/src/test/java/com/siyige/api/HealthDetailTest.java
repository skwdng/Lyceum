package com.siyige.api;

import com.siyige.hot.HotRank;
import com.siyige.repo.Store;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * 健康检查变厚：db / build 两块信息。
 *
 * <p>两条底线：原有字段一个不能少（脚本与探针在读），
 * 以及**库挂了 health 也必须 200**（探测失败只让 db.ok=false）——健康检查自己 500 就没法排障了。
 */
class HealthDetailTest {

    private HotRank hot;

    @BeforeEach
    void setUp() {
        hot = mock(HotRank.class);
        when(hot.key()).thenReturn("sy:hot");
        when(hot.zcard()).thenReturn(7);
    }

    private ApiController controller() {
        return new ApiController(mock(Store.class), mock(com.siyige.service.AuditService.class),
                mock(com.siyige.service.MatchService.class), hot, mock(SseHub.class),
                mock(com.siyige.service.EvidenceService.class),
                mock(com.siyige.service.BriefService.class), mock(com.siyige.auth.MatchAccess.class));
    }

    private MockMvc mvc(ApiController c) {
        return MockMvcBuilders.standaloneSetup(c).build();
    }

    @Test
    @DisplayName("db/build 字段齐全，且原有字段一个不少")
    void 健康检查带库与构建信息() throws Exception {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:health" + System.nanoTime() + ";DB_CLOSE_DELAY=-1");
        ds.setUser("sa");
        ds.setPassword("");
        JdbcTemplate jdbc = new JdbcTemplate(ds);

        ApiController c = controller();
        // 字段注入：单测用 ReflectionTestUtils 塞进去（生产由 Spring 注入）
        ReflectionTestUtils.setField(c, "healthJdbc", jdbc);

        mvc(c).perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.service").value("siyige"))
                .andExpect(jsonPath("$.hotKey").value("sy:hot"))
                .andExpect(jsonPath("$.hotSize").value(7))
                .andExpect(jsonPath("$.db.ok").value(true))
                .andExpect(jsonPath("$.db.product").value("H2"))
                .andExpect(jsonPath("$.build.version").value("0.1.0"))
                .andExpect(jsonPath("$.build.profile").value("default"));
    }

    @Test
    @DisplayName("库探测失败 → db.ok=false，但接口仍然 200 且其它字段照常")
    void 库挂了也返回200() throws Exception {
        JdbcDataSource ds = new JdbcDataSource();
        // 指向一个不存在的库：连接直接失败
        ds.setURL("jdbc:h2:tcp://127.0.0.1:1/nope;IFEXISTS=TRUE");
        ds.setUser("sa");
        ds.setPassword("");
        ds.setLoginTimeout(1);
        JdbcTemplate jdbc = new JdbcTemplate(ds);

        ApiController c = controller();
        ReflectionTestUtils.setField(c, "healthJdbc", jdbc);

        long start = System.currentTimeMillis();
        String body = mvc(c).perform(get("/api/health"))
                .andExpect(status().isOk())                 // 关键：不是 503/500
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.db.ok").value(false))
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        long spent = System.currentTimeMillis() - start;

        assertTrue(body.contains("\"service\":\"siyige\""), "原有字段不能丢: " + body);
        assertTrue(spent < 3_000, "探测失败也不能把 /health 拖垮，实际 " + spent + "ms");
    }

    @Test
    @DisplayName("没接数据库（单测 standalone）也不炸：db.ok=false、product=unknown")
    void 没有数据源也安全() throws Exception {
        ApiController c = controller();
        // 不注入 healthJdbc
        mvc(c).perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.db.ok").value(false))
                .andExpect(jsonPath("$.db.product").value("unknown"))
                .andExpect(jsonPath("$.build.profile").value("default"));
    }

    @Test
    @DisplayName("profile 从 Environment 取；版本号可被 spring.application.version 覆盖")
    void profile与版本来自配置() throws Exception {
        ApiController c = controller();
        org.springframework.core.env.StandardEnvironment env = new org.springframework.core.env.StandardEnvironment();
        env.setActiveProfiles("mysql");
        ReflectionTestUtils.setField(c, "healthEnv", env);
        ReflectionTestUtils.setField(c, "buildVersion", "1.2.3");

        mvc(c).perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.build.profile").value("mysql"))
                .andExpect(jsonPath("$.build.version").value("1.2.3"));
    }
}
