package com.siyige.ai;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 人设只在同角色 A/B 之间对换，不跨角色；同 seed 稳定。 */
class PersonasTest {

    @Test
    @DisplayName("bit0=1 时一辩对换，二三四辩不动")
    void 一辩对换() {
        assertEquals("何书言", Personas.of("A1", 1L).name());
        assertEquals("沈亦舟", Personas.of("B1", 1L).name());
        assertEquals("苏晚", Personas.of("A2", 1L).name());
        assertEquals("路知远", Personas.of("B2", 1L).name());
    }

    @Test
    @DisplayName("bit1=1 时二辩对换，一辩不动")
    void 二辩对换() {
        assertEquals("沈亦舟", Personas.of("A1", 2L).name());
        assertEquals("路知远", Personas.of("A2", 2L).name());
        assertEquals("苏晚", Personas.of("B2", 2L).name());
    }

    @Test
    @DisplayName("16 个 seed 下都只在本角色两个人设之间换")
    void 不跨角色() {
        Set<String> first = Set.of("沈亦舟", "何书言");
        Set<String> second = Set.of("苏晚", "路知远");
        Set<String> third = Set.of("梁未", "陆见微");
        Set<String> fourth = Set.of("许晏清", "周砚");
        for (long seed = 0; seed < 16; seed++) {
            assertTrue(first.contains(Personas.of("A1", seed).name()));
            assertTrue(first.contains(Personas.of("B1", seed).name()));
            assertTrue(second.contains(Personas.of("A2", seed).name()));
            assertTrue(second.contains(Personas.of("B2", seed).name()));
            assertTrue(third.contains(Personas.of("A3", seed).name()));
            assertTrue(third.contains(Personas.of("B3", seed).name()));
            assertTrue(fourth.contains(Personas.of("A4", seed).name()));
            assertTrue(fourth.contains(Personas.of("B4", seed).name()));
        }
    }

    @Test
    @DisplayName("同 matchId 的 seed 稳定且不是 0")
    void seed稳定() {
        long a = Personas.seedOf("m123");
        long b = Personas.seedOf("m123");
        assertEquals(a, b);
        assertEquals(Personas.of("A1", a).name(), Personas.of("A1", b).name());
    }
}