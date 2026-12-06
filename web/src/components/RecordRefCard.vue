<script setup>
/**
 * 社区帖正文里「转发的一场辩论」卡片（2026-12-06）。
 *
 * 以前转发出去只是一条链接，看着像广告；现在渲染成一张卡：辩题 / 席位 / 得分 / 发言数，
 * 点开进记录页。数据走 /api/records/{id}/card（只给摘要，不含逐句原文）。
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { baseApi } from '../api.js';

const props = defineProps({ matchId: { type: String, required: true } });
const router = useRouter();
const info = ref(null);
const failed = ref(false);

const total = computed(() => (info.value && info.value.total != null ? info.value.total : null));
const statusText = computed(() => (info.value && info.value.status === 'FINISHED' ? '已结束' : '未完成'));

onMounted(async () => {
  try {
    const r = await baseApi.recordCard(props.matchId);
    if (r && r.ok) info.value = r;
    else failed.value = true;
  } catch (e) {
    failed.value = true;
  }
});

function open() {
  router.push({ name: 'record-detail', params: { matchId: props.matchId } });
}
</script>

<template>
  <div class="rec-card" role="link" tabindex="0" @click="open" @keydown.enter="open">
    <div class="rec-ico" aria-hidden="true">辩</div>
    <div class="rec-main">
      <div class="rec-title">{{ info ? (info.topic || '这场辩论') : (failed ? '记录暂时读不到' : '正在读取这场记录…') }}</div>
      <div class="rec-meta">
        <span v-if="info">席位 {{ info.seats || '—' }}</span>
        <span v-if="info">· 发言 {{ info.turns }} 句</span>
        <span v-if="info">· {{ statusText }}</span>
      </div>
    </div>
    <div class="rec-score">
      <b>{{ total == null ? '—' : total }}</b>
      <small>分</small>
    </div>
    <div class="rec-go" aria-hidden="true">›</div>
  </div>
</template>

<style scoped>
.rec-card {
  display: flex; align-items: center; gap: 12px;
  margin: 10px 0; padding: 12px 14px;
  border: 1px solid var(--line); border-radius: 12px;
  background: var(--panel-2); cursor: pointer;
}
.rec-card:active { background: var(--panel-on); }
.rec-ico {
  width: 34px; height: 34px; flex: 0 0 34px; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  background: var(--accent); color: #fff; font-weight: 700; font-size: 15px;
}
.rec-main { flex: 1; min-width: 0; }
.rec-title {
  font-size: 14px; font-weight: 600; color: var(--text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rec-meta { font-size: 11.5px; color: var(--muted); margin-top: 3px; }
.rec-score { display: flex; align-items: baseline; gap: 2px; color: var(--accent); }
.rec-score b { font-size: 20px; }
.rec-score small { font-size: 11px; }
.rec-go { color: var(--muted-3); font-size: 16px; }
</style>
