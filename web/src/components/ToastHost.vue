<script setup>
/**
 * 顶部 toast 容器：结构与旧版 #toast/.tst 一致，样式在 style.css 里已复用。
 *
 * 读屏可感知：
 * · 容器 role="status" + aria-live="polite"（普通提示按顺序播报，不打断当前朗读）；
 * · 错误类提示单条升级成 role="alert"（立即播报）。
 */
import { toastState } from '../utils/toast.js';

/** 是不是「错误」语气：显式 kind，或文案里带失败/错误/错误码这类特征 */
function isError(t) {
  if (t && t.kind === 'error') return true;
  if (t && t.kind === 'info') return false;
  const msg = String((t && t.msg) || '');
  // 1) 中文错误词；2) 后端错误码（ROOM_NOT_FOUND / SEAT_TAKEN 这种）
  return /失败|出错|错误|异常|不可用|超时|无法|不能|看不到|没找到|不存在|拒绝/.test(msg)
    || /\b[A-Z][A-Z0-9]{2,}(_[A-Z0-9]+)+\b/.test(msg);
}
</script>

<template>
  <div id="toast" role="status" aria-live="polite" aria-atomic="false">
    <div
      v-for="t in toastState.items"
      :key="t.id"
      class="tst"
      :class="{ err: isError(t) }"
      :role="isError(t) ? 'alert' : 'status'"
      :aria-live="isError(t) ? 'assertive' : 'polite'"
    >{{ t.msg }}</div>
  </div>
</template>
