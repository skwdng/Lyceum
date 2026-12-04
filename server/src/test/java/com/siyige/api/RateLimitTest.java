package com.siyige.api;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * 限流：只拦登录/注册/开局三个入口，key = IP(+账号)。
 *
 * <p>三条必须成立：第 N+1 次 429 且带 Retry-After；不同 IP 互不影响；
 * OPTIONS 预检与 /api/health 一律放行（把探针限死是最难受的运维事故）。
 */
class RateLimitTest {

    private static final String LOGIN = "{\"account\":\"zhang01\",\"password\":\"x\"}";

    /** 假装是登录/注册/开局三个 Controller（只为把过滤器挂上）。 */
    @RestController
    @RequestMapping("/api")
    static class Stub {
        @PostMapping("/auth/login")
        public Map<String, Object> login(@RequestBody Map<String, Object> body) {
            return Map.of("ok", true, "account", String.valueOf(body.get("account")));
        }

        @PostMapping("/auth/register")
        public Map<String, Object> register(@RequestBody Map<String, Object> body) {
            return Map.of("ok", true);
        }

        @PostMapping("/matches")
        public Map<String, Object> create() { return Map.of("ok", true); }

        @org.springframework.web.bind.annotation.GetMapping("/health")
        public Map<String, Object> health() { return Map.of("ok", true); }
    }

    private MockMvc mvc(int loginLimit, int registerLimit, int matchLimit) {
        return MockMvcBuilders.standaloneSetup(new Stub())
                .addFilters(new RateLimitFilter(loginLimit, registerLimit, matchLimit))
                .build();
    }

    @Test
    @DisplayName("第 N+1 次 429，带 Retry-After 与 JSON body；前 N 次正常")
    void 超过次数就429() throws Exception {
        MockMvc mvc = mvc(3, 3, 3);
        for (int i = 0; i < 3; i++) {
            mvc.perform(post("/api/auth/login")
                            .with(r -> { r.setRemoteAddr("10.0.0.1"); return r; })
                            .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                    .andExpect(status().isOk());
        }

        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.1"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value("RATE_LIMITED"))
                .andExpect(jsonPath("$.message").value("请求太频繁，请稍后再试"))
                .andExpect(jsonPath("$.retryAfterSeconds").isNumber());
    }

    @Test
    @DisplayName("不同 IP 不互相影响；同一 IP 不同账号也各自计数")
    void 不同来源互不影响() throws Exception {
        MockMvc mvc = mvc(1, 1, 1);

        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.1"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isOk());
        // 同 IP 第二次 → 429
        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.1"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isTooManyRequests());
        // 换 IP → 不受影响
        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.2"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isOk());
        // X-Forwarded-For 优先于 remoteAddr
        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.1"); r.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isOk());
        // 同 IP 换账号 → 新桶
        mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.2"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content("{\"account\":\"li02\",\"password\":\"x\"}"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("OPTIONS 预检与 /api/health 永远放行；GET 也不算")
    void 预检与健康检查不受限() throws Exception {
        MockMvc mvc = mvc(1, 1, 1);

        mvc.perform(options("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.0.0.7"); return r; }))
                .andExpect(status().isOk());

        for (int i = 0; i < 5; i++) {
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/health")
                            .with(r -> { r.setRemoteAddr("10.0.0.7"); return r; }))
                    .andExpect(status().isOk());
        }
    }

    @Test
    @DisplayName("开局按账号分桶：同一 IP 两个不同 token 各算各的")
    void 开局按账号分桶() throws Exception {
        MockMvc mvc = mvc(9, 9, 1);

        String tokenA = "Bearer x." + b64("{\"sub\":\"u-A\"}") + ".y";
        String tokenB = "Bearer x." + b64("{\"sub\":\"u-B\"}") + ".y";

        mvc.perform(post("/api/matches").header("Authorization", tokenA)
                        .with(r -> { r.setRemoteAddr("10.1.0.1"); return r; }))
                .andExpect(status().isOk());
        mvc.perform(post("/api/matches").header("Authorization", tokenA)
                        .with(r -> { r.setRemoteAddr("10.1.0.1"); return r; }))
                .andExpect(status().isTooManyRequests());
        mvc.perform(post("/api/matches").header("Authorization", tokenB)
                        .with(r -> { r.setRemoteAddr("10.1.0.1"); return r; }))
                .andExpect(status().isOk());
    }

    private static String b64(String s) {
        return java.util.Base64.getUrlEncoder().withoutPadding()
                .encodeToString(s.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    @Test
    @DisplayName("body 被过滤器读走之后，下游 Controller 仍然拿得到 account")
    void body可以被下游再读一次() throws Exception {
        MockMvc mvc = mvc(9, 9, 9);
        String body = mvc.perform(post("/api/auth/login")
                        .with(r -> { r.setRemoteAddr("10.2.0.1"); return r; })
                        .contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertEquals(true, body.contains("zhang01"), "下游必须还能读到 body: " + body);
    }
}
