<script setup>
/**
 * 单人辩论（等价旧 solo.js）：题库 / 自定义辩题审核 / 选座位 / 开局。
 *
 * 选座位面板在旧版是 `openSeatPanel()` 动态拼 innerHTML，这里改成一个受控弹窗（state 驱动），
 * 行为一致：至少留一个席位、多个席位=一人分饰多角、节奏与陪练强度会影响开局参数。
 *
 * 批 2 起热榜「开辩」直接落到这里（旧版遗留：只能回旧页、丢 topicId）。
 */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { debateApi, baseApi, ApiError } from '../api.js';
import { useDebateStore, SEATS } from '../stores/debate.js';
import { useAuthStore } from '../stores/auth.js';
import { useMetaStore } from '../stores/meta.js';
import { toast } from '../utils/toast.js';

const route = useRoute();
const router = useRouter();
function goOffline() { router.push('/offline'); }
const debate = useDebateStore();
const auth = useAuthStore();
const meta = useMetaStore();

const topics = ref([]);
const hot = ref(null);
const err = ref('');

// 自定义辩题
const customTopic = ref('');
const audit = ref(null);          // {loading, result, reason, suggestions, cached, title}
// 选座位面板
const seatOpen = ref(false);

const hotList = computed(() => ((hot.value && hot.value.list) || []).slice(0, 5));
const hotKey = computed(() => (hot.value && hot.value.key) || '');

/* ==================== 题库筛选（分类 / 难度 / 搜索） ====================
 * 数据全是后端字段（cat / diff / title / hot / plays / source），前端只做过滤，不发新请求。
 * 「自定义」按 source === 'custom' 判断（后端自定义题不进 cat）。
 */
const CATS = ['全部', '科技', '社会', '教育', '价值', '自定义'];
const DIFFS = ['全部', '新手', '进阶', '竞赛'];
const catFilter = ref('全部');
const diffFilter = ref('全部');
const kw = ref('');

const filteredTopics = computed(() => {
  const k = kw.value.trim().toLowerCase();
  return (topics.value || []).filter((t) => {
    if (catFilter.value === '自定义') {
      if (t.source !== 'custom') return false;
    } else if (catFilter.value !== '全部' && t.cat !== catFilter.value) {
      return false;
    }
    if (diffFilter.value !== '全部' && t.diff !== diffFilter.value) return false;
    if (k && !String(t.title || '').toLowerCase().includes(k)) return false;
    return true;
  });
});

/** 分类 chip 上的数量（当前难度/搜索下的计数，便于看出「这个分类有没有题」） */
function countByCat(c) {
  const k = kw.value.trim().toLowerCase();
  return (topics.value || []).filter((t) => {
    if (c === '自定义') { if (t.source !== 'custom') return false; }
    else if (c !== '全部' && t.cat !== c) return false;
    if (diffFilter.value !== '全部' && t.diff !== diffFilter.value) return false;
    if (k && !String(t.title || '').toLowerCase().includes(k)) return false;
    return true;
  }).length;
}

function resetFilters() {
  catFilter.value = '全部';
  diffFilter.value = '全部';
  kw.value = '';
}
const paceHintText = computed(() =>
  debate.pace === 'tight' ? '较短' : debate.pace === 'loose' ? '较长' : '标准'
);
const paceName = computed(() => (debate.pace === 'tight' ? '紧凑' : debate.pace === 'loose' ? '宽松' : '标准'));

/**
 * 单人页只负责「开新局」。
 * 进行中 / 已结束的对局统一在「对局」板块（#/matches）看，这里不再维护第二份列表
 * （用户反馈：列表把选题区挤没了，而且两处逻辑容易不一致）。
 */
onMounted(async () => {
  // 单人页只负责开新局：不要继承上一场对局的席位（否则一进来就是上次的 B2）
  debate.clearSeats();
  try {
    const [t, h] = await Promise.all([debateApi.topics(), baseApi.hot(12)]);
    topics.value = t || [];
    hot.value = h;
  } catch (e) {
    err.value = (e && e.message) || '加载失败';
  }
  // 从热辩榜「开辩」带题进来：#/solo?topic=t3 → 直接把选座面板打开
  if (route.query.topic) openSeat(String(route.query.topic));
});

function diffClass(d) {
  return d === '竞赛' ? 'o' : d === '进阶' ? 'b' : 'g';
}

/** 打开选座面板：topicId 为 null 表示「改席位」（不带题目） */
function openSeat(topicId) {
  debate.pendingTopicId = topicId == null ? null : String(topicId);
  seatOpen.value = true;
  // 档位是「这个部署环境有什么」的静态信息，进面板拉一次（meta 里缓存 5 分钟）
  meta.ensureAiTiers();
}

/**
 * 可选档位：基础版（本地 ollama）没启用时后端给 available:false —— 那种情况**整行不渲染**，
 * 不做置灰（置灰会让用户以为"再充钱就能用"）。后端拉不到时退化成只有高级版，保证还能开局。
 */
const tierList = computed(() => {
  const all = meta.aiTiers ? ['basic', 'pro', 'byok'].map((k) => meta.aiTiers[k]).filter((x) => x && x.available !== false) : [];
  return all.length ? all : [{ key: 'PRO', label: '高级版', note: '平台模型，按 token 计费 + 服务费' }];
});

const curTier = computed(() => tierList.value.find((x) => x.key === debate.tier) || tierList.value[0]);
const tierName = computed(() => (curTier.value && curTier.value.label) || '高级版');

/** 选档位：只存偏好，真正的降级（比如 BYOK 没配 key）由后端 normalize 决定，前端不自己猜 */
function pickTier(t) {
  debate.setTier(t.key);
  toast(
    t.key === 'BASIC'
      ? '已切到基础版（本地免费模型）'
      : t.key === 'BYOK'
        ? '已切到自带 Key（钱包里可填本地模型地址，完全免费）'
        : '已切到高级版（平台模型）'
  );
}

/**
 * 开始对局：只有成功拿到 matchId 才会写 store / 跳对局页。
 * 失败（余额不足 402、房间冲突 409 等）由 store 弹 toast，这里 keep 住选项面板，不写 sy_match。
 */
async function startFromPanel() {
  if (!debate.mySeats.length) {
    seatOpen.value = true;                     // 没有席位就停在选座面板，不放行
    toast('先选一个席位，再进入对局');
    return;
  }
  seatOpen.value = false;
  if (!auth.user) {
    toast('登录后才能开始辩论');
    router.push({ name: 'login', query: { next: '/solo' } });
    return;
  }
  // 已经有一场在打：先问一句，但**不再提供「回到那一场」入口**（对局都去 #/matches 看）
  if (debate.matchId && debate.match && debate.match.status === 'RUNNING') {
    const startNew = window.confirm(
      '你有一场未完成的对局。\n\n「确定」：放弃它，开新的一局（旧局按已用量结算）\n「取消」：留在本页，去「对局」板块可以继续那一场');
    if (!startNew) return;
    debate.reset();
  }
  const id = debate.pendingTopicId;
  const matchId = await debate.createMatch(id ? { topicId: id } : {});
  if (matchId) router.push({ name: 'match' });
}

// ==================== 自定义辩题：先过可辩性审核 ====================

async function useCustomTopic(titleOverride) {
  const title = String(titleOverride != null ? titleOverride : customTopic.value).trim();
  if (!title) return toast('先写一个辩题');
  if (!auth.user) {
    toast('登录后才能提交自定义辩题');
    router.push({ name: 'login', query: { next: '/solo' } });
    return;
  }
  audit.value = { loading: true, title };
  try {
    const r = await debateApi.auditTopic(title);
    audit.value = { loading: false, title, ...(r || {}) };
    // 审核通过 → 直接进选座位
    if (r && r.result === 'PASS') {
      audit.value = null;
      toast('审核通过，开始选位置');
      debate.pendingTitle = title;
      openSeat(null);
    }
  } catch (e) {
    audit.value = { loading: false, title, result: 'ERROR', reason: errText(e) };
  }
}

function adopt(s) {
  customTopic.value = s;
  useCustomTopic(s);
}

function errText(e) {
  if (e instanceof ApiError) return e.code || e.message;
  return (e && e.message) || '审核失败';
}
</script>

<template>
  <h1 class="pg">单人辩论</h1>
  <p class="sub">选一道题（或自己填）→ 选位置 → 直接开打。不建房、不等人，缺的席位由 AI 补齐。</p>

  <div v-if="err" class="card"><div class="empty">{{ err }}</div></div>

  <template v-else>
    <!-- ① 顶部：自拟辩题 + 当前席位（高度收紧，把空间留给题库） -->
    <div class="grid g2 solo-top">
      <div class="card solo-custom">
        <b style="font-size: 13px">自己出一个辩题 <span class="tag b">AI 审核</span></b>
        <input
          v-model="customTopic"
          class="btn ghost"
          style="width: 100%; text-align: left; padding: 8px 12px; margin-top: 8px"
          placeholder="例如：该不该把 AI 生成内容算作学术不端"
          @keydown.enter="useCustomTopic()"
        >
        <div class="row" style="margin-top: 8px">
          <button class="btn primary sm" @click="useCustomTopic()">用这个题开练</button>
          <button class="btn ghost sm" @click="goOffline">离线对练</button>
        </div>
      </div>

      <div class="card">
        <b style="font-size: 13px">当前席位</b>
        <div style="font-size: 12.5px; color: var(--text-2); margin-top: 6px; line-height: 1.7">
          <b style="color: var(--accent)">{{ debate.mySeats.length ? debate.mySeats.join('、') : '未选择' }}</b> · 本场发言
          <b style="color: var(--accent)">{{ debate.myTurnCount }}</b> 次
        </div>
        <div class="row" style="margin-top: 8px">
          <button class="btn sm ghost" @click="openSeat(null)">改席位</button>
          <select v-model="debate.mode" class="btn sm ghost" @change="debate.setMode(debate.mode)">
            <option value="FULL">全流程（约 18 步）</option>
            <option value="SPRINT">快速（10 步）</option>
          </select>
        </div>
      </div>
    </div>

    <!-- ② 题库：整页主区（工具条 + 自适应网格） -->
    <div class="topics-head">
      <div class="row" style="justify-content: space-between; align-items: baseline; flex-wrap: wrap">
        <b style="font-size: 14px">题库</b>
        <span class="topics-count">共 {{ filteredTopics.length }} 题</span>
      </div>

      <div class="topic-tools">
        <div class="tf-row">
          <span class="tf-lb">分类</span>
          <button
            v-for="c in CATS"
            :key="'c' + c"
            type="button"
            class="chip"
            :class="{ on: catFilter === c }"
            @click="catFilter = c"
          >{{ c }}<span v-if="countByCat(c)" class="chip-n">{{ countByCat(c) }}</span></button>
        </div>

        <div class="tf-row">
          <span class="tf-lb">难度</span>
          <button
            v-for="d in DIFFS"
            :key="'d' + d"
            type="button"
            class="chip"
            :class="{ on: diffFilter === d }"
            @click="diffFilter = d"
          >{{ d }}</button>
        </div>

        <div class="tf-row tf-search">
          <input
            v-model="kw"
            class="inp"
            type="search"
            placeholder="搜题目关键词…"
            aria-label="搜索辩题"
          >
          <button v-if="kw || catFilter !== '全部' || diffFilter !== '全部'" class="chip chip-clear" @click="resetFilters">清空筛选</button>
        </div>
      </div>
    </div>

    <div v-if="filteredTopics.length" class="topic-grid">
      <div
        v-for="t in filteredTopics"
        :key="t.id"
        class="topic tcard"
        @click="openSeat(t.id)"
      >
        <h3 class="tcard-title">{{ t.title }}</h3>
        <div class="row" style="gap: 6px">
          <span class="tag">{{ t.cat }}</span>
          <span class="tag" :class="diffClass(t.diff)">{{ t.diff }}</span>
          <span class="tag">🔥 {{ t.hot }}</span>
          <span v-if="t.source === 'custom'" class="tag b">自定义</span>
        </div>
        <div class="meta">
          <span>已辩 {{ t.plays }} 场</span>
          <span class="go">开练 →</span>
        </div>
      </div>
    </div>

    <div v-else class="card empty-topics">
      <div class="empty" style="padding: 10px 0">
        {{ topics.length ? '没有匹配的题，换个筛选或自己出题' : '题库加载中…' }}
      </div>
      <div class="row" style="justify-content: center; margin-top: 8px">
        <button v-if="topics.length" class="btn sm ghost" @click="resetFilters">清空筛选</button>
      </div>
    </div>

    <!-- ③ 热辩榜：底部横向条（不再挤压题库） -->
    <div class="card hot-strip-card">
      <div class="row" style="justify-content: space-between; align-items: baseline; margin-bottom: 8px">
        <b style="font-size: 13px">🔥 热辩榜</b>
        <a style="font-size: 12px; color: var(--accent); cursor: pointer" @click="router.push({ name: 'hot' })">
          完整榜单 →
        </a>
      </div>
      <div class="hot-strip">
        <button
          v-for="(x, i) in hotList"
          :key="'h' + x.topicId"
          type="button"
          class="hcard"
          :class="{ top1: i === 0 }"
          @click="openSeat(x.topicId)"
        >
          <span class="rk">{{ x.rank }}</span>
          <span class="hcard-tt">{{ x.title }}</span>
          <span class="heatbar"><i :style="{ width: Math.min(100, x.score / 2) + '%' }"></i></span>
          <span class="sc">{{ x.score }}</span>
        </button>
      </div>
      <div style="font-size: 11px; color: var(--muted-3); margin-top: 8px">
        实时热度 · 开辩、发言、打完都会加分，随时间衰减
      </div>
    </div>
  </template>

  <!-- ==================== 选座位面板 ==================== -->
  <div v-if="seatOpen" class="mask" @click.self="seatOpen = false">
    <div class="panel seat-panel">
      <h2>你要坐哪几个位置？</h2>
      <div class="desc">选中的席位由你发言，其余自动由 AI 占满。多个位置 = 一个人分饰多角。</div>

      <div class="seats">
        <div>
          <div class="row" style="margin-bottom: 7px"><span class="tag b">正方</span></div>
          <div class="seat-grid">
            <div
              v-for="s in SEATS.filter((x) => x.side === 'A')"
              :key="s.k"
              class="seat"
              :class="{ on: debate.mySeats.includes(s.k) }"
              @click="debate.toggleSeat(s.k)"
            >
              <div class="k">{{ s.k }}</div>
              <div class="r">{{ s.role }}</div>
            </div>
          </div>
        </div>
        <div>
          <div class="row" style="margin-bottom: 7px"><span class="tag o">反方</span></div>
          <div class="seat-grid">
            <div
              v-for="s in SEATS.filter((x) => x.side === 'B')"
              :key="s.k"
              class="seat"
              :class="{ on: debate.mySeats.includes(s.k) }"
              @click="debate.toggleSeat(s.k)"
            >
              <div class="k">{{ s.k }}</div>
              <div class="r">{{ s.role }}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="presets">
        <button class="preset" :class="{ on: debate.mySeats.join() === 'A1' }" @click="debate.setSeats(['A1'])">只练一辩</button>
        <button class="preset" :class="{ on: debate.mySeats.join() === 'A2' }" @click="debate.setSeats(['A2'])">只练二辩</button>
        <button class="preset" :class="{ on: debate.mySeats.join() === 'A1,A2' }" @click="debate.setSeats(['A1', 'A2'])">一辩 + 二辩</button>
        <button class="preset" :class="{ on: debate.mySeats.join() === 'A1,A2,A3,A4' }" @click="debate.setSeats(['A1', 'A2', 'A3', 'A4'])">己方四人</button>
        <button class="preset" :class="{ on: debate.mySeats.length === 8 }" @click="debate.setSeats(['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'])">正反全占</button>
      </div>

      <div class="row" style="margin-top: 14px; gap: 8px">
        <span style="font-size: 12.5px; color: var(--text-2)">节奏</span>
        <button
          v-for="p in [['tight', '紧凑', '赶时间，练单点'], ['normal', '标准', '一次完整论证'], ['loose', '宽松', '慢慢想、写足']]"
          :key="p[0]"
          class="preset"
          :class="{ on: debate.pace === p[0] }"
          :title="p[2]"
          @click="debate.setPace(p[0])"
        >
          {{ p[1] }}
        </button>
        <span style="font-size: 11.5px; color: var(--muted)">各环节时长不同：立论 {{ paceHintText }}</span>
      </div>

      <div class="row" style="margin-top: 10px; gap: 8px">
        <span style="font-size: 12.5px; color: var(--text-2)">陪练强度</span>
        <button
          v-for="p in [['novice', '新手', '给你台阶，不抓漏洞'], ['pro', '进阶', '正常对抗'], ['contest', '竞赛', '专抓你的漏洞，会埋雷']]"
          :key="p[0]"
          class="preset"
          :class="{ on: debate.difficulty === p[0] }"
          :title="p[2]"
          @click="debate.setDifficulty(p[0])"
        >
          {{ p[1] }}
        </button>
        <span style="font-size: 11.5px; color: var(--muted)">竞赛难度会故意犯逻辑错误，等你抓</span>
      </div>

      <!-- AI 档位：基础版未启用时后端 available=false，这里整行不出现（不是置灰） -->
      <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line-soft)">
        <div class="row" style="gap: 8px; align-items: center; flex-wrap: wrap">
          <span style="font-size: 12.5px; color: var(--text-2)">AI 档位</span>
          <button
            v-for="t in tierList"
            :key="t.key"
            class="preset"
            :class="{ on: debate.tier === t.key }"
            :title="t.note || ''"
            @click="pickTier(t)"
          >
            {{ t.label }}
          </button>
        </div>
        <div style="font-size: 11.5px; color: var(--muted-3); margin-top: 6px; line-height: 1.6">
          {{ (curTier && curTier.note) || '' }}
        </div>
      </div>

      <div class="sum">
        <template v-if="debate.mySeats.length">
          已选：<b>{{ [...debate.mySeats].sort().join(' ') }}</b> · 本场你将发言
          <b>{{ debate.myTurnCount }}</b> 次 · 节奏 <b>{{ paceName }}</b> · 档位 <b>{{ tierName }}</b>
        </template>
        <span v-else style="color: var(--warn)">还没选席位 —— 点上面的席位卡选一个（可多选）才能进入对局</span>
      </div>

      <div class="row" style="justify-content: flex-end; margin-top: 16px">
        <button class="btn ghost" @click="seatOpen = false">取消</button>
        <button class="btn primary" :disabled="!debate.mySeats.length"
                :title="debate.mySeats.length ? '' : '先选一个席位'"
                @click="startFromPanel">进入对局</button>
      </div>
    </div>
  </div>

  <!-- ==================== AI 审核结果 ==================== -->
  <div v-if="audit" class="mask" @click.self="audit = null">
    <div class="panel" style="width: min(560px, 100%)">
      <div class="row" style="gap: 10px; margin-bottom: 6px">
        <span style="font-size: 22px">{{ audit.loading ? '⏳' : audit.result === 'REJECT' ? '⛔' : '✏️' }}</span>
        <h2 :style="{ margin: 0, color: audit.loading ? 'var(--muted)' : audit.result === 'REJECT' ? 'var(--danger)' : 'var(--warn)' }">
          {{ audit.loading ? 'AI 审核中…' : '需要修改' }}
        </h2>
        <span v-if="audit.cached" class="tag">命中缓存</span>
      </div>
      <div class="desc">「{{ audit.title }}」</div>

      <div v-if="audit.loading" class="sum">正在判断：是否可辩 · 正反是否平衡 · 是否合规</div>
      <template v-else>
        <div class="sum"><b>结论：</b>{{ audit.reason }}</div>
        <div v-if="(audit.suggestions || []).length" style="margin-top: 12px; font-size: 12.5px; color: var(--muted)">
          试试这些改写：
        </div>
        <div v-for="(s, i) in audit.suggestions || []" :key="i" class="row" style="margin-top: 6px">
          <span style="flex: 1; font-size: 13px">{{ s }}</span>
          <button class="btn sm ghost" @click="adopt(s)">用这个</button>
        </div>
      </template>

      <div class="row" style="justify-content: flex-end; margin-top: 16px">
        <button class="btn ghost" @click="audit = null">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ==================== 题库：铺满整页 ====================
 * 顶部两块收紧，题库做主区：自适应列（宽屏 5–6 列、窄屏 1–2 列），卡片等高。
 * 热排榜移到底部横向条，不再占右栏压题库宽度。
 */
.solo-top { margin-bottom: 12px; }
.solo-custom { min-width: 0; }

.topics-head { margin: 4px 0 10px; }
.topics-count { font-size: 12px; color: var(--muted); }

.topic-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  margin-top: 8px;
}
.tf-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.tf-lb { font-size: 12px; color: var(--muted); flex-shrink: 0; }
.tf-search { flex: 1 1 220px; min-width: 180px; }
.tf-search .inp { min-height: 34px; font-size: 13px; }

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--text-2, var(--sub));
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}
.chip:hover { border-color: var(--accent-line); color: var(--accent); }
.chip.on { background: var(--blue); border-color: var(--blue); color: var(--text-on-accent, #fff); font-weight: 600; }
.chip-n {
  font-size: 11px;
  opacity: 0.75;
  padding: 0 4px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.08);
}
.chip.on .chip-n { background: rgba(255, 255, 255, 0.22); }
.chip-clear { border-style: dashed; }

.topic-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
  align-content: start;
  margin-bottom: 16px;
}
.tcard {
  display: flex;
  flex-direction: column;
  min-height: 132px;
  height: 100%;
  padding: 14px;
}
.tcard-title {
  font-size: 14.5px;
  line-height: 1.5;
  margin-bottom: 8px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 3em;
}
.tcard .meta { margin-top: auto; padding-top: 10px; }

.empty-topics { margin-bottom: 16px; }

/* 底部热榜：横向滚动卡片条 */
.hot-strip-card { padding-bottom: 10px; }
.hot-strip {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding: 2px 2px 6px;
  scroll-snap-type: x proximity;
  -webkit-overflow-scrolling: touch;
}
.hcard {
  flex: 0 0 210px;
  min-width: 0;
  scroll-snap-align: start;
  display: grid;
  grid-template-columns: 22px 1fr auto;
  grid-template-areas:
    "rk tt sc"
    "rk bar sc";
  gap: 4px 8px;
  align-items: center;
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--panel-2);
  color: var(--ink);
  cursor: pointer;
}
.hcard:hover { border-color: var(--accent-line); }
.hcard.top1 { border-color: var(--accent-line); }
.hcard .rk { grid-area: rk; font-weight: 700; font-size: 13px; color: var(--accent); }
.hcard .hcard-tt {
  grid-area: tt;
  font-size: 12.5px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.hcard .heatbar { grid-area: bar; margin-top: 2px; }
.hcard .sc { grid-area: sc; font-size: 12px; font-weight: 700; color: var(--accent); }

@media (max-width: 860px) {
  .topic-grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
  .tcard { min-height: 118px; padding: 12px; }
  .tcard-title { font-size: 13.5px; min-height: 2.9em; }
  .chip { min-height: 44px; }
  .tf-search .inp { min-height: 44px; }
  .hcard { flex: 0 0 76%; }
}
</style>
