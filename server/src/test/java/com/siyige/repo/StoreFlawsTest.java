package com.siyige.repo;

import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import java.sql.Connection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 抓漏清单带「那句雷的原句」（2026-11-28）。
 *
 * <p>原来 {@code /api/matches/{id}/flaws} 只返回 step / type / hit —— 复盘页只能显示
 * 「抓漏 1/3」，看不出到底是哪句话里埋了雷。现在 {@link Store#flaws} left join sy_turn
 * 把 content / seg / seat 一起带出来。
 *
 * <p>锁三件事：
 * <ol>
 *   <li>(match_id, step) 在 sy_turn 里唯一 → join 不会让行数变多（这里造两条，必须还是两条）</li>
 *   <li>hit 的三种状态原样透传（null / true / false）—— 前端靠它上三种颜色</li>
 *   <li>老数据（sy_flaw 有、sy_turn 没有）用 left join 兜住：行还在，content 为 null</li>
 * </ol>
 */
class StoreFlawsTest {

    private static final String MATCH = "m-test";

    private JdbcTemplate jdbc;
    private Store store;

    @BeforeEach
    void setUp() throws Exception {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:flaws" + UUID.randomUUID().toString().replace("-", "") + ";DB_CLOSE_DELAY=-1");
        ds.setUser("sa");
        ds.setPassword("");
        try (Connection c = ds.getConnection()) {
            ScriptUtils.executeSqlScript(c, new ClassPathResource("schema.sql"));
        }
        jdbc = new JdbcTemplate(ds);
        store = new Store(jdbc);
    }

    private void turn(int step, String seat, String seg, String content) {
        jdbc.update("insert into sy_turn(match_id,step,seat,seg,content,status,input_type) "
                + "values(?,?,?,?,?,'OK','ai')", MATCH, step, seat, seg, content);
    }

    private void flaw(int step, String type, Boolean hit) {
        jdbc.update("insert into sy_flaw(match_id,step,type,hit) values(?,?,?,?)", MATCH, step, type, hit);
    }

    @Test
    void 每条雷都带上那句原句与环节与席位() {
        turn(5, "B1", "质询", "对方质询：你说的合理由谁认定？");
        turn(9, "B2", "自由辩", "对方自由辩：按你的标准任何推荐都不可接受。");
        flaw(5, "未证前提", null);
        flaw(9, "诉诸权威", true);

        List<Map<String, Object>> rows = store.flaws(MATCH);

        assertEquals(2, rows.size(), "join 不能把行数放大");
        assertEquals(5, ((Number) rows.get(0).get("step")).intValue(), "按 step 升序");
        assertEquals("未证前提", rows.get(0).get("type"));
        assertEquals("对方质询：你说的合理由谁认定？", rows.get(0).get("content"));
        assertEquals("质询", rows.get(0).get("seg"));
        assertEquals("B1", rows.get(0).get("seat"));
        assertEquals("对方自由辩：按你的标准任何推荐都不可接受。", rows.get(1).get("content"));
    }

    @Test
    void hit三态原样透传() {
        turn(1, "B1", "立论", "对方立论");
        turn(2, "B1", "立论", "对方立论二");
        turn(3, "B1", "驳立论", "对方驳立论");
        flaw(1, "循环论证", null);
        flaw(2, "偷换概念", true);
        flaw(3, "以偏概全", false);

        List<Map<String, Object>> rows = store.flaws(MATCH);

        assertEquals(3, rows.size());
        assertNull(rows.get(0).get("hit"), "未作答");
        assertEquals(Boolean.TRUE, rows.get(1).get("hit"), "已抓到");
        assertEquals(Boolean.FALSE, rows.get(2).get("hit"), "没抓到");
    }

    @Test
    void 老数据没有对应turn也不丢行_content为空() {
        turn(1, "B1", "立论", "对方立论");
        flaw(1, "未证前提", null);
        flaw(7, "诉诸权威", null);      // 这一条在 sy_turn 里找不到（老数据）

        List<Map<String, Object>> rows = store.flaws(MATCH);

        assertEquals(2, rows.size(), "left join：缺 turn 的那条雷也要留下");
        assertNotNull(rows.get(1).get("type"));
        assertNull(rows.get(1).get("content"), "没有原句时 content 为 null，前端显示「（这一句没留档）」");
        assertNull(rows.get(1).get("seg"));
    }

    @Test
    void 没有雷时返回空列表() {
        turn(1, "B1", "立论", "对方立论");
        assertTrue(store.flaws(MATCH).isEmpty());
    }
}
