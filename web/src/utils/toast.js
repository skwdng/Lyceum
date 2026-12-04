import { reactive } from 'vue';

/**
 * 轻量 toast：等价旧版 `core.js` 的 `toast(msg)`（顶部居中、2.2 秒消失）。
 * 不引 UI 库，10 行够用。
 *
 * 第三个参数是 kind：'info'（默认，aria-live=polite）/ 'error'（role=alert，立即播报）。
 * 老调用点不用改——ToastHost 还会按文案兜底判断（带「失败/错误/超时」的当错误）。
 */
const state = reactive({ items: [] });

let seq = 0;

export const toastState = state;

export function toast(msg, ms = 2200, kind = '') {
  const id = ++seq;
  state.items.push({ id, msg: String(msg == null ? '' : msg), kind: kind || '' });
  setTimeout(() => {
    const i = state.items.findIndex((x) => x.id === id);
    if (i >= 0) state.items.splice(i, 1);
  }, ms);
}

/** 语义化错误提示：读屏会立即播报 */
export function toastError(msg, ms = 2600) {
  return toast(msg, ms, 'error');
}
