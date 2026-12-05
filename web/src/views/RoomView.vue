<script setup>
/**
 * 多人房间（等价旧 room.js）：建房 / 房间号加入 / 公开房间 / 准备 / 房主开局 / 邀请好友。
 *
 * 身份由令牌决定（前端不传 userId/userName），所以这里只负责「未登录就引导去登录」。
 *
 * 两个入口：
 * · 侧栏「多人辩论」→ 房间列表/建房；
 * · 聊天里的邀请卡片 → `#/room?join=SY-XXXX`，进来自动加入。
 *
 * 轮询 1.2 秒：房间里别人准备/开局要能立刻看到；一旦开局就跳对局页并停轮询。
 */
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { roomApi, socialApi, baseApi, ApiError } from '../api.js';
import { useAuthStore } from '../stores/auth.js';
import { useDebateStore } from '../stores/debate.js';
import { debateApi } from '../api.js';
import { toast } from '../utils/toast.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const debate = useDebateStore();

const rooms = ref([]);
const roomCode = ref('');
const room = ref(null);          // 后端 detail：{ room, seats, mySeat, isHost, canStart, unready, humans }
const mySeat = ref('');
const joinCode = ref('');
/** 建房时房主想坐哪个位置（原来固定 A1，用户反馈没法选）。 */
const hostSeat = ref('A1');
const HOST_SEATS = [
  { k: 'A1', n: '正一' }, { k: 'A2', n: '正二' }, { k: 'A3', n: '正三' }, { k: 'A4', n: '正四' },
  { k: 'B1', n: '反一' }, { k: 'B2', n: '反二' }, { k: 'B3', n: '反三' }, { k: 'B4', n: '反四' }
];
const pollTimer = ref(null);
const listTimer = ref(null);
const startConfirmOpen = ref(false);

/** 后端返回的 viewer 是请求 token 对应的用户；和页面 auth.user 不一致说明串号，直接重载 */
function viewerMatches(d) {
  if (!d || !d.viewer || !auth.user) return true;
  if (String(d.viewer) === String(auth.user.id)) return true;
  location.reload();
  return false;
}
const invite = ref({ open: false, loading: false, friends: [], sent: {}, error: '' });

/* ==================== 加入房间：先进房，再在房间内换座 ====================
 *
 * 用户口径（参考王者荣耀自定义房间）：先到先坐，进房后点空位换座。
 * · 「加入房间」只调 join(不带 seat)，后端自动落第一个空位；
 * · 座位图里点空位 → moveSeat；别人的座位 disabled；
 * · 分享链接进来直接自动加入，失败才退回输入态。
 */
const joining = ref(false);
const movingSeat = ref('');

/* ==================== 分享邀请（短链） ==================== */
const share = ref({ open: false, busy: false, shortUrl: '', target: '', err: '' });

const r = computed(() => (room.value && room.value.room) || {});
const seats = computed(() => (room.value && room.value.seats) || []);
const emptySeats = computed(() => seats.value.filter((s) => !seatTaken(s)).length);
const hostId = computed(() => (room.value && room.value.host) || r.value.host_user || '');

/** 8 个座位的固定顺序（后端 detail.seats 已经是这个顺序，这里只做兜底） */
const SEAT_ALL = [
  { k: 'A1', side: 'A', role: '一辩' }, { k: 'A2', side: 'A', role: '二辩' },
  { k: 'A3', side: 'A', role: '三辩' }, { k: 'A4', side: 'A', role: '四辩' },
  { k: 'B1', side: 'B', role: '一辩' }, { k: 'B2', side: 'B', role: '二辩' },
  { k: 'B3', side: 'B', role: '三辩' }, { k: 'B4', side: 'B', role: '四辩' }
];

/** 座位是否被占（USER 或 AI 都算占；空位才可点） */
function seatTaken(s) {
  return !!(s && (s.occupant === 'USER' || s.occupant === 'AI'));
}

/**
 * 房间档位：后端 `RoomService.start` 取 `room.tier`，没设就是 PRO。
 * 前端**不提供档位选择**（房间层没有这个入参），只把当前口径显示清楚。
 */
const roomTier = computed(() => String(r.value.tier || 'PRO').toUpperCase());

const myReady = computed(() => {
  const mine = seats.value.find((s) => s.seat_key === mySeat.value);
  return !!(mine && mine.ready);
});

onMounted(async () => {
  if (!auth.user) {
    router.push({ name: 'login', query: { next: '/room' } });
    return;
  }
  // 分享链接进来：#/room?join=SY-XXXX → 预填房号并**直接加入**；失败再退回输入态
  const code = String(route.query.join || '').trim().toUpperCase();
  if (code) {
    joinCode.value = code;
    await doJoin(code);
    router.replace({ name: 'room' });     // 把 query 清掉，刷新不会重复触发
    if (!roomCode.value) await loadRooms();   // 加入失败：留在列表页让用户重试
    return;
  }
  await loadRooms();
  startListPoll();
});

onBeforeUnmount(() => {
  stopPoll();
  stopListPoll();
});

watch(roomCode, (v) => {
  if (v) {
    stopListPoll();
    startPoll();
  } else {
    stopPoll();
    loadRooms();
    startListPoll();
  }
});

/** 房间列表也要轮询：不然另一个标签页建房/加入后，这边永远看不到 */
function startListPoll() {
  stopListPoll();
  listTimer.value = setInterval(() => {
    if (!roomCode.value) loadRooms();
  }, 3000);
}

function stopListPoll() {
  if (listTimer.value) {
    clearInterval(listTimer.value);
    listTimer.value = null;
  }
}

async function loadRooms() {
  try {
    rooms.value = (await roomApi.list()) || [];
  } catch (e) {
    rooms.value = [];
  }
}

function startPoll() {
  stopPoll();
  pollTimer.value = setInterval(async () => {
    if (!roomCode.value || !auth.user) return;
    try {
      const d = await roomApi.detail(roomCode.value);
      if (!viewerMatches(d)) return;
      room.value = d;
      // 房主开局 / 别人把所有位置占满开局 → 直接进对局
      // 只在「本会话刚点过开始」时自动跳：否则进房间页会一直把我弹进对局，
      // 「继续进行中的对局」那个入口就永远看不到（B4 新加的手动继续入口需要它）。
      if (d && d.room && d.room.status === 'RUNNING' && d.room.match_id && autoEnter.value) {
        autoEnter.value = false;
        stopPoll();
        await enterMatch(d.room.match_id);
      }
    } catch (e) {
      /* 轮询失败静默，下一轮再试 */
    }
  }, 1200);
}

function stopPoll() {
  if (pollTimer.value) {
    clearInterval(pollTimer.value);
    pollTimer.value = null;
  }
}

async function enterMatch(matchId) {
  debate.matchId = String(matchId);
  await debate.load(true);
  debate.startPoll();
  router.push({ name: 'match' });
}

/* ==================== 继续进行中的对局（其余席位 AI 补齐） ====================
 *
 * 场景：房间开局了，但我离开/刷新/队友散了。房间 detail 里带 match_id，
 * 只要我还在席位里，就能把这一场转成单人局接着打（后端 POST /continue-solo）。
 * 房间状态由 1.2s 轮询维护，`seats` 里能找到我的 seat_key 就说明我确实在场上。
 */
const continuing = ref(false);
/** 只在「我刚点开始辩论」后才自动跳进对局；刷新/回房间页时留给手动「继续这一场」 */
const autoEnter = ref(false);
const canContinue = computed(() => {
  const mid = String(r.value.match_id || '');
  if (!mid || r.value.status !== 'RUNNING') return false;
  if (!mySeat.value) return false;
  return seats.value.some((s) => String(s.seat_key || s.seat || '') === String(mySeat.value));
});

async function continueSolo() {
  const mid = String(r.value.match_id || '');
  if (!mid || continuing.value) return;
  continuing.value = true;
  try {
    await debateApi.continueSolo(mid);
    toast('已转成单人局，其余席位由 AI 补齐');
    await enterMatch(mid);
  } catch (e) {
    toast('继续失败：' + errText(e));
  } finally {
    continuing.value = false;
  }
}

async function createRoom() {
  try {
    const res = await roomApi.create(null, hostSeat.value);
    roomCode.value = res.code;
    room.value = res.detail;
    mySeat.value = res.detail.mySeat;
    toast('房间已创建：' + res.code + ' · 你坐 ' + res.detail.mySeat);
  } catch (e) {
    toast('建房失败：' + errText(e));
  }
}

/** 加入房间：只调 join（不带 seat），后端自动落第一个空位；成功后直接进房间视图 */
async function doJoin(code) {
  const c = String(code || joinCode.value || '').trim().toUpperCase();
  if (!c) return toast('填房间号');
  if (joining.value) return;
  joining.value = true;
  try {
    const d = await roomApi.join(c);
    if (!viewerMatches(d)) return;
    room.value = d;
    roomCode.value = c;
    mySeat.value = (d && d.mySeat) || '';
    joinCode.value = c;
    toast('已加入 ' + c + (mySeat.value ? ' · 你坐 ' + mySeat.value : ''));
  } catch (e) {
    const errCode = (e && e.code) || '';
    const map = {
      ROOM_NOT_FOUND: '房间不存在或已关闭',
      ROOM_FULL: '房间已经坐满了',
      ROOM_RUNNING: '这一场已经开始了'
    };
    toast('加入失败：' + (map[errCode] || errText(e)));
  } finally {
    joining.value = false;
  }
}

/**
 * 房间内换座：点空位 → POST /rooms/{code}/seat {seat}。
 * 成功/被抢都刷新 detail（换座后「准备」会被后端重置，直接按 detail 渲染即可）。
 */
async function moveSeat(seat) {
  const code = roomCode.value;
  if (!code || movingSeat.value) return;
  if (seat === mySeat.value) return;
  const target = seats.value.find((s) => s.seat_key === seat);
  if (seatTaken(target)) return;            // 别人的位置不可点（UI 已 disabled，这里兜底）
  movingSeat.value = seat;
  try {
    await roomApi.moveSeat(code, seat);
    toast('已换到 ' + seat);
  } catch (e) {
    const status = (e && e.status) || 0;
    const errCode = (e && e.code) || '';
    if (status === 409 || errCode === 'SEAT_TAKEN' || errCode === 'SEAT_OCCUPIED') {
      toast('这个位置刚被占了');
    } else {
      toast('换座失败：' + errText(e));
    }
  } finally {
    movingSeat.value = '';
  }
  // 无论成败都按服务端的最新座位图刷新
  try {
    const d = await roomApi.detail(code);
    room.value = d;
    mySeat.value = (d && d.mySeat) || mySeat.value;
  } catch (e) {
    /* 刷新失败下一轮轮询会补上 */
  }
}

/* ==================== 分享邀请：短链 ==================== */

/** 复制：优先 clipboard，失败回退 execCommand */
async function copyText(text, label) {
  const t = String(text || '');
  if (!t) return;
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(t);
      ok = true;
    }
  } catch (e) {
    ok = false;
  }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {
      ok = false;
    }
  }
  toast(ok ? '已复制' + (label ? '：' + label : '') : '复制失败，请长按手动复制');
}

/** 构造邀请长链：pathname 已经带 /siyige/v2/ 前缀 */
function inviteTarget(code) {
  const base = (typeof location !== 'undefined' ? location.pathname : '/v2/index.html') || '/v2/index.html';
  return base + '#/room?join=' + encodeURIComponent(code || roomCode.value);
}

/** 打开分享弹层：先试短链，失败就用长链，不阻断分享 */
async function openShare(autoCopy) {
  const code = roomCode.value;
  if (!code) return;
  const target = inviteTarget(code);
  share.value = { open: true, busy: true, shortUrl: '', target, err: '' };
  try {
    const d = await baseApi.shortlink(target);
    const url = d && (d.url || d.shortUrl || d.path);
    share.value.shortUrl = url ? String(url) : '';
    if (!share.value.shortUrl) share.value.err = '短链服务没返回地址，先用长链接';
  } catch (e) {
    // 404 / 网络：回退长链接
    share.value.err = '短链暂时不可用，先用长链接';
  } finally {
    share.value.busy = false;
  }
  if (autoCopy) await copyText(share.value.shortUrl || target, share.value.shortUrl ? '邀请短链' : '邀请链接');
}

async function leaveRoom() {
  try {
    await roomApi.leave(roomCode.value);
  } catch (e) {
    /* 退出失败也照样清本地状态 */
  }
  stopPoll();
  roomCode.value = '';
  room.value = null;
  mySeat.value = '';
  await loadRooms();
}

async function toggleReady() {
  try {
    room.value = await roomApi.ready(roomCode.value, !myReady.value);
  } catch (e) {
    toast('操作失败：' + errText(e));
  }
}

function requestStart() {
  startConfirmOpen.value = true;
}

async function confirmStart() {
  startConfirmOpen.value = false;
  await startRoom();
}

async function startRoom() {
  try {
    const res = await roomApi.start(roomCode.value);
    autoEnter.value = true;          // 我刚开局：轮询看到 RUNNING 就直接进对局
    stopPoll();
    await enterMatch(res.matchId);
  } catch (e) {
    toast('开局失败：' + errText(e));
  }
}

function copyRoom() {
  try {
    navigator.clipboard?.writeText(roomCode.value)?.catch(() => {});
  } catch (e) {
    /* 忽略 */
  }
  toast('已复制：' + roomCode.value);
}

// ==================== 邀请好友 ====================

async function openInvite() {
  invite.value = { open: true, loading: true, friends: [], sent: {}, error: '' };
  try {
    const res = await socialApi.friends();
    invite.value.friends = (res && res.items) || [];
  } catch (e) {
    invite.value.error = errText(e) || '好友列表加载失败';
  }
  invite.value.loading = false;
}

async function sendInvite(f) {
  try {
    await roomApi.invite(f.id, roomCode.value, r.value.topic_title || '');
    invite.value.sent[f.id] = true;
    toast('邀请已发出');
  } catch (e) {
    const code = e instanceof ApiError ? e.code : '';
    const map = {
      NOT_FRIEND: '你们不是好友，不能邀请',
      INVALID_ROOM_CODE: '房间号格式不对',
      INVALID_TARGET: '邀请对象不对'
    };
    toast(map[code] || '邀请失败：' + errText(e).slice(0, 40));
  }
}

function errText(e) {
  if (e instanceof ApiError) return e.code || e.message;
  return (e && e.message) || '';
}

function roleTag(s) {
  if (s.occupant !== 'USER') return '';
  return String(s.user_id) === String(hostId.value)
    ? { cls: 'tag', text: '房主' }
    : { cls: 'tag g', text: '玩家' };
}
</script>

<template>
  <!-- ==================== 房间列表（还没进房间） ==================== -->
  <template v-if="!roomCode">
    <h1 class="pg">多人辩论</h1>

    <div class="grid g3" style="max-width: 1000px">
      <div class="card">
        <b style="font-size: 13px">① 创建房间</b>
        <p style="font-size: 12px; color: var(--muted); margin: 8px 0 10px">随机抽一道题，选一个位置坐下（房主免准备，空位由 AI 补）。</p>
        <div class="row" style="flex-wrap: wrap; gap: 6px; margin-bottom: 10px">
          <button
            v-for="s in HOST_SEATS"
            :key="s.k"
            class="btn sm"
            :class="hostSeat === s.k ? 'primary' : 'ghost'"
            @click="hostSeat = s.k"
          >{{ s.k }} {{ s.n }}</button>
        </div>
        <button class="btn primary" style="width: 100%" @click="createRoom">＋ 建房（坐 {{ hostSeat }}）</button>
      </div>

      <div class="card">
        <b style="font-size: 13px">② 房间号加入</b>
        <input
          v-model="joinCode"
          class="btn ghost"
          style="width: 100%; margin: 10px 0; text-align: left; padding: 8px 12px"
          placeholder="SY-XXXX"
          @keydown.enter="doJoin(joinCode)"
        >
        <button class="btn primary" style="width: 100%" :disabled="joining" @click="doJoin(joinCode)">
          {{ joining ? '正在进房…' : '加入房间' }}
        </button>
        <div class="join-tip">进房后自动坐第一个空位，可以在房间里的座位图上换座。</div>
      </div>

      <div class="card">
        <b style="font-size: 13px">③ 公开房间</b>
        <div style="font-size: 12.5px; color: var(--text-2); line-height: 2; margin-top: 8px">
          <div v-for="x in rooms" :key="x.code" class="row" style="justify-content: space-between">
            <span class="mono">{{ x.code }}</span>
            <span style="flex: 1; margin: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
              {{ x.topic_title }}
            </span>
            <a style="color: var(--accent); cursor: pointer" @click="doJoin(x.code)">加入</a>
          </div>
          <div v-if="!rooms.length" class="empty">现在没有公开房间</div>
        </div>
      </div>
    </div>
  </template>

  <!-- ==================== 房间内 ==================== -->
  <template v-else>
    <div class="row" style="justify-content: space-between; margin-bottom: 12px">
      <div>
        <h1 class="pg">{{ r.topic_title || '房间' }}</h1>
        <p class="sub" style="margin: 0">
          房间 <span class="mono">{{ roomCode }}</span> · {{ r.status || '' }} · 真人
          {{ (room && room.humans) || 0 }}/8 {{ room && room.isHost ? '· 你是房主' : '' }}
        </p>
      </div>
      <div class="row">
        <button class="btn ghost" @click="copyRoom">复制房间号</button>
        <button class="btn ghost" @click="openShare(true)">分享邀请</button>
        <button v-if="room && room.isHost" class="btn ghost" @click="openInvite">邀请好友</button>
        <button class="btn ghost" @click="leaveRoom">退出</button>
        <button v-if="room && room.isHost" class="btn primary" :disabled="!room.canStart" @click="requestStart">
          开始辩论{{ room.canStart ? (emptySeats ? '（空位 AI 补齐）' : '') : '（' + ((room.unready || []).length) + ' 人未准备）' }}
        </button>
        <button v-else class="btn primary" @click="toggleReady">{{ myReady ? '取消准备' : '准备' }}</button>
      </div>
    </div>

    <!-- 房间里已有进行中的对局、我也在席位里 → 可以把它转成单人局接着打（其余席位 AI 补齐） -->
    <div
      v-if="canContinue"
      class="card"
      style="margin-bottom: 12px; border-color: var(--line); background: var(--panel-3); display: flex; align-items: center; gap: 12px; flex-wrap: wrap"
    >
      <div style="flex: 1; min-width: 200px">
        <b style="font-size: 12.5px">这一场还能接着打</b>
        <div style="font-size: 11.5px; color: var(--muted); margin-top: 3px">
          房间已开局 · 你坐 {{ mySeat }} · 继续后其余席位自动由 AI 补齐
        </div>
      </div>
      <button class="btn primary sm" :disabled="continuing" @click="continueSolo">
        {{ continuing ? '正在开始…' : '继续这一场（其余席位 AI 补齐）' }}
      </button>
    </div>

    <div class="card" style="margin-bottom: 12px">
      <div class="row" style="gap: 10px; align-items: center">
        <b style="font-size: 12.5px">房间号</b>
        <span
          class="mono"
          style="font-size: 16px; letter-spacing: 2px; color: var(--accent); background: var(--accent-weak); border-radius: 7px; padding: 3px 10px"
        >
          {{ roomCode }}
        </span>
        <button class="btn sm ghost" @click="openShare(true)">复制邀请链接</button>
      </div>
      <div style="margin-top: 6px; font-size: 11.5px; color: var(--muted)">
        队友点邀请链接进来会直接进房，再点空位换座
      </div>
      <div style="margin-top: 4px; font-size: 11.5px; color: var(--muted)">
        费用：房主承担 · 高级版({{ roomTier }}){{ room && room.isHost ? '（你是房主）' : '' }} · 其余席位不扣费
      </div>
    </div>

    <!-- 座位图：自己的高亮标「你」，空位可点换座，别人的位置不可点 -->
    <div class="strip seatmap">
      <button
        v-for="s in seats"
        :key="s.seat_key"
        type="button"
        class="sp"
        :class="{ me: s.seat_key === mySeat, free: !seatTaken(s), taken: seatTaken(s) && s.seat_key !== mySeat }"
        :disabled="seatTaken(s) || movingSeat === s.seat_key"
        :aria-label="s.seat_key + ' ' + (s.seat_key === mySeat ? '你的位置' : seatTaken(s) ? '已被占用' : '空位，点击换到这里')"
        :title="s.seat_key === mySeat ? '你在这里' : seatTaken(s) ? (s.occupant === 'AI' ? 'AI 占位' : '已被占用') : '点一下换到这个位置'"
        @click="moveSeat(s.seat_key)"
      >
        <div class="av" :class="s.side === 'A' ? 'a' : 'b'">
          {{ s.seat_key === mySeat ? '你' : String(s.occupant === 'USER' ? s.user_name || '?' : s.occupant === 'AI' ? 'AI' : '空').slice(0, 1) }}
        </div>
        <div style="min-width: 0">
          <div class="nm">
            <template v-if="s.seat_key === mySeat">你（{{ s.seat_key }}）</template>
            <template v-else-if="s.occupant === 'USER'">{{ s.user_name || '未知' }}</template>
            <template v-else-if="s.occupant === 'AI'">{{ s.user_name || 'AI' }}</template>
            <template v-else>空位</template>
            <span v-if="roleTag(s)" :class="roleTag(s).cls">{{ roleTag(s).text }}</span>
          </div>
          <div class="rl">
            {{ s.seat_key }} · {{ s.side === 'A' ? '正方' : '反方' }}{{ s.role }}{{ s.ready ? ' · 已准备' : '' }}{{ s.seat_key !== mySeat && !seatTaken(s) ? ' · 点我换座' : '' }}
          </div>
        </div>
      </button>
    </div>

    <details class="card" style="margin-bottom: 12px">
      <summary style="cursor: pointer; font-size: 12.5px; font-weight: 600">席位详情（{{ seats.length }}）</summary>
      <table class="t" style="margin-top: 8px">
        <thead>
          <tr><th>席位</th><th>辩位</th><th>占位</th><th>准备</th></tr>
        </thead>
        <tbody>
          <tr v-for="s in seats" :key="s.seat_key">
            <td class="mono">{{ s.seat_key }}</td>
            <td>{{ s.role }}</td>
            <td>
              <template v-if="s.occupant === 'USER'">
                {{ s.user_name || '未知' }}
                <span v-if="roleTag(s)" :class="roleTag(s).cls">{{ roleTag(s).text }}</span>
                <span v-if="s.seat_key === mySeat" class="tag">你</span>
              </template>
              <template v-else-if="s.occupant === 'AI'">AI</template>
              <span v-else style="color: var(--muted-3)">空位（开局补 AI）</span>
            </td>
            <td>
              <span v-if="s.occupant === 'AI'" class="tag g">AI 就绪</span>
              <span v-else-if="s.occupant !== 'USER'" class="tag">AI 补齐</span>
              <span v-else-if="s.ready" class="tag g">已准备</span>
              <span v-else class="tag">未准备</span>
            </td>
          </tr>
        </tbody>
      </table>
    </details>
  </template>

  <!-- 开局确认：空位会由 AI 补齐，避免误触 -->
  <div v-if="startConfirmOpen" class="mask" @click.self="startConfirmOpen = false">
    <div class="sh-box" role="dialog" aria-modal="true" aria-label="开始辩论确认">
      <b style="font-size: 14px">开始辩论？</b>
      <p style="font-size: 12.5px; color: var(--muted); margin: 10px 0 14px; line-height: 1.7">
        {{ emptySeats ? '还有 ' + emptySeats + ' 个空位，将由 AI 补齐。' : '所有席位已就位。' }}
        开局后不能再换座。
      </p>
      <div class="row" style="justify-content: flex-end; gap: 8px">
        <button class="btn ghost" type="button" @click="startConfirmOpen = false">再等等</button>
        <button class="btn primary" type="button" @click="confirmStart">确认开始</button>
      </div>
    </div>
  </div>

  <!-- ==================== 邀请好友弹窗 ==================== -->
  <div v-if="invite.open" class="mask" @click.self="invite.open = false">
    <div class="iv-box">
      <div class="iv-head">
        <b>邀请好友加入</b>
        <button class="btn ghost sm" @click="invite.open = false">关闭</button>
      </div>
      <p class="sub" style="margin: 0 0 10px">
        房间 <span class="mono">{{ roomCode }}</span> · 对方会收到一张卡片，点一下就能进
      </p>
      <div class="iv-list">
        <div v-if="invite.loading" class="empty" style="padding: 24px">加载好友…</div>
        <div v-else-if="invite.error" class="empty" style="padding: 24px">{{ invite.error }}</div>
        <template v-else-if="invite.friends.length">
          <div v-for="f in invite.friends" :key="f.id" class="fr-row">
            <div class="fr-av">{{ String(f.name || '?').slice(0, 1) }}</div>
            <div class="fr-main">
              <div class="fr-name">{{ f.name }}</div>
              <div class="fr-id">@{{ f.id }}</div>
            </div>
            <div class="fr-act">
              <button v-if="invite.sent[f.id]" class="btn ghost" disabled>已邀请</button>
              <button v-else class="btn primary" @click="sendInvite(f)">邀请</button>
            </div>
          </div>
        </template>
        <div v-else class="empty" style="padding: 24px">
          还没有好友<br><span class="sub">先去「好友」页搜人加好友，再回来邀请</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ==================== 分享邀请（短链）弹层 ==================== -->
  <div v-if="share.open" class="mask" @click.self="share.open = false">
    <div class="sh-box">
      <div class="iv-head">
        <b>分享邀请</b>
        <button class="btn ghost sm" @click="share.open = false">关闭</button>
      </div>
      <p class="sub" style="margin: 0 0 12px">
        队友点开链接 → 先看空位 → 自己选一席坐下。每人一席，不会抢位。
      </p>

      <div class="sh-row">
        <div class="sh-k">邀请短链</div>
        <div class="sh-v">
          <template v-if="share.busy">生成中…</template>
          <template v-else-if="share.shortUrl">{{ share.shortUrl }}</template>
          <template v-else>{{ share.target }}</template>
        </div>
        <button
          class="btn sm primary"
          :disabled="share.busy"
          @click="copyText(share.shortUrl || share.target, '邀请链接')"
        >复制</button>
      </div>

      <div class="sh-row">
        <div class="sh-k">房间号</div>
        <div class="sh-v mono">{{ roomCode }}</div>
        <button class="btn sm ghost" @click="copyText(roomCode, '房间号')">复制</button>
      </div>

      <div v-if="share.err" class="sh-err">{{ share.err }}</div>
      <div class="sh-tip">
        二维码：这一版没有引第三方库，先用上面的链接或房间号分享。
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 加入卡片的小提示 */
.join-tip { margin-top: 8px; font-size: 11.5px; color: var(--muted); line-height: 1.6; }

/* ==================== 房间内座位图（可换座） ====================
 * 自己的位置：高亮 + 标「你」；空位：虚线可点；别人的位置：禁用灰掉。
 * 基础 .strip/.sp 样式来自 debate.css，这里只补交互态。 */
.seatmap {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 6px;
  overflow: visible;
}
.seatmap .sp {
  min-width: 0;
  font: inherit;
  color: var(--text);
  cursor: pointer;
  text-align: left;
  border-style: dashed;
}
.seatmap .sp .nm,
.seatmap .sp .rl {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.seatmap .sp.free:hover {
  border-color: var(--accent);
  background: var(--accent-weak);
}
.seatmap .sp.me {
  border-style: solid;
  border-color: var(--accent);
  background: var(--accent-weak);
  box-shadow: 0 0 0 1px var(--accent) inset;
  cursor: default;
}
.seatmap .sp.taken,
.seatmap .sp:disabled {
  cursor: not-allowed;
  opacity: 0.78;
}

/* 分享弹层 */
.sh-box {
  background: var(--panel); border-radius: 16px; padding: 18px;
  width: min(520px, 100%); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.2);
}
.sh-row {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  border: 1px solid var(--line); border-radius: 12px;
  padding: 8px 10px; margin-bottom: 8px;
}
.sh-k { flex: 0 0 64px; font-size: 12px; color: var(--muted); }
.sh-v {
  flex: 1; min-width: 0; font-size: 12.5px; color: var(--text);
  word-break: break-all;
}
.sh-err { font-size: 11.5px; color: var(--warn); margin-top: 4px; }
.sh-tip { font-size: 11.5px; color: var(--muted); margin-top: 10px; }

@media (max-width: 1100px) {
  .seatmap { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 620px) {
  .seatmap { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 860px) {
  .sh-row .btn { min-height: 44px; }
  .seatmap .sp { min-height: 44px; }
}
</style>
