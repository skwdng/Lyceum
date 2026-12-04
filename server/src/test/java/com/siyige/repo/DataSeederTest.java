package com.siyige.repo;

import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import java.sql.Connection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 官方题库种子：铺满 + 幂等。
 *
 * <p>两条要求都是产品侧的真需求：
 * ① 题库页是整页网格，官方题太少会露出大片空白 —— 至少 24 道、四类齐全、三档难度都有；
 * ② **老库重启要能补题**（以前是「空库才灌」，已经有 12 道的老库永远补不上新增那批），
 * 且补完再重启不能重复插。
 */
class DataSeederTest {

    private JdbcTemplate jdbc;
    private Store store;

    @BeforeEach
    void setUp() throws Exception {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:seed" + UUID.randomUUID().toString().replace("-", "") + ";DB_CLOSE_DELAY=-1");
        ds.setUser("sa");
        ds.setPassword("");
        try (Connection c = ds.getConnection()) {
            ScriptUtils.executeSqlScript(c, new ClassPathResource("schema.sql"));
        }
        jdbc = new JdbcTemplate(ds);
        store = new Store(jdbc);
    }

    private int officialCount() {
        Integer n = jdbc.queryForObject(
                "select count(*) from sy_topic where source='official'", Integer.class);
        return n == null ? 0 : n;
    }

    @Test
    @DisplayName("空库跑一次：官方题 ≥24 道，四类齐全、三档难度都有")
    void 空库一次灌满() {
        new DataSeeder(store).run();

        assertTrue(officialCount() >= 24, "题库要铺得满，实际 " + officialCount());

        List<Map<String, Object>> rows = store.topics(null, null);
        Set<String> cats = new HashSet<>(), diffs = new HashSet<>(), titles = new HashSet<>();
        for (Map<String, Object> r : rows) {
            cats.add(String.valueOf(r.get("cat")));
            diffs.add(String.valueOf(r.get("diff")));
            String title = String.valueOf(r.get("title"));
            assertTrue(title.length() >= 12 && title.length() <= 24,
                    "标题长度要在 12–24 字：" + title + "（" + title.length() + "）");
            assertTrue(titles.add(title), "标题不能重复：" + title);
        }
        assertEquals(Set.of("科技", "社会", "教育", "价值"), cats, "四类必须齐全");
        assertEquals(Set.of("新手", "进阶", "竞赛"), diffs, "三档难度都要有");
        assertEquals("official", String.valueOf(rows.get(0).get("source")));
    }

    @Test
    @DisplayName("老库（已有 12 道）重启：补齐新增题，且一次只补一次")
    void 老库能补齐() {
        // 造一个"上线前的老库"：只有最初那批
        for (String[] t : new String[][]{
                {"t1", "人工智能生成内容是否应当享有著作权", "科技", "进阶"},
                {"t4", "高校是否应当取消期末考试", "教育", "新手"},
                {"t5", "公平与效率哪一个更应优先", "价值", "竞赛"}}) {
            store.insertTopic(t[0], t[1], t[2], t[3], "official",
                    com.siyige.service.AuditService.sha256(t[1]));
        }
        assertEquals(3, officialCount());

        new DataSeeder(store).run();
        int afterFirst = officialCount();
        assertTrue(afterFirst >= 24, "老库重启后必须补满，实际 " + afterFirst);

        // 再重启两次：一道都不能多
        new DataSeeder(store).run();
        new DataSeeder(store).run();
        assertEquals(afterFirst, officialCount(), "重启必须幂等，不能重复插");
        Integer dup = jdbc.queryForObject(
                "select count(*) from (select title from sy_topic group by title having count(*) > 1) x",
                Integer.class);
        assertEquals(0, dup, "不能出现重复标题");
    }

    @Test
    @DisplayName("按标题去重：别的 id 手工加过同一道题时不再插第二遍")
    void 按标题hash去重() {
        store.insertTopic("t999", "节假日调休制度是否应当彻底取消", "社会", "新手", "custom",
                com.siyige.service.AuditService.sha256("节假日调休制度是否应当彻底取消"));

        new DataSeeder(store).run();

        Integer same = jdbc.queryForObject(
                "select count(*) from sy_topic where title='节假日调休制度是否应当彻底取消'", Integer.class);
        assertEquals(1, same, "同标题只能有一条（不论 id 与 source）");
        assertFalse(store.topic("t19") != null, "已经被别人加过的那道题不该再用 t19 插一份");
    }

    @Test
    @DisplayName("被下架（REJECT）的老题也算已存在，不会因为前台过滤而被重新插一遍")
    void 下架题不会重复插() {
        store.insertTopic("t14", "人工智能辅助诊断是否应承担医疗责任", "科技", "竞赛", "official",
                com.siyige.service.AuditService.sha256("人工智能辅助诊断是否应承担医疗责任"));
        store.markModeration("t14", "REJECT", "测试用下架");

        new DataSeeder(store).run();

        Integer rows = jdbc.queryForObject("select count(*) from sy_topic where id='t14'", Integer.class);
        assertEquals(1, rows, "按 id 判重要绕过 mod_status 过滤");
    }

    @Test
    @DisplayName("id 稳定：seed 后每道题的 id 与配置一致（前端/对局都按 id 引用）")
    void id稳定且带hash() {
        new DataSeeder(store).run();
        Map<String, String> expect = new HashMap<>();
        expect.put("t14", "人工智能辅助诊断是否应承担医疗责任");
        expect.put("t27", "科技进步是否必然带来幸福感的提升");

        for (Map.Entry<String, String> e : expect.entrySet()) {
            Map<String, Object> row = store.topic(e.getKey());
            assertEquals(e.getValue(), row.get("title"), e.getKey() + " 的 id 必须稳定");
            assertEquals("official", row.get("source"));
            assertEquals(com.siyige.service.AuditService.sha256(e.getValue()),
                    row.get("title_hash"), "hash 用现有方式（AuditService.sha256）生成");
        }
    }
}
