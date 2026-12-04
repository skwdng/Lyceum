package com.siyige.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 限流：只拦三个「花服务器钱 / 能被脚本刷」的入口。
 *
 * <p>为什么不拦全站：健康检查、榜单、SSE 这类读接口被限流只会在真出事时把监控和用户一起挡在门外；
 * 真正需要挡的是**登录/注册（撞库）**和**开局（每局都要调模型）**。
 *
 * <p>算法用固定窗口（一分钟一格）：够用、无状态依赖、实现只有十几行；
 * 令牌桶的平滑收益在这个量级上换不回复杂度。窗口边界上最多放行 2×，对这三个入口无所谓。
 *
 * <p>key = 客户端 IP + 账号（能拿到时）。登录/注册从 body 的 {@code account} 取，
 * 开局从 Authorization 里的 JWT {@code sub} 取（**不验签**，只当分桶标签——
 * 验签是 JwtAuthFilter 的事，这里再验一遍纯属浪费）。
 *
 * <p>顺序：必须**早于** {@link com.siyige.auth.JwtAuthFilter}（它注册在
 * {@code HIGHEST_PRECEDENCE + 10}）。被限流的请求不该先花一次 JWT 解析。
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter implements Ordered {

    /** 早于 JwtAuthFilter（+10）：先限流，再鉴权。 */
    private static final int ORDER = Ordered.HIGHEST_PRECEDENCE + 5;

    private static final int MAX_KEYS = 20_000;      // 兜住内存：超过就清一轮过期窗口
    private static final ObjectMapper JSON = new ObjectMapper();

    private final int loginPerMinute;
    private final int registerPerMinute;
    private final int matchPerMinute;

    /** key -> 固定窗口计数。 */
    private final Map<String, Window> windows = new ConcurrentHashMap<>();

    public RateLimitFilter(@Value("${siyige.rate-limit.login-per-minute:10}") int loginPerMinute,
                           @Value("${siyige.rate-limit.register-per-minute:10}") int registerPerMinute,
                           @Value("${siyige.rate-limit.match-per-minute:20}") int matchPerMinute) {
        this.loginPerMinute = loginPerMinute;
        this.registerPerMinute = registerPerMinute;
        this.matchPerMinute = matchPerMinute;
    }

    /** 一分钟窗口内的计数。 */
    private static final class Window {
        long startMs;
        int count;
    }

    @Override
    public int getOrder() { return ORDER; }

    /** 只处理这三个 POST；OPTIONS 预检与 /api/health 天然不在名单里。 */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        if (!"POST".equalsIgnoreCase(req.getMethod())) return true;        // OPTIONS/GET 一律放行
        String p = req.getRequestURI();
        if (p == null) return true;
        String path = p.startsWith("/api") ? p : p;                       // 反代剥前缀后就是 /api/...
        return !(path.equals("/api/auth/login")
                || path.equals("/api/auth/register")
                || path.equals("/api/matches"));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String path = req.getRequestURI();
        String scope = path.endsWith("/login") ? "login"
                : path.endsWith("/register") ? "register" : "match";
        int limit = "login".equals(scope) ? loginPerMinute
                : "register".equals(scope) ? registerPerMinute : matchPerMinute;

        HttpServletRequest use = req;
        String account = null;
        if (!"match".equals(scope)) {
            // 读 body 拿 account，并把 body 原样放回去给后面的 Controller 用
            byte[] body = req.getInputStream().readAllBytes();
            account = accountOf(body);
            use = new ReplayedRequest(req, body);
        } else {
            account = subjectOf(req.getHeader("Authorization"));
        }

        String key = scope + "|" + clientIp(req) + "|" + (account == null || account.isBlank() ? "-" : account);
        long now = System.currentTimeMillis();
        long windowStart = now - (now % 60_000);          // 对齐到整分钟，窗口边界可预测

        Window w = windows.compute(key, (k, old) -> {
            if (old == null || old.startMs != windowStart) {
                Window fresh = new Window();
                fresh.startMs = windowStart;
                fresh.count = 1;
                return fresh;
            }
            old.count++;
            return old;
        });

        if (w.count > limit) {
            long retryAfter = Math.max(1, (windowStart + 60_000 - now + 999) / 1000);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("code", "RATE_LIMITED");
            body.put("message", "请求太频繁，请稍后再试");
            body.put("retryAfterSeconds", retryAfter);
            res.setStatus(429);
            res.setHeader("Retry-After", String.valueOf(retryAfter));
            res.setContentType("application/json;charset=UTF-8");
            res.getWriter().write(JSON.writeValueAsString(body));
            return;
        }

        if (windows.size() > MAX_KEYS) windows.entrySet().removeIf(e -> e.getValue().startMs < windowStart);
        chain.doFilter(use, res);
    }

    /** X-Forwarded-For 取第一个，否则 remoteAddr。 */
    static String clientIp(HttpServletRequest req) {
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            int comma = xff.indexOf(',');
            return (comma > 0 ? xff.substring(0, comma) : xff).trim();
        }
        String real = req.getHeader("X-Real-IP");
        if (real != null && !real.isBlank()) return real.trim();
        return req.getRemoteAddr() == null ? "-" : req.getRemoteAddr();
    }

    /** 从 body 里抠 account（解析失败就当没有，只按 IP 限）。 */
    @SuppressWarnings("unchecked")
    static String accountOf(byte[] body) {
        if (body == null || body.length == 0) return null;
        try {
            Map<String, Object> m = JSON.readValue(body, Map.class);
            Object acc = m.get("account");
            return acc == null ? null : String.valueOf(acc);
        } catch (Exception e) {
            return null;
        }
    }

    /** 从 JWT 里抠 sub：**不验签**，只当分桶标签；解不出来就返回 null。 */
    static String subjectOf(String authorization) {
        if (authorization == null) return null;
        String token = authorization.startsWith("Bearer ") ? authorization.substring(7).trim() : authorization.trim();
        String[] parts = token.split("\\.");
        if (parts.length < 2) return null;
        try {
            byte[] payload = Base64.getUrlDecoder().decode(parts[1]);
            Map<String, Object> m = JSON.readValue(new String(payload, StandardCharsets.UTF_8), Map.class);
            Object sub = m.get("sub");
            return sub == null ? null : String.valueOf(sub);
        } catch (Exception e) {
            return null;
        }
    }

    /** 把读过的 body 再喂给下游（否则登录/注册会读到空 body）。 */
    private static final class ReplayedRequest extends HttpServletRequestWrapper {
        private final byte[] body;

        ReplayedRequest(HttpServletRequest request, byte[] body) {
            super(request);
            this.body = body == null ? new byte[0] : body;
        }

        @Override
        public ServletInputStream getInputStream() {
            ByteArrayInputStream in = new ByteArrayInputStream(body);
            return new ServletInputStream() {
                @Override public int read() { return in.read(); }
                @Override public int read(byte[] b, int off, int len) { return in.read(b, off, len); }
                @Override public boolean isFinished() { return in.available() == 0; }
                @Override public boolean isReady() { return true; }
                @Override public void setReadListener(jakarta.servlet.ReadListener listener) { }
            };
        }

        @Override
        public java.io.BufferedReader getReader() {
            return new java.io.BufferedReader(new java.io.InputStreamReader(
                    new ByteArrayInputStream(body), StandardCharsets.UTF_8));
        }

        @Override
        public int getContentLength() { return body.length; }

        @Override
        public long getContentLengthLong() { return body.length; }
    }
}
