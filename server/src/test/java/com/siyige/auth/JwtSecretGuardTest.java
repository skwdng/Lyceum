package com.siyige.auth;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * JWT 密钥的 fail-fast 闸门。
 *
 * <p>背景：以前密钥没配只打一行 WARN，然后所有实例共用一个**写死在代码里**的开发密钥。
 * 这在容器编排里极容易被忽略——直到有人拿 DEV_SECRET 自己签 token。
 * {@code siyige.security.require-explicit-jwt-secret=true} 就是把这个隐患变成「起不来」。
 *
 * <p>默认 false：test/dev 的体验完全不变（下面第一条用例锁住这一点）。
 */
class JwtSecretGuardTest {

    private static final String GOOD_SECRET = "0123456789abcdef0123456789abcdef-prod-only";

    @Test
    @DisplayName("require=false 且没配密钥 → 沿用 DEV_SECRET，正常启动")
    void 默认不启用铁闸() {
        JwtService svc = assertDoesNotThrow(() -> new JwtService("", false));
        assertNotNull(svc.issue("u1", "zhang01"), "没有密钥也要能签发（开发体验）");
        assertDoesNotThrow(() -> new JwtService((String) null, false));
        assertDoesNotThrow(() -> new JwtService("  ", false));
    }

    @Test
    @DisplayName("require=true 且密钥为空 → 启动即抛，错误信息写清怎么办")
    void 生产未配密钥直接失败() {
        IllegalStateException blank = assertThrows(IllegalStateException.class,
                () -> new JwtService("", true));
        assertTrue(blank.getMessage().contains("SIYIGE_JWT_SECRET"), "要说清是哪个变量: " + blank.getMessage());
        assertTrue(blank.getMessage().contains("32"), "要说清最低长度: " + blank.getMessage());

        IllegalStateException nul = assertThrows(IllegalStateException.class,
                () -> new JwtService(null, true));
        assertTrue(nul.getMessage().contains("SIYIGE_JWT_SECRET"));

        IllegalStateException sp = assertThrows(IllegalStateException.class,
                () -> new JwtService("   ", true), "全空白也等于没配");
        assertTrue(sp.getMessage().contains("SIYIGE_JWT_SECRET"));
    }

    @Test
    @DisplayName("require=true 且密钥短于 32 字节 → 抛，并在信息里报出实际长度")
    void 生产密钥太短也失败() {
        String shortKey = "too-short-secret";        // 16 字节
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new JwtService(shortKey, true));
        assertEquals(true, ex.getMessage().contains("32"), "实际: " + ex.getMessage());
        assertTrue(ex.getMessage().contains(String.valueOf(shortKey.getBytes(StandardCharsets.UTF_8).length)),
                "要报出实际字节数: " + ex.getMessage());
    }

    @Test
    @DisplayName("require=true 且密钥足够长 → 正常启动，能签能验")
    void 生产密钥合格就放行() {
        JwtService svc = new JwtService(GOOD_SECRET, true);
        String token = svc.issue("u1", "zhang01");
        JwtService.ParsedToken parsed = svc.parse(token);
        assertEquals("u1", parsed.userId());
        assertEquals("zhang01", parsed.account());
    }
}
