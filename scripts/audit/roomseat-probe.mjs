/**
 * roomseat-probe.mjs -- 先进房再换座（join 不选座 / 房间内 moveSeat）
 *   node scripts/audit/roomseat-probe.mjs
 * 后端 /rooms/{code}/seat 目前 404，换座成败用页面内 fetch 拦截模拟；加入流程走真后端。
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
const save = () => { try { fs.writeFileSync(path.join(OUT, 'probe-roomseat.json'), JSON.stringify({ checks, R }, null, 2), 'utf8'); } catch (e) {} };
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

const STATE = `(() => {
  const seats = [...document.querySelectorAll('.seatmap .sp')].map((b) => ({
    label: (b.querySelector('.nm') || {}).textContent.trim(),
    sub: (b.querySelector('.rl') || {}).textContent.trim(),
    me: b.className.indexOf('me') >= 0,
    free: b.className.indexOf('free') >= 0,
    taken: b.className.indexOf('taken') >= 0,
    disabled: !!b.disabled,
    tag: b.tagName
  }));
  const txt = document.body.innerText || '';
  return {
    hash: location.hash,
    inRoom: !!document.querySelector('.seatmap'),
    seatCount: seats.length,
    seats,
    mine: (seats.find((s) => s.me) || {}).label || '',
    hasPeek: /查看空位/.test(txt),
    toast: [...document.querySelectorAll('.tst')].map((x) => x.textContent.trim())
  };
})()`;

const HOOK = `(() => {
  if (window.__seatHook) return 'already';
  window.__seatHook = { mode: null, lastDetail: null, seatCalls: 0 };
  const of = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (/\\/api\\/rooms\\/[^/]+\\/seat$/.test(url)) {
      window.__seatHook.seatCalls++;
      if (window.__seatHook.mode === '409') {
        return new Response(JSON.stringify({ code: 'SEAT_TAKEN', message: '座位已被占' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      }
      let seat = '';
      try { seat = JSON.parse((init && init.body) || '{}').seat || ''; } catch (e) {}
      const base = window.__seatHook.lastDetail || { room: {}, seats: [] };
      const seats = (base.seats || []).map((s) => {
        if (s.seat_key === seat) return { ...s, occupant: 'USER', user_id: 'me', user_name: '换座后的我', ready: false };
        if (s.occupant === 'USER' && s.seat_key !== seat && s.user_name === '换座后的我') return { ...s, occupant: 'EMPTY', user_id: null, user_name: null, ready: false };
        return s;
      });
      const body = { ...base, seats, mySeat: seat };
      window.__seatHook.lastDetail = body;
      window.__seatHook.fakeDetail = body;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const res = await of(input, init);
    if (window.__seatHook.fakeDetail && /\\/api\\/rooms\\/[^/?#]+$/.test(url) && (!init || !init.method || String(init.method).toUpperCase() === 'GET')) {
      return new Response(JSON.stringify(window.__seatHook.fakeDetail), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (/\\/api\\/rooms\\/[^/?#]+$/.test(url) && (!init || !init.method || String(init.method).toUpperCase() === 'GET')) {
      try { window.__seatHook.lastDetail = await res.clone().json(); } catch (e) {}
    }
    return res;
  };
  return 'hooked';
})()`;

const c = await connect();
await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

/* ---------- 账号 A（房主建房）+ B（加入者） ---------- */
const reg = async (prefix) => c.ev(`(async () => {
  const acc = '${prefix}_' + Math.floor(Math.random() * 900000 + 10000);
  const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: acc, password: 'Test123456', phone: '138' + Math.floor(Math.random() * 90000000 + 10000000) }) });
  const d = await r.json();
  return { acc, token: d.token };
})()`, 20000);

await c.send('Page.navigate', { url: BASE + '/v2/index.html#/login' });
// 等文档真正落在 /v2/ 上，否则 localStorage 会报 SecurityError（about:blank 上下文）
for (let i = 0; i < 25; i++) {
  const ok = await c.ev(`(() => { try { return location.href.indexOf('/v2/') >= 0 && !!window.localStorage; } catch (e) { return false; } })()`, 4000);
  if (ok === true) break;
  await sleep(400);
}
await sleep(700);
const A = await reg('ha');
const roomCode = await c.ev(`(async () => {
  localStorage.setItem('sy_jwt', '${A.token}');
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('sy_jwt') };
  const r = await fetch('/api/rooms', { method: 'POST', headers: H, body: JSON.stringify({ seat: 'A1' }) });
  const d = await r.json();
  return d.code;
})()`, 20000);
R.roomCode = roomCode;
log('room:', roomCode);

const B = await reg('hb');

/* ---------- B：输入房号直接进房（不再出现「查看空位」） ---------- */
await c.ev(`(() => { localStorage.setItem('sy_jwt', '${B.token}'); localStorage.removeItem('sy_match'); return 1; })()`);
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/room' });
await sleep(2200);
let joinClick = 'no-btn';
for (let i = 0; i < 16 && joinClick === 'no-btn'; i++) {
  joinClick = await c.ev(`(async () => {
    const i = document.querySelector('input[placeholder="SY-XXXX"]');
    if (i) { i.value = '${roomCode}'; i.dispatchEvent(new Event('input', { bubbles: true })); }
    await new Promise((r) => setTimeout(r, 150));
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '加入房间');
    if (!b) return 'no-btn';
    b.click();
    return 'clicked';
  })()`, 12000);
  if (joinClick === 'no-btn') await sleep(500);
}
await sleep(1800);
let st = await c.ev(STATE);
for (let i = 0; i < 10 && (!st || !st.inRoom); i++) { await sleep(500); st = await c.ev(STATE); }
R.join = { clicked: joinClick, inRoom: st && st.inRoom, mine: st && st.mine, hasPeek: st && st.hasPeek, seats: st && st.seatCount };
t('RS-1', '输入房号点「加入房间」直接进房（没有选座面板）', !!(joinClick === 'clicked' && st && st.inRoom && !st.hasPeek), JSON.stringify(R.join));
t('RS-2', '座位图 8 席、自己的位置标「你」', !!(st && st.seatCount === 8 && /你/.test(st.mine)), JSON.stringify({ n: st && st.seatCount, mine: st && st.mine }));
await c.shot('room-joined-seatmap.png');

/* ---------- 换座（模拟后端 /seat 成功） ---------- */
await c.ev(HOOK);
// 等一次轮询把 detail 抓下来，假座位图才有底数据
for (let i = 0; i < 12; i++) {
  const has = await c.ev('window.__seatHook && !!window.__seatHook.lastDetail');
  if (has === true) break;
  await sleep(400);
}
await c.ev(`(() => { window.__seatHook.mode = 'ok'; return 1; })()`);
const freeSeat = (st.seats || []).find((s) => s.free);
const moveClick = await c.ev(`(() => {
  const b = [...document.querySelectorAll('.seatmap .sp')].find((x) => x.className.indexOf('free') >= 0);
  if (!b) return 'no-free';
  b.click();
  return 'clicked';
})()`, 12000);
await sleep(1600);
const stMove = await c.ev(STATE);
R.move = { target: freeSeat && freeSeat.sub, clicked: moveClick, mine: stMove && stMove.mine, toast: stMove && stMove.toast, calls: await c.ev('window.__seatHook && window.__seatHook.seatCalls') };
t('RS-3', '点空位换座成功并提示「已换到 X」', !!(moveClick === 'clicked' && (stMove.toast || []).some((x) => /已换到/.test(x))), JSON.stringify(R.move));
t('RS-4', '换座后座位图刷新（自己的位置从 B1 变到 A2）', !!(stMove && stMove.mine !== (st.mine || '') && /你（/.test(stMove.mine)), JSON.stringify({ before: st && st.mine, after: stMove && stMove.mine }));
await c.shot('room-after-move.png');

/* ---------- 别人的座位不可点 ---------- */
const takenState = await c.ev(`(() => {
  const b = [...document.querySelectorAll('.seatmap .sp')].find((x) => x.className.indexOf('taken') >= 0);
  if (!b) return { found: false };
  const before = window.__seatHook.seatCalls;
  b.click();
  return { found: true, disabled: b.disabled, before, after: window.__seatHook.seatCalls };
})()`);
await sleep(600);
R.taken = takenState;
t('RS-5', '别人的座位 disabled、点了不发请求', !!(takenState && takenState.found && takenState.disabled && takenState.before === takenState.after), JSON.stringify(takenState));

/* ---------- 抢座 409 ---------- */
await c.ev(`(() => { window.__seatHook.mode = '409'; return 1; })()`);
const stBefore409 = await c.ev(STATE);
const raceClick = await c.ev(`(() => {
  const b = [...document.querySelectorAll('.seatmap .sp')].find((x) => x.className.indexOf('free') >= 0);
  if (!b) return 'no-free';
  b.click();
  return 'clicked';
})()`, 12000);
await sleep(1500);
const st409 = await c.ev(STATE);
R.race = { clicked: raceClick, toast: st409 && st409.toast, mineBefore: stBefore409 && stBefore409.mine, mineAfter: st409 && st409.mine, calls: await c.ev('window.__seatHook && window.__seatHook.seatCalls') };
t('RS-6', '抢到已被占的位置 → 提示「这个位置刚被占了」且座位不变', !!(raceClick === 'clicked' && (st409.toast || []).some((x) => /刚被占了/.test(x)) && st409.mine === stBefore409.mine), JSON.stringify(R.race));

/* ---------- ?join=CODE 自动进房 ---------- */
const C = await reg('hc');
await c.ev(`(() => { localStorage.setItem('sy_jwt', '${C.token}'); return 1; })()`);
await c.send('Page.navigate', { url: BASE + '/v2/index.html?r=' + Date.now() + '#/room?join=' + encodeURIComponent(roomCode) });
await sleep(2600);
let stAuto = await c.ev(STATE);
for (let i = 0; i < 10 && (!stAuto || !stAuto.inRoom); i++) { await sleep(500); stAuto = await c.ev(STATE); }
R.autoJoin = { inRoom: stAuto && stAuto.inRoom, mine: stAuto && stAuto.mine, hasPeek: stAuto && stAuto.hasPeek };
t('RS-7', '分享链接 ?join=CODE 自动进房（不再弹选座）', !!(stAuto && stAuto.inRoom && !stAuto.hasPeek), JSON.stringify(R.autoJoin));
await c.shot('room-autojoin.png');

R.consoleErrs = c.errs.slice(0, 8);
save();
const failed = checks.filter((x) => !x.ok);
log('');
log('==== ' + (checks.length - failed.length) + '/' + checks.length + ' PASS ====');
if (failed.length) log('FAILED: ' + failed.map((f) => f.id).join(', '));
log('console errors: ' + (R.consoleErrs.length ? JSON.stringify(R.consoleErrs) : 'none'));
c.close();
process.exit(failed.length ? 1 : 0);
