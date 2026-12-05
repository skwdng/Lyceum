/**
 * scenes/match 共用小工具：登录、点击、hover、轮询等待、截图/录屏收集。
 * 只依赖 harness.mjs 的 ctx API，不碰 run.mjs。
 *
 * 为什么不用 ctx.type / ctx.clickSel：它们内部会 scrollIntoView({block:'center'})，
 * 对局页整体只有 1080 高，一滚就把标题栏和席位条滚出画面（录出来很难看）。
 * 这里一律用「原地点击 + 原地派发 keydown/char」，保住页面滚动位置。
 */

export const shots = [];

/** 注册（已存在则忽略）+ 登录；account 固定，保证 8 段素材同一个演示账号 */
export async function login(ctx, { account = 'siyigedemo', password = 'Rec123456' } = {}) {
  await ctx.nav('#/login', { wait: 1300 });
  const phone = '139' + String(Math.floor(Math.random() * 90000000 + 10000000));
  const reg = await ctx.apiPost('/api/auth/register', { account, password, phone });
  const r = await ctx.login(account, password);
  ctx.log(`  login ${account} -> ${JSON.stringify(r)}  (register: ${String(reg).slice(0, 90)})`);
  if (!r.ok) throw new Error('登录失败: ' + account);
  await topUp(ctx);
  return r;
}

/** 高级版开局要预扣（约 0.57 元/场），演示账号余额不足会导致开局 409，先充够 */
export async function topUp(ctx, { minCents = 800, addCents = 2000 } = {}) {
  const w = await ctx.apiGet('/api/wallet');
  const bal = Number((w && (w.balanceCents ?? w.balance_cents)) || 0);
  if (bal >= minCents) return bal;
  const out = await ctx.apiPost('/api/wallet/recharge', { amountCents: addCents });
  ctx.log(`  wallet ${bal} -> recharge: ${String(out).slice(0, 120)}`);
  return bal + addCents;
}

/** 页内取值 */
export async function ev(ctx, expr) {
  return await ctx.cdp.ev(expr);
}

/** 轮询直到 expr 为真；超时抛错 */
export async function waitFor(ctx, expr, { timeout = 40000, interval = 250, label = '' } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    let v = false;
    try { v = await ctx.cdp.ev(expr); } catch (e) { v = false; }
    if (v) return Date.now() - t0;
    await ctx.wait(interval);
  }
  throw new Error('等待超时' + (label ? '[' + label + ']' : '') + ': ' + String(expr).slice(0, 120));
}

/** 元素中心（视口坐标） */
export async function centerOf(ctx, sel) {
  const r = await ctx.rectOf(sel);
  return r && r.visible ? { x: r.x, y: r.y } : null;
}

/** 原地点击选择器（不滚动页面） */
export async function clickEl(ctx, sel, { settle = 300 } = {}) {
  const c = await centerOf(ctx, sel);
  if (!c) throw new Error('元素不可点: ' + sel);
  await ctx.clickAt(c.x, c.y);
  if (settle) await ctx.wait(settle);
  return c;
}

/** 在候选元素里找 textContent 匹配的可见元素，原地点击（不滚动） */
export async function clickTextInPlace(ctx, sel, txt, { settle = 300, startsWith = true } = {}) {
  const hit = await ctx.cdp.ev(`(()=>{
    const want = ${JSON.stringify(txt)};
    const els = [...document.querySelectorAll(${JSON.stringify(sel)})];
    const pick = els.find(el => {
      const s = (el.textContent || '').trim();
      const ok = ${startsWith} ? s.startsWith(want) : s.includes(want);
      if (!ok) return false;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none';
    });
    if (!pick) return null;
    const r = pick.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: (pick.textContent || '').trim().slice(0, 40) };
  })()`);
  if (!hit) throw new Error(`找不到可点元素: ${sel} ~ "${txt}"`);
  await ctx.clickAt(hit.x, hit.y);
  if (settle) await ctx.wait(settle);
  return hit;
}

/** 滚动到页面顶部（对局页收工前复位） */
export async function scrollTop(ctx) {
  await ctx.cdp.ev(`(()=>{window.scrollTo(0,0);
    document.querySelectorAll('.app-main, .main, #app').forEach(el => { if (el.scrollTop) el.scrollTop = 0; });
    return 1})()`);
  await ctx.wait(120);
}

/** 原地逐字输入（真 keydown/char，触发 v-model；不滚动页面） */
export async function typeInPlace(ctx, sel, text, { cps = 12 } = {}) {
  const c = await centerOf(ctx, sel);
  if (!c) throw new Error('输入框不可见: ' + sel);
  await ctx.clickAt(c.x, c.y);
  await ctx.wait(160);
  await ctx.cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return 0;
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 1})()`);
  await ctx.wait(120);
  for (const ch of text) {
    await ctx.cdp.send('Input.dispatchKeyEvent', { type: 'char', text: ch, unmodifiedText: ch });
    await ctx.wait(Math.round(1000 / cps));
  }
}

/** 移动假光标 + 派发真实 mouseMoved（触发 CSS :hover） */
export async function hoverEl(ctx, sel, { dy = 0 } = {}) {
  const r = await ctx.rectOf(sel);
  if (!r) return null;
  const x = r.x, y = r.y + dy;
  await ctx.moveTo(x, y);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await ctx.wait(120);
  return r;
}

/** 截图（统一进 media/raw/self/match/shots/），名字带环节编号 */
export async function shot(ctx, name, { full = false } = {}) {
  const file = await ctx.shot('../shots/' + name, { full });
  shots.push({ name, file, full });
  return file;
}

export async function cast(ctx, tag) {
  await ctx.startCast(tag);
}

export async function stop(ctx, mp4) {
  return await ctx.stopCast(mp4);
}

/** 页面对局状态摘要（调试用） */
export async function state(ctx) {
  return JSON.parse(await ctx.cdp.ev(`(()=>{
    const q = s => document.querySelector(s);
    const t = el => el ? (el.innerText || '').replace(/\\s+/g, ' ').trim() : '';
    return JSON.stringify({
      hash: location.hash,
      head: t(q('.mv-head')),
      step: t(q('.tag.mono')),
      hint: t(q('.composer .hint')),
      msgs: [...document.querySelectorAll('.chat .msg')].map(x => x.innerText.replace(/\\s+/g, ' ').slice(0, 90)),
      typingNow: [...document.querySelectorAll('.chat .msg')].filter(x => !!x.querySelector('.bub-live, .bub-ghost, .pending')).length,
      curStep: t(q('.right-col .steps .st.cur')),
      canEnd: !!q('.act-end') && !q('.act-end').disabled,
      endBtn: t(q('.act-end')),
      confirm: !!q('.check-panel'),
      finishCard: !!q('.finish-card'),
      toast: [...document.querySelectorAll('.toast')].map(t).filter(Boolean),
      scrollY: window.scrollY
    });
  })()`));
}

/** 建一场单人赛，返回 matchId */
export async function createMatch(ctx, { topicId, seats, mode = 'FULL', pace = 'normal', difficulty = 'pro' }) {
  const r = await ctx.apiPost('/api/matches', { topicId, seats, mode, pace, difficulty, tier: 'PRO', kind: 'solo' });
  const m = /"matchId":"([^"]+)"/.exec(String(r));
  if (!m) throw new Error('开局失败: ' + r);
  ctx.log(`  match ${m[1]} seats=${seats.join(',')} mode=${mode}`);
  return m[1];
}

/** 打开对局页并等到「对局已渲染」 */
export async function openMatch(ctx, matchId, { wait = 2600 } = {}) {
  await ctx.nav('#/match?match=' + matchId, { wait });
  await waitFor(ctx, `!!document.querySelector('.composer textarea')`, { label: 'match-render' });
  await scrollTop(ctx);
}

/** 当前提示行（含职责，如「轮到你发言 · 质询·问」） */
export async function hintText(ctx) {
  return String(await ctx.cdp.ev(`(document.querySelector('.composer .hint') || {}).innerText || ''`)).replace(/\s+/g, ' ').trim();
}

/** 赛制进度里「当前步」那一行（如「5 质询·问 · A3 · 你」） */
export async function curStepText(ctx) {
  return String(await ctx.cdp.ev(`((document.querySelector('.right-col .steps .st.cur') || {}).innerText || '')`)).replace(/\s+/g, ' ').trim();
}

/** 当前步号（第 N 步）。聊天区条数会被「流式预览转正」合并，步号才是单调可靠的信号。 */
export async function stepNo(ctx) {
  const t = String(await ctx.cdp.ev(`((document.querySelector('.tag.mono') || {}).innerText || '')`));
  const m = /(\d+)/.exec(t);
  return m ? Number(m[1]) : -1;
}

/** 等到步号 >= n（AI 发言一落库，后端立刻推进到下一步） */
export async function waitStep(ctx, n, { timeout = 30000 } = {}) {
  await waitFor(ctx, `(()=>{const t=(document.querySelector('.tag.mono')||{}).innerText||'';const m=/(\\d+)/.exec(t);return !!m && Number(m[1]) >= ${n};})()`,
    { timeout, label: 'step>=' + n });
}

/** 等最后一条 AI 气泡打完打字机；打不完也不卡住（照样取帧） */
export async function typedSoft(ctx, { timeout = 20000 } = {}) {
  await waitFor(ctx, `(()=>{const ms=[...document.querySelectorAll('.chat .msg')];const m=ms[ms.length-1];
      if(!m || String(m.className).includes('me')) return false;
      return !m.querySelector('.bub-live, .bub-ghost, .pending');})()`,
    { timeout, interval: 200, label: 'ai-typed' })
    .catch(() => console.log('  (AI 气泡未在限时内打完，照样取帧)'));
}

/** 轮到我了吗 —— 看提示行「轮到你发言」。
 *  不能看「结束发言」按钮是否可点：草稿为空时按钮恒灰（canEndSpeech 要求字数 > 0）。 */
export async function myTurn(ctx) {
  return /轮到你发言/.test(await hintText(ctx));
}

/** 等到我方回合（可要求当前环节包含某关键词） */
export async function waitMyTurn(ctx, { timeout = 25000, need = '' } = {}) {
  const cond = need
    ? `(()=>{const h=(document.querySelector('.composer .hint')||{}).innerText||'';return h.includes('轮到你发言') && h.includes(${JSON.stringify(need)});})()`
    : `(()=>{const h=(document.querySelector('.composer .hint')||{}).innerText||'';return h.includes('轮到你发言');})()`;
  await waitFor(ctx, cond, { timeout, label: 'my-turn' + (need ? ':' + need : '') });
}

/** 用后端接口替我发言（不录进画面，用于把对局推到目标环节） */
export async function submitTurnApi(ctx, matchId, content) {
  const r = await ctx.apiPost(`/api/matches/${matchId}/turns`, { content, inputType: 'kb' });
  return String(r);
}

/** 只点「结束发言」+ 二次确认（内容已经在输入框里），并确认真的提交了。
 *  提交失败（发言审核官拦下 / 网络失败）时输入框不会清空 —— 那种画面不能用，直接抛错重录。 */
export async function endSpeech(ctx, { settle = 260, mustClear = true } = {}) {
  await clickEl(ctx, '.act-end', { settle });
  await ctx.wait(240);
  if (await ctx.cdp.ev(`!!document.querySelector('.check-panel')`)) {
    await clickTextInPlace(ctx, '.check-panel button', '确认结束', { settle });
  }
  if (!mustClear) return;
  try {
    await waitFor(ctx, `(()=>{const ta=document.querySelector('.composer textarea');return !!ta && ta.value.length === 0;})()`,
      { timeout: 6000, interval: 200, label: 'submit-cleared' });
  } catch (e) {
    const why = await ctx.cdp.ev(`(()=>{
      const t=[...document.querySelectorAll('.toast')].map(x=>x.innerText).join(' | ');
      const p=document.querySelector('.check-mask');
      return JSON.stringify({ toast: t, panel: p ? p.innerText.replace(/\\s+/g,' ').slice(0,180) : '' });
    })()`);
    throw new Error('发言没提交上去（画面已污染，重录）: ' + why);
  }
}

/** 写一段发言并「结束发言」（含二次确认） */
export async function speak(ctx, text, { cps = 12, settle = 300 } = {}) {
  await typeInPlace(ctx, '.composer textarea', text, { cps });
  await ctx.wait(settle);
  await endSpeech(ctx);
}

/** 等 AI 的新气泡出现、并把整段打完（打字机约 6.5 秒/条）。
 *  判据必须落在「最后一条不是我的」上：我方提交也会让条数 +1，只看条数会立刻放行。 */
export async function waitAiReply(ctx, { minMsgs = 2, timeout = 30000, finish = true } = {}) {
  await waitFor(ctx, `document.querySelectorAll('.chat .msg').length >= ${minMsgs}`, { label: 'ai-turn', timeout });
  await waitFor(ctx, `(()=>{
      const ms = [...document.querySelectorAll('.chat .msg')];
      const m = ms[ms.length - 1];
      if (!m) return false;
      if (String(m.className).includes('me')) return false;
      if (m.querySelector('.bub-live, .bub-ghost, .pending')) return false;
      return m.innerText.replace(/\\s/g, '').length > 36;
    })()`, { label: 'ai-typed', timeout: finish ? 25000 : timeout });
}

export default {
  login, topUp, ev, waitFor, centerOf, clickEl, clickTextInPlace, scrollTop, typeInPlace, hoverEl,
  shot, cast, stop, state, createMatch, openMatch, endSpeech, speak, waitAiReply,
  hintText, curStepText, myTurn, waitMyTurn, submitTurnApi, stepNo, waitStep, typedSoft, shots
};
