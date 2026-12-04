/**
 * topics-skins-probe.mjs -- 题库铺满 + 筛选 + 7 套皮肤验收
 *   node scripts/audit/topics-skins-probe.mjs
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
  log((ok ? 'PASS  ' : 'FAIL  ') + id + ' ' + label + (detail ? ' | ' + String(detail).slice(0, 260) : ''));
};
const save = () => { try { fs.writeFileSync(path.join(OUT, 'probe-topics-skins.json'), JSON.stringify({ checks, R }, null, 2), 'utf8'); } catch (e) {} };
setTimeout(() => { log('[watchdog] timeout'); save(); process.exit(2); }, 240000);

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

/* 页面内：题库布局指标 */
const LAYOUT = `(() => {
  const de = document.documentElement;
  const cards = [...document.querySelectorAll('.topic-grid .tcard')];
  const vh = window.innerHeight;
  const tops = [...new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top)))].sort((a, b) => a - b);
  const rowsInView = tops.filter((y) => y < vh - 20).length;
  const cols = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size;
  const over = [];
  document.querySelectorAll('#main *').forEach((el) => {
    if (el.closest && el.closest('.hot-strip')) return;
    const r = el.getBoundingClientRect();
    if (r.width > 0.5 && (r.right > de.clientWidth + 1 || r.left < -1)) over.push(String(el.className || el.tagName).slice(0, 30));
  });
  return {
    vw: de.clientWidth, vh, scrollW: de.scrollWidth, scrollH: de.scrollHeight,
    cards: cards.length, cols, rowsInView, rowsTotal: tops.length,
    overCount: over.length, over: [...new Set(over)].slice(0, 5),
    countText: (document.querySelector('.topics-count') || {}).textContent || '',
    empty: !!document.querySelector('.empty-topics'),
    chips: [...document.querySelectorAll('.chip')].map((b) => ({ t: b.textContent.trim().slice(0, 8), on: b.className.indexOf('on') >= 0 })),
    titles: cards.map((c) => (c.querySelector('.tcard-title') || {}).textContent || '').slice(0, 6)
  };
})()`;

const c = await connect();
await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

/* ---------- 账号 ---------- */
const acc = 'tk_' + Math.floor(Math.random() * 900000 + 10000);
await c.send('Page.navigate', { url: BASE + '/v2/index.html#/login' });
await sleep(1600);
await c.ev(`(async () => {
  const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: '${acc}', password: 'Test123456', phone: '138' + Math.floor(Math.random() * 90000000 + 10000000) }) });
  const d = await r.json();
  localStorage.setItem('sy_jwt', d.token);
  localStorage.setItem('sy_seats', JSON.stringify(['A1']));
  return !!d.token;
})()`, 20000);

/* ---------- 1440×900：题库首屏 ---------- */
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/solo' });
await sleep(2400);
if ((await c.ev('1+1')) !== 2) await sleep(1400);
let lay = await c.ev(LAYOUT);
for (let i = 0; i < 12 && (!lay || lay.__err || lay.cards === 0); i++) { await sleep(400); lay = await c.ev(LAYOUT); }
R.desktop = lay;
t('TK-1', '1440 首屏题库 ≥2 行', !!(lay && lay.rowsInView >= 2), JSON.stringify({ rowsInView: lay && lay.rowsInView, rowsTotal: lay && lay.rowsTotal, cards: lay && lay.cards }));
t('TK-2', '宽屏多列（≥4 列）', !!(lay && lay.cols >= 4), 'cols=' + (lay && lay.cols));
t('TK-3', '1440 无横向溢出', !!(lay && lay.scrollW <= lay.vw && lay.overCount === 0), JSON.stringify({ scrollW: lay && lay.scrollW, over: lay && lay.over }));
await c.shot('topics-1440.png');

/* 分类筛选 */
const catClick = await c.ev(`(() => { const b = [...document.querySelectorAll('.chip')].find((x) => x.textContent.trim().startsWith('科技')); if (!b) return 'no-chip'; b.click(); return 'clicked'; })()`);
await sleep(500);
const layCat = await c.ev(LAYOUT);
R.catFilter = { clicked: catClick, cards: layCat && layCat.cards, countText: layCat && layCat.countText };
t('TK-4', '分类筛选「科技」生效（只剩科技题）', !!(catClick === 'clicked' && layCat && layCat.cards > 0 && layCat.cards < (lay && lay.cards)), JSON.stringify({ before: lay && lay.cards, after: layCat && layCat.cards, count: layCat && layCat.countText }));

/* 难度筛选叠加 */
await c.ev(`(() => { const b = [...document.querySelectorAll('.chip')].find((x) => x.textContent.trim() === '竞赛'); if (b) b.click(); return 1; })()`);
await sleep(500);
const layDiff = await c.ev(LAYOUT);
R.diffFilter = { cards: layDiff && layDiff.cards, countText: layDiff && layDiff.countText };
t('TK-5', '难度筛选叠加后仍可用（数量下降或清空给空态）', !!(layDiff && (layDiff.cards <= (layCat && layCat.cards))), JSON.stringify(R.diffFilter));

/* 搜索 */
await c.ev(`(() => { const b = [...document.querySelectorAll('.chip')].find((x) => x.textContent.trim() === '清空筛选'); if (b) b.click(); return 1; })()`);
await sleep(400);
await c.ev(`(() => { const i = document.querySelector('.tf-search .inp'); if (!i) return 0; i.value = '考试'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await sleep(600);
const layKw = await c.ev(LAYOUT);
R.kw = { cards: layKw && layKw.cards, countText: layKw && layKw.countText, titles: layKw && layKw.titles };
t('TK-6', '搜索「考试」生效（只显示标题含关键词的题）', !!(layKw && layKw.cards > 0 && (layKw.titles || []).every((x) => /考试/.test(x))), JSON.stringify(R.kw));

/* 无结果空态 */
await c.ev(`(() => { const i = document.querySelector('.tf-search .inp'); if (!i) return 0; i.value = 'zzzzzz'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await sleep(600);
const layEmpty = await c.ev(`(() => ({ empty: !!document.querySelector('.empty-topics'), text: (document.querySelector('.empty-topics') || {}).innerText || '' }))()`);
R.empty = layEmpty;
t('TK-7', '无结果给空态文案', !!(layEmpty && layEmpty.empty && /没有匹配的题/.test(layEmpty.text)), JSON.stringify(layEmpty));
await c.shot('topics-empty.png');
await c.ev(`(() => { const i = document.querySelector('.tf-search .inp'); if (i) { i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); } return 1; })()`);

/* ---------- 390×844 ---------- */
await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
await sleep(900);
const mob = await c.ev(LAYOUT);
R.mobile = mob;
t('TK-8', '390 首屏题库 ≥2 行且无横向溢出', !!(mob && mob.rowsInView >= 2 && mob.scrollW <= mob.vw && mob.overCount === 0), JSON.stringify({ rowsInView: mob && mob.rowsInView, cols: mob && mob.cols, scrollW: mob && mob.scrollW, over: mob && mob.over }));
await c.shot('topics-390.png');
await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

/* ---------- 7 套皮肤 ---------- */
const SKINS = ['default', 'chamber', 'paper', 'radio', 'mono', 'cyber', 'academy'];

/** 页面内：算对比度 + 找「白块漏洞」 */
const SKIN_AUDIT = `(() => {
  const parse = (c) => {
    const t = String(c || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(t)) return { r: parseInt(t.slice(1,3),16), g: parseInt(t.slice(3,5),16), b: parseInt(t.slice(5,7),16), a: 1 };
    const m = t.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126*f(c.r) + 0.7152*c.g/255*0 + 0.7152*f(c.g) + 0.0722*f(c.b); };
  const ratio = (a, b) => { const A = parse(a), B = parse(b); if (!A || !B) return null; const l1 = Math.max(lum(A), lum(B)), l2 = Math.min(lum(A), lum(B)); return Math.round(((l1+0.05)/(l2+0.05))*100)/100; };

  const cs = getComputedStyle(document.documentElement);
  const tok = (n) => cs.getPropertyValue(n).trim();
  const cardEl = document.querySelector('.topic') || document.querySelector('.card');
  const cardBg = cardEl ? getComputedStyle(cardEl).backgroundColor : getComputedStyle(document.body).backgroundColor;
  const bodyBg = getComputedStyle(document.body).backgroundColor;

  // 白块漏洞：深色皮肤下出现 rgb(255,255,255) 的大块表面，且其文字是浅色
  const skin = document.documentElement.getAttribute('data-skin') || 'default';
  const lightSurfaces = [];
  document.querySelectorAll('#main .card, #main .topic, #main .hcard, #main .composer, #main .chip, #sb .sp').forEach((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    const c = parse(bg);
    if (c && c.a >= 0.6 && c.r > 230 && c.g > 230 && c.b > 230) {
      const fg = getComputedStyle(el).color;
      const rt = ratio(fg, bg);
      if (rt !== null && rt < 3) lightSurfaces.push({ cls: String(el.className).slice(0, 24), bg, fg, ratio: rt });
    }
  });
  return {
    skin,
    ink: tok('--ink'), sub: tok('--sub'), blue: tok('--blue'), line: tok('--line'), card: tok('--card'), bg: tok('--bg'),
    inkOnBg: ratio(tok('--ink'), bodyBg), inkOnCard: ratio(tok('--ink'), cardBg),
    subOnBg: ratio(tok('--sub'), bodyBg), subOnCard: ratio(tok('--sub'), cardBg),
    blueOnCard: ratio(tok('--blue'), cardBg),
    lineOnBg: ratio(tok('--line'), bodyBg),
    lineOnCard: ratio(tok('--line'), cardBg),
    lightBlocks: lightSurfaces.slice(0, 5)
  };
})()`;

const skinRes = [];
for (const sk of SKINS) {
  await c.ev(`(() => { ${sk === 'default' ? "localStorage.removeItem('sy_skin');" : `localStorage.setItem('sy_skin', '${sk}');`} return 1; })()`);
  await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + sk + '#/solo' });
  await sleep(2200);
  let a = await c.ev(SKIN_AUDIT);
  for (let i = 0; i < 8 && (!a || a.__err); i++) { await sleep(400); a = await c.ev(SKIN_AUDIT); }
  skinRes.push(a);
  await c.shot('skin-' + sk + '.png');
}
R.skins = skinRes;
const bad = skinRes.filter((x) => !x || x.__err
  || !(x.inkOnBg >= 4.5 && x.inkOnCard >= 4.5 && x.subOnBg >= 4.5 && x.subOnCard >= 4.5 && x.blueOnCard >= 3)
  || (x.lightBlocks || []).length > 0
  || (x.lineOnCard != null && x.lineOnCard < 1.2));
t('SK-1', '7 套皮肤：正文/次要文字 ≥4.5:1、主色可用、无白块漏洞、边框可读', bad.length === 0, JSON.stringify(skinRes.map((x) => x && { skin: x.skin, inkBg: x.inkOnBg, subBg: x.subOnBg, blueCard: x.blueOnCard, lineCard: x.lineOnCard, lineBg: x.lineOnBg, white: (x.lightBlocks || []).length })));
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
