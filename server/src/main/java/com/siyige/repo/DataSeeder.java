package com.siyige.repo;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * 启动时补齐官方辩题（题库内题目默认已审核，不再走 AI 审核）。
 *
 * <p><b>为什么不是"只在空库时灌"</b>：题库页要铺满整页网格，官方题从 12 道扩到 26 道时，
 * 老库（已经有 12 道）按"空库才灌"的旧逻辑永远不会补上新增的那批。
 * 所以改成**逐题幂等**：按 id（含被下架的）、标题、title_hash 三重判重，只插缺的那些。
 * 重启多少遍都只会补一次。
 */
@Component
public class DataSeeder implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);

    /**
     * 官方题库：{id, 标题, 分类, 难度}。
     *
     * <p>约束（前端整页网格按这个挑）：标题 12–24 字、像真实辩题（可正反两说）、
     * 四类齐全、三档难度都有。新增题一律从 t14 往后接，id 稳定不改——它是对局与复盘的外键。
     */
    private static final String[][] TOPICS = {
            // ---- 科技 ----
            {"t1",  "人工智能生成内容是否应当享有著作权",     "科技", "进阶"},
            {"t3",  "大数据算法推荐是否加剧了信息茧房",       "科技", "竞赛"},
            {"t10", "自动驾驶应当优先于公共交通发展吗",       "科技", "竞赛"},
            {"t12", "人工智能应当拥有法律人格吗",             "科技", "进阶"},
            {"t14", "人工智能辅助诊断是否应承担医疗责任",     "科技", "竞赛"},
            {"t15", "开源软件作者应为衍生项目的问题担责吗",   "科技", "进阶"},
            {"t16", "强制要求人脸识别进校园是否正当",         "科技", "进阶"},
            {"t17", "算法定价是否应当被认定为价格操纵",       "科技", "竞赛"},

            // ---- 社会 ----
            {"t2",  "应不应该全面推行远程办公",               "社会", "新手"},
            {"t6",  "短视频对青少年的影响利大于弊",           "社会", "进阶"},
            {"t7",  "是否应当立法限制未成年人使用社交媒体",   "社会", "进阶"},
            {"t18", "城市是否应当全面禁止电动车进入人行道",   "社会", "新手"},
            {"t19", "节假日调休制度是否应当彻底取消",         "社会", "新手"},
            {"t20", "外卖平台应当为骑手交通事故担责吗",       "社会", "进阶"},
            {"t21", "社区养老应以家庭为主还是以机构为主",     "社会", "进阶"},

            // ---- 教育 ----
            {"t4",  "高校是否应当取消期末考试",               "教育", "新手"},
            {"t8",  "大学教育应以就业为导向还是以通识为本",   "教育", "进阶"},
            {"t11", "考研热是理性选择还是盲目跟风",           "教育", "新手"},
            {"t22", "中小学是否应当把编程列为必修课",         "教育", "新手"},
            {"t23", "高校教师评价应以教学为主还是科研为主",   "教育", "进阶"},
            {"t24", "职业教育与普通高中分流是否应当提前",     "教育", "竞赛"},

            // ---- 价值 ----
            {"t5",  "公平与效率哪一个更应优先",               "价值", "竞赛"},
            {"t9",  "人类是否应当主动与外星文明接触",         "价值", "竞赛"},
            {"t25", "个人隐私与公共安全冲突时该优先哪一方",   "价值", "竞赛"},
            {"t26", "善意的谎言是否可以被道德所允许",         "价值", "新手"},
            {"t27", "科技进步是否必然带来幸福感的提升",       "价值", "进阶"}
    };

    private final Store store;

    public DataSeeder(Store store) { this.store = store; }

    @Override
    public void run(String... args) {
        // 已有的题（标题与 title_hash）先读一遍：库小、只在启动时跑，逐条查重并不贵
        Set<String> titles = new HashSet<>();
        Set<String> hashes = new HashSet<>();
        for (Map<String, Object> t : store.topics(null, null)) {
            titles.add(String.valueOf(t.get("title")).trim());
            Object h = t.get("title_hash");
            if (h != null && !String.valueOf(h).isBlank()) hashes.add(String.valueOf(h));
        }

        int added = 0;
        for (String[] t : TOPICS) {
            String id = t[0];
            String title = t[1];
            String hash = com.siyige.service.AuditService.sha256(title);

            // ① 按 id 判重：store.topic() 不过滤 mod_status，被下架/驳回的老题也算"已存在"
            if (store.topic(id) != null) continue;
            // ② 按标题 / title_hash 判重：防止别人用别的 id 手工加过同一道题
            if (titles.contains(title) || hashes.contains(hash)) continue;

            store.insertTopic(id, title, t[2], t[3], "official", hash);
            titles.add(title);
            hashes.add(hash);
            added++;
        }
        if (added > 0) {
            log.info("官方题库补齐 {} 道（共 {} 道配置，库内已有 {} 道）",
                    added, TOPICS.length, TOPICS.length - added);
        }
    }
}
