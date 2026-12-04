/**
 * a11y-probe.mjs -- 可访问性与细节验收
 *   node scripts/audit/a11y-probe.mjs
 * 检查：skip link / focus-visible / toast role / 图标按钮 aria-label / 四皮肤 --sub 对比度 / reduced-motion
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:18091';
const CDP = 9341;
const OUT = 'D:/siyige/target/audit-shots';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const checks = [];
const R = {};
const t = (id, label, ok, detail) => {
  checks.push({ id, label, ok: !!ok, detail });
  log((ok ? 'PASS  ' : 'FAIL  ') + id + ' ' + label + (detail ? ' | ' + String(detail).slice(0, 240) : ''));
};
const save = () => { try { fs.writeFileSync(path.join(OUT, 'probe-a11y.json'), JSON.stringify({ checks, R }, null, 2), 'utf8'); } catch (e) {} };
setTimeout(() => { log('[watchdog] timeout'); save(); process.exit(2); }, 210000);

async function connect() {
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const pages = list.filter((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (pages.length) { target = pages[0]; break; }
    } catch (e) {}
    await sleep(200);
  }
  if (!target) throw new Error('no CDP page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; setTimeout(() => rej(new Error('ws timeout')), 5000); });
  let id = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errs.push(String(((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text || '')).split('\n')[0]);
  };
  const send = (method, params = {}, ms = 9000) => {
    const mid = ++id;
    ws.send(JSON.stringify({ id: mid, method, params }));
    return Promise.race([new Promise((r) => pend.set(mid, r)), sleep(ms).then(() => ({ __timeout: method }))]);
  };
  const ev = async (expr, ms = 8000) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms);
    if (!r || r.__timeout) return { __err: 'timeout' };
    if (r.exceptionDetails) return { __err: String(((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text || '')).split('\n')[0] };
    return r.result ? r.result.value : undefined;
  };
  const shot = async (name, ms = 14000) => {
    const s = await send('Page.captureScreenshot', { format: 'png' }, ms);
    if (s && s.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64')); log('   shot: ' + name); }
  };
  await send('Page.enable'); await send('Runtime.enable');
  return { send, ev, shot, errs, close: () => ws.close() };
}

/* 页面内工具：图标按钮审计 / 对比度 / 焦点样式 */
const AUDIT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const nameOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || el.textContent || '').trim();
  const bad = [];
  document.querySelectorAll('button, a[href], [role="button"]').forEach((el) => {
    if (!vis(el)) return;
    const name = nameOf(el);
    if (!name) bad.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 40), html: el.outerHTML.slice(0, 90) });
  });
  const skip = document.querySelector('.skip-link');
  const main = document.querySelector('#main');
  const toastBox = document.querySelector('#toast');
  return {
    badCount: bad.length, bad: bad.slice(0, 8),
    skip: skip ? { text: skip.textContent.trim(), href: skip.getAttribute('href'), top: Math.round(skip.getBoundingClientRect().top) } : null,
    main: !!main,
    toast: toastBox ? { role: toastBox.getAttribute('role'), live: toastBox.getAttribute('aria-live') } : null,
    totalInteractive: [...document.querySelectorAll('button, a[href], [role="button"]')].filter(vis).length
  };
})()`;

const CONTRAST = `(() => {
  const cs = getComputedStyle(document.documentElement);
  const cardEl = document.querySelector('.card');
  return {
    skin: document.documentElement.getAttribute('data-skin') || 'default',
    sub: cs.getPropertyValue('--sub').trim(),
    bg: getComputedStyle(document.body).backgroundColor,
    card: cardEl ? getComputedStyle(cardEl).backgroundColor : getComputedStyle(document.body).backgroundColor
  };
})()`;

/** 在 Node 侧算对比度：'#rrggbb' 与 'rgb()/rgba()' 都支持 */
function parseColor(c) {
  const t = String(c || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(t)) {
    return { r: parseInt(t.slice(1, 3), 16), g: parseInt(t.slice(3, 5), 16), b: parseInt(t.slice(5, 7), 16) };
  }
  const m = t.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(',').map(Number);
  return { r: p[0], g: p[1], b: p[2] };
}
function ratioOf(a, b) {
  const A = parseColor(a);
  const B = parseColor(b);
  if (!A || !B) return null;
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const l1 = Math.max(lum(A), lum(B));
  const l2 = Math.min(lum(A), lum(B));
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

const c = await connect();
await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });

/* ---------- 账号 ---------- */
const acc = 'a11y_' + Math.floor(Math.random() * 900000 + 10000);
await c.send('Page.navigate', { url: BASE + '/v2/index.html#/login' });
await sleep(1500);
const prep = await c.ev(`(async () => {
  const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: '${acc}', password: 'Test123456' }) });
  const d = await r.json();
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + d.token };
  localStorage.setItem('sy_jwt', d.token);
  localStorage.setItem('sy_seats', JSON.stringify(['A1']));
  localStorage.setItem('sy_tier', 'BASIC');
  const o = await (await fetch('/api/pay/orders', { method: 'POST', headers: H, body: JSON.stringify({ amountCents: 900 }) })).json();
  if (o && o.orderId) await fetch('/api/pay/callback', { method: 'POST', headers: H, body: JSON.stringify({ orderId: o.orderId, amountCents: 900, sign: o.sign }) });
  const m = await (await fetch('/api/matches', { method: 'POST', headers: H, body: JSON.stringify({ topicId: 't3', seats: ['A1'], mode: 'SPRINT', pace: 'tight', difficulty: 'pro', tier: 'BASIC' }) })).json();
  return { matchId: m.matchId || (m.match && m.match.id) || null };
})()`, 30000);
const mid = prep && prep.matchId;
log('match:', mid);

const pages = [
  ['solo', '#/solo'],
  ['match', '#/match?match=' + mid],
  ['settings', '#/settings']
];

for (const [name, hash] of pages) {
  await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + hash });
  await sleep(2000);
  if ((await c.ev('1+1')) !== 2) await sleep(1400);
  let a = await c.ev(AUDIT);
  for (let i = 0; i < 12 && (!a || a.__err); i++) { await sleep(400); a = await c.ev(AUDIT); }
  R[name] = a;
  await c.shot('a11y-' + name + '.png');
  t('A11Y-' + name + '-icon', name + '：无「无名称」的可点元素', !!(a && a.badCount === 0), JSON.stringify({ badCount: a && a.badCount, bad: a && a.bad }));
  t('A11Y-' + name + '-main', name + '：主内容有 id="main"', !!(a && a.main));
}

/* ---------- skip link：第一下 Tab ---------- */
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/solo' });
await sleep(2000);
await c.ev('document.activeElement && document.activeElement.blur(); 1');
const key = async (type) => c.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
await key('keyDown'); await key('keyUp');
await sleep(400);
const tab1 = await c.ev(`(() => {
  const el = document.activeElement;
  const skip = document.querySelector('.skip-link');
  const cs = el ? getComputedStyle(el) : null;
  return {
    tag: el ? el.tagName : '', cls: el ? String(el.className || '').slice(0, 30) : '',
    text: el ? (el.textContent || '').trim().slice(0, 20) : '',
    isSkip: !!(el && skip && (el === skip || skip.contains(el))),
    skipTop: skip ? Math.round(skip.getBoundingClientRect().top) : null,
    outline: cs ? { w: cs.outlineWidth, style: cs.outlineStyle, color: cs.outlineColor, offset: cs.outlineOffset } : null
  };
})()`);
R.tab1 = tab1;
t('A11Y-skip', 'Tab 第一下聚焦「跳到主要内容」且链接可见', !!(tab1 && tab1.isSkip && tab1.skipTop >= 0 && tab1.skipTop < 60), JSON.stringify(tab1));
t('A11Y-focus', '聚焦时有 2px 描边 + 2px 外距', !!(tab1 && tab1.outline && parseFloat(tab1.outline.w) >= 2 && tab1.outline.style !== 'none' && parseFloat(tab1.outline.offset) >= 2), JSON.stringify(tab1 && tab1.outline));
await c.shot('a11y-skip-focus.png');

/* ---------- toast role：触发一次成功 + 一次失败 ---------- */
await c.ev(`(async () => {
  const mod = await import('/v2/assets/').catch(() => null);
  return 1;
})()`);
const toastRoles = await c.ev(`(async () => {
  // 直接调页面的 toast：从 Vue 应用里拿不到模块，用 DOM 已有 toast 也行——这里造两个
  window.dispatchEvent(new CustomEvent('sy:test-toast'));
  return 1;
})()`);
// 真实触发：在设置页点一次皮肤（成功 toast），再点一个失败路径
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/settings' });
await sleep(1800);
const toastCheck = await c.ev(`(async () => {
  const box = document.querySelector('#toast');
  const before = { role: box && box.getAttribute('role'), live: box && box.getAttribute('aria-live') };
  // 点第一个皮肤卡 → 成功 toast
  const skin = document.querySelector('.skins .skin');
  if (skin) skin.click();
  await new Promise((r) => setTimeout(r, 300));
  const items = [...document.querySelectorAll('#toast .tst')].map((x) => ({ text: x.textContent.trim().slice(0, 20), role: x.getAttribute('role'), live: x.getAttribute('aria-live') }));
  return { before, items };
})()`, 12000);
R.toast = toastCheck;
t('A11Y-toast-box', 'toast 容器 role=status + aria-live=polite', !!(toastCheck && toastCheck.before && toastCheck.before.role === 'status' && toastCheck.before.live === 'polite'), JSON.stringify(toastCheck && toastCheck.before));
t('A11Y-toast-item', 'toast 单条带 role/live', !!(toastCheck && (toastCheck.items || []).length > 0 && (toastCheck.items || []).every((x) => !!x.role)), JSON.stringify(toastCheck && toastCheck.items));

/* ---------- 四套皮肤 --sub 对比度 ---------- */
const skins = ['default', 'chamber', 'paper', 'radio'];
const contrast = [];
for (const sk of skins) {
  await c.ev(`(() => { ${sk === 'default' ? "localStorage.removeItem('sy_skin');" : `localStorage.setItem('sy_skin', '${sk}');`} return 1; })()`);
  await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + sk + '#/settings' });
  await sleep(1600);
  const raw = await c.ev(CONTRAST);
  contrast.push(raw && raw.sub ? { ...raw, onBg: ratioOf(raw.sub, raw.bg), onCard: ratioOf(raw.sub, raw.card) } : raw);
}
R.contrast = contrast;
const okAll = contrast.every((x) => x && x.onBg >= 4.5 && x.onCard >= 4.5);
t('A11Y-contrast', '四套皮肤 --sub 对底/卡片都 ≥4.5:1', okAll, JSON.stringify(contrast));
await c.ev(`(() => { localStorage.removeItem('sy_skin'); return 1; })()`);
await c.shot('a11y-contrast-radio.png');

/* ---------- reduced motion ---------- */
await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/match?match=' + mid });
await sleep(2200);
const rm = await c.ev(`(() => {
  const el = document.querySelector('.pending');
  const anim = el ? getComputedStyle(el).animationName : 'none';
  const dots = document.querySelector('.assist-sk i');
  return { reduce: window.matchMedia('(prefers-reduced-motion: reduce)').matches, pendingAnim: anim, skAnim: dots ? getComputedStyle(dots).animationName : 'none' };
})()`);
R.reducedMotion = rm;
t('A11Y-motion', 'reduced-motion 下动画被关掉', !!(rm && rm.reduce && rm.pendingAnim === 'none'), JSON.stringify(rm));
await c.send('Emulation.setEmulatedMedia', { features: [] });

R.consoleErrs = c.errs.slice(0, 8);
save();
const failed = checks.filter((x) => !x.ok);
log('');
log('==== ' + (checks.length - failed.length) + '/' + checks.length + ' PASS ====');
if (failed.length) log('FAILED: ' + failed.map((f) => f.id).join(', '));
log('console errors: ' + (R.consoleErrs.length ? JSON.stringify(R.consoleErrs) : 'none'));
c.close();
process.exit(failed.length ? 1 : 0);
