/**
 * ink-probe.mjs -- 水墨两套皮肤验收（ink / inkdark）
 *   node scripts/audit/ink-probe.mjs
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
  log((ok ? 'PASS  ' : 'FAIL  ') + id + ' ' + label + (detail ? ' | ' + String(detail).slice(0, 280) : ''));
};
const save = () => { try { fs.writeFileSync(path.join(OUT, 'probe-ink.json'), JSON.stringify({ checks, R }, null, 2), 'utf8'); } catch (e) {} };
setTimeout(() => { log('[watchdog] timeout'); save(); process.exit(2); }, 200000);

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
  const ev = async (expr, ms = 9000) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms);
    if (!r || r.__timeout) return { __err: 'timeout' };
    if (r.exceptionDetails) return { __err: String(((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text || '')).split('\n')[0] };
    return r.result ? r.result.value : undefined;
  };
  const shot = async (name, ms = 16000) => {
    const s = await send('Page.captureScreenshot', { format: 'png' }, ms);
    if (s && s.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64')); log('   shot: ' + name); }
  };
  await send('Page.enable'); await send('Runtime.enable');
  return { send, ev, shot, errs, close: () => ws.close() };
}

/** 页面内：token 对比度 + 主按钮 + 输入框边框 + 白块 */
const AUDIT = `(() => {
  const parse = (c) => {
    const t = String(c || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(t)) return { r: parseInt(t.slice(1,3),16), g: parseInt(t.slice(3,5),16), b: parseInt(t.slice(5,7),16), a: 1 };
    const m = t.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b); };
  const ratio = (a, b) => { const A = parse(a), B = parse(b); if (!A || !B) return null; const l1 = Math.max(lum(A), lum(B)), l2 = Math.min(lum(A), lum(B)); return Math.round(((l1+0.05)/(l2+0.05))*100)/100; };

  const cs = getComputedStyle(document.documentElement);
  const tok = (n) => cs.getPropertyValue(n).trim();
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const cardEl = document.querySelector('.topic') || document.querySelector('.card');
  const cardBg = cardEl ? getComputedStyle(cardEl).backgroundColor : bodyBg;

  const btn = document.querySelector('.btn.primary');
  const btnBg = btn ? getComputedStyle(btn).backgroundColor : null;
  const btnFg = btn ? getComputedStyle(btn).color : null;
  const input = document.querySelector('.composer textarea, .tf-search .inp, .auth-field input, input.inp');
  const inCs = input ? getComputedStyle(input) : null;
  const inBg = inCs ? inCs.backgroundColor : null;

  const skin = document.documentElement.getAttribute('data-skin') || 'default';
  const lightBlocks = [];
  document.querySelectorAll('#main .card, #main .topic, #main .hcard, #main .composer, #main .chip, .chat .msg .bub').forEach((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    const c = parse(bg);
    if (c && c.a >= 0.6 && c.r > 235 && c.g > 235 && c.b > 235) {
      const fg = getComputedStyle(el).color;
      const rt = ratio(fg, bg);
      if (rt !== null && rt < 3) lightBlocks.push({ cls: String(el.className).slice(0, 24), fg, rt });
    }
  });

  return {
    skin,
    ink: tok('--ink'), sub: tok('--sub'), blue: tok('--blue'), line: tok('--line'),
    inkOnBg: ratio(tok('--ink'), bodyBg), inkOnCard: ratio(tok('--ink'), cardBg),
    subOnBg: ratio(tok('--sub'), bodyBg), subOnCard: ratio(tok('--sub'), cardBg),
    blueOnCard: ratio(tok('--blue'), cardBg),
    btn: btnBg ? { bg: btnBg, fg: btnFg, ratio: ratio(btnFg, btnBg) } : null,
    input: inCs ? { border: inCs.borderTopWidth + ' ' + inCs.borderTopStyle + ' ' + inCs.borderTopColor, borderVsBg: ratio(inCs.borderTopColor, inBg || bodyBg) } : null,
    lightBlocks: lightBlocks.slice(0, 5),
    vw: document.documentElement.clientWidth,
    scrollW: document.documentElement.scrollWidth,
    fonts: { pg: (() => { const h = document.querySelector('h1.pg'); return h ? getComputedStyle(h).fontFamily : null; })(),
             body: getComputedStyle(document.body).fontFamily }
  };
})()`;

const c = await connect();

/* ---------- 账号 + 一场对局 ---------- */
const acc = 'ink_' + Math.floor(Math.random() * 900000 + 10000);
await c.send('Page.navigate', { url: BASE + '/v2/index.html#/login' });
await sleep(1600);
const prep = await c.ev(`(async () => {
  const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: '${acc}', password: 'Test123456', phone: '138' + Math.floor(Math.random() * 90000000 + 10000000) }) });
  const d = await r.json();
  if (!d.token) return { err: JSON.stringify(d).slice(0, 140) };
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + d.token };
  localStorage.setItem('sy_jwt', d.token);
  localStorage.setItem('sy_seats', JSON.stringify(['A1']));
  localStorage.setItem('sy_tier', 'BASIC');
  localStorage.removeItem('sy_match');
  const o = await (await fetch('/api/pay/orders', { method: 'POST', headers: H, body: JSON.stringify({ amountCents: 900 }) })).json();
  if (o && o.orderId) await fetch('/api/pay/callback', { method: 'POST', headers: H, body: JSON.stringify({ orderId: o.orderId, amountCents: 900, sign: o.sign }) });
  const m = await (await fetch('/api/matches', { method: 'POST', headers: H, body: JSON.stringify({ topicId: 't3', seats: ['A1'], mode: 'SPRINT', pace: 'tight', difficulty: 'pro', tier: 'BASIC' }) })).json();
  return { matchId: m.matchId || (m.match && m.match.id) || null };
})()`, 30000);
R.prep = prep;
const mid = prep && prep.matchId;
log('prep:', JSON.stringify(prep));

const skins = ['ink', 'inkdark'];
const sizes = [[1440, 900], [390, 844]];
const results = {};

for (const [w, h] of sizes) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 500 ? 2 : 1, mobile: w < 500 });
  for (const sk of skins) {
    await c.ev(`(() => { localStorage.setItem('sy_skin', '${sk}'); return 1; })()`);

    // solo
    await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + sk + w + '#/solo' });
    await sleep(2200);
    let a = await c.ev(AUDIT);
    for (let i = 0; i < 10 && (!a || a.__err || a.skin !== sk); i++) { await sleep(400); a = await c.ev(AUDIT); }
    results[sk + '@' + w + '-solo'] = a;
    await c.shot('ink-' + sk + '-' + w + '-solo.png');

    // match
    await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + sk + w + 'm#/match?match=' + mid });
    await sleep(2400);
    if ((await c.ev('1+1')) !== 2) await sleep(1200);
    let m2 = await c.ev(AUDIT);
    for (let i = 0; i < 10 && (!m2 || m2.__err || m2.skin !== sk); i++) { await sleep(400); m2 = await c.ev(AUDIT); }
    results[sk + '@' + w + '-match'] = m2;
    await c.shot('ink-' + sk + '-' + w + '-match.png');
  }
}
R.results = results;

/* ---------- 断言 ---------- */
for (const [k, a] of Object.entries(results)) {
  const ok = !!(a && !a.__err && a.skin && a.inkOnBg >= 4.5 && a.subOnBg >= 4.5 && a.blueOnCard >= 3
    && a.btn && a.btn.ratio >= 4.5 && (a.lightBlocks || []).length === 0
    && a.scrollW <= a.vw && a.input && parseFloat(a.input.border.split(' ')[0]) >= 1);
  t('INK-' + k, k + '：对比度/按钮/输入框/无白块/无横向溢出', ok,
    JSON.stringify({ ink: a && a.inkOnBg, sub: a && a.subOnBg, blue: a && a.blueOnCard, btn: a && a.btn && a.btn.ratio, input: a && a.input && a.input.borderVsBg, white: a && (a.lightBlocks || []).length, scrollW: a && a.scrollW, vw: a && a.vw }));
}

/* 宋体标题 + 系统无衬线正文 */
const inkFonts = results['ink@1440-solo'];
t('INK-font', '宣纸皮肤：标题宋体、正文保留系统无衬线', !!(inkFonts && /Songti|SimSun|serif/i.test(inkFonts.fonts.pg || '') && !/Songti/i.test(inkFonts.fonts.body || '')), JSON.stringify(inkFonts && inkFonts.fonts));

/* 设置页：9 张卡 */
await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await c.ev(`(() => { localStorage.setItem('sy_skin', 'ink'); return 1; })()`);
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/settings' });
await sleep(2000);
const st = await c.ev(`(() => ({ cards: document.querySelectorAll('.skins .skin').length,
  names: [...document.querySelectorAll('.skins .skin .nm')].map((x) => x.textContent.trim().slice(0, 8)),
  hint: (document.querySelector('.card .sub[style]') || {}).textContent || '',
  scrollW: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }))()`);
R.settings = st;
t('INK-settings', '设置页 9 张皮肤卡（含两张水墨）', !!(st && st.cards === 9 && st.names.some((n) => /水墨/.test(n))), JSON.stringify({ cards: st && st.cards, names: st && st.names }));
t('INK-settings-nowrap', '设置页无横向溢出', !!(st && st.scrollW <= st.vw), JSON.stringify({ scrollW: st && st.scrollW, vw: st && st.vw }));
await c.shot('ink-settings-1440.png');
await c.ev(`(() => { localStorage.removeItem('sy_skin'); return 1; })()`);

R.consoleErrs = c.errs.slice(0, 8);
save();
const failed = checks.filter((x) => !x.ok);
log('');
log('==== ' + (checks.length - failed.length) + '/' + checks.length + ' PASS ====');
if (failed.length) log('FAILED: ' + failed.map((f) => f.id).join(', '));
log('console errors: ' + (R.consoleErrs.length ? JSON.stringify(R.consoleErrs) : 'none'));
c.close();
process.exit(failed.length ? 1 : 0);
