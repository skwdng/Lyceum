<script setup>
/**
 * 「我的」：昵称 / 改密 / 退出（等价旧版 auth.js 的 viewMePanel）。
 *
 * 三处与旧版一致的关键行为：
 * 1. 改昵称后立刻生效（后端返回新 user，直接覆盖 store）；
 * 2. 改密成功后**本地令牌作废**、回登录页——因为服务端已把旧令牌判为 TOKEN_STALE；
 * 3. 退出登录会清所有 store（含未读角标），再回社区。
 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useUnreadStore } from '../stores/unread.js';
import { useWalletStore } from '../stores/wallet.js';
import { toast } from '../utils/toast.js';
import { ApiError } from '../api.js';

const router = useRouter();
const auth = useAuthStore();
const unread = useUnreadStore();
const wallet = useWalletStore();

/**
 * 移动端「我的」里的快捷入口（2026-12-04 新增）。
 * 手机上没有左侧栏，能力分析 / 辩论记录 / 设置 原先根本进不去（底部 tab 只有 5 个高频页），
 * 这里补一份入口；桌面端 CSS 里隐藏，避免与侧栏重复。
 */
const ME_LINKS = [
  { k: 'diag', n: '能力分析', d: '六维滑窗 · 错题本', i: '◔' },
  { k: 'records', n: '辩论记录', d: '打完的每一场', i: '▤' },
  { k: 'settings', n: '设置', d: '节奏 / 皮肤 / 账号', i: '⚙' }
];

const balanceText = computed(() => (wallet.balanceCents === null ? '—' : (wallet.balanceCents / 100).toFixed(2)));

function go(name) {
  router.push({ name });
}

const name = ref('');
const oldPwd = ref('');
const newPwd = ref('');
const newPwd2 = ref('');
const busy = ref(false);

/** 正在恢复登录态（只在这段时间显示占位，避免闪一下空面板） */
const restoring = ref(false);

onMounted(async () => {
  if (!auth.user) {
    restoring.value = true;
    await auth.restore();
    restoring.value = false;
  }
  // 未登录就回登录页 —— 旧版点「我的」看到的就是登录表单，不能停在这里干等
  if (!auth.user) {
    router.replace({ name: 'login', query: { next: '/me' } });
    return;
  }
  name.value = auth.user.name || '';
  wallet.refresh();          // 余额卡片（手机端「我的」首屏就要看到）
});

function errText(e) {
  const code = e instanceof ApiError ? e.code : '';
  const map = {
    BAD_CREDENTIALS: '当前密码不对',
    PASSWORD_TOO_WEAK: '新密码太弱：至少 8 位且含数字和字母',
    TOKEN_STALE: '登录已失效，请重新登录',
    NETWORK: '后端未连接'
  };
  return map[code] || (e && e.message) || '操作失败';
}

async function saveName() {
  if (!name.value.trim()) return toast('昵称不能为空');
  busy.value = true;
  try {
    await auth.rename(name.value.trim());
    toast('昵称已更新');
  } catch (e) {
    toast(errText(e));
  } finally {
    busy.value = false;
  }
}

async function changePassword() {
  if (!oldPwd.value) return toast('请输入当前密码');
  if (newPwd.value.length < 8 || newPwd.value.length > 64) return toast('新密码需 8–64 位');
  if (!/[0-9]/.test(newPwd.value) || !/[A-Za-z]/.test(newPwd.value)) return toast('新密码必须同时包含数字和字母');
  if (newPwd.value !== newPwd2.value) return toast('两次输入的新密码不一致');
  if (newPwd.value === oldPwd.value) return toast('新密码不能与旧密码相同');

  busy.value = true;
  try {
    await auth.changePassword(oldPwd.value, newPwd.value);
    unread.reset();
    toast('密码已更新，请重新登录');
    router.replace({ name: 'login' });
  } catch (e) {
    toast(errText(e));
  } finally {
    busy.value = false;
  }
}

async function logout() {
  // 危险动作（会清掉本地令牌，重登才能回来）：先确认
  if (!window.confirm('退出登录？\n\n退出后需要重新登录才能继续训练，本地不会丢数据。')) return;
  busy.value = true;
  try {
    await auth.logout();
    unread.reset();
    toast('已退出登录');
    router.replace({ name: 'community' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="!auth.user" class="card auth-card">
    <p class="sub">{{ restoring ? '正在恢复登录状态…' : '正在前往登录页…' }}</p>
  </div>

  <div v-else class="card auth-card">
    <div class="auth-tabs"><a class="on">我的</a></div>
    <p class="sub">账号：<b class="auth-account">{{ auth.user.account }}</b></p>

    <!-- 手机端专属：余额 + 三个原本只在侧栏能进的页面（桌面端 CSS 隐藏） -->
    <div class="me-entries">
      <div class="me-balance" role="button" tabindex="0" @click="go('wallet')" @keydown.enter="go('wallet')">
        <div>
          <div class="me-bal-label">钱包余额</div>
          <div class="me-bal-value">¥{{ balanceText }}</div>
        </div>
        <span class="me-bal-go">充值 / 明细 ›</span>
      </div>
      <div class="me-links">
        <a v-for="it in ME_LINKS" :key="it.k" class="me-link" role="button" tabindex="0"
           @click="go(it.k)" @keydown.enter="go(it.k)">
          <span class="me-ic" aria-hidden="true">{{ it.i }}</span>
          <span class="me-tx"><b>{{ it.n }}</b><small>{{ it.d }}</small></span>
          <span class="me-ar" aria-hidden="true">›</span>
        </a>
      </div>
    </div>

    <div class="auth-field">
      <label for="authName">昵称</label>
      <input id="authName" v-model="name" maxlength="64" placeholder="显示在社区帖子与评论上">
    </div>
    <p class="sub">昵称会显示在社区的所有帖子和评论上，保存后立刻生效。</p>
    <div class="auth-actions">
      <button class="btn primary" :disabled="busy" @click="saveName">保存昵称</button>
      <button class="btn ghost" :disabled="busy" @click="logout">退出登录</button>
    </div>

    <div class="pwd-block">
      <div class="pwd-title">修改密码</div>
      <p class="sub">改完密码后，其它设备上的登录会全部失效，需要用新密码重新登录。</p>

      <div class="auth-field">
        <label for="authOldPwd">当前密码</label>
        <input id="authOldPwd" v-model="oldPwd" type="password" autocomplete="current-password"
               placeholder="输入现在的密码" maxlength="64">
      </div>
      <div class="auth-field">
        <label for="authNewPwd">新密码</label>
        <input id="authNewPwd" v-model="newPwd" type="password" autocomplete="new-password"
               placeholder="至少 8 位，含数字和字母" maxlength="64">
      </div>
      <div class="auth-field">
        <label for="authNewPwd2">确认新密码</label>
        <input id="authNewPwd2" v-model="newPwd2" type="password" autocomplete="new-password"
               placeholder="再输入一次" maxlength="64" @keydown.enter="changePassword">
      </div>
      <div class="auth-actions">
        <button class="btn primary" :disabled="busy" @click="changePassword">修改密码</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 手机端「我的」入口：桌面端不渲染（侧栏已经有同样三项，避免重复） */
.me-entries { display: none; }
@media (max-width: 860px) {
  .me-entries { display: block; margin: 4px 0 18px; }
  .me-balance {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 14px 16px; border: 1px solid var(--line); border-radius: 12px;
    background: var(--panel-2); cursor: pointer;
  }
  .me-balance:active { background: var(--panel-hover); }
  .me-bal-label { font-size: 11.5px; color: var(--muted); }
  .me-bal-value { font-size: 20px; font-weight: 700; color: var(--text); line-height: 1.3; }
  .me-bal-go { font-size: 12px; color: var(--accent); white-space: nowrap; }
  .me-links { margin-top: 10px; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .me-link {
    display: flex; align-items: center; gap: 12px; padding: 13px 16px;
    border-bottom: 1px solid var(--line-soft, var(--line)); text-decoration: none; color: inherit;
  }
  .me-link:last-child { border-bottom: none; }
  .me-link:active { background: var(--panel-on); }
  .me-ic { width: 22px; text-align: center; color: var(--accent); font-size: 15px; }
  .me-tx { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .me-tx b { font-size: 14px; font-weight: 600; color: var(--text); }
  .me-tx small { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .me-ar { color: var(--muted-3); font-size: 16px; }
}
</style>

<style scoped>
/* 改密区与昵称区之间的分隔线：旧版是内联样式，这里收成 scoped 类 */
.pwd-block {
  border-top: 1px solid var(--line-soft);
  margin: 22px -24px 0;
  padding: 18px 24px 0;
}
.pwd-title { font-size: 14px; font-weight: 600; margin-bottom: 4px; }
</style>
