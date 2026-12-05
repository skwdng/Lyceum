/**
 * brief 10 · 多人房间（#/room）—— v2
 *
 * v1 的问题：第二账号在开录之前就 join 了，整条只有房主一个人。
 * v2 拍法（一条 cast 到底，不切页不刷新）：
 *   建房 → 停在房间页 1.5s（8 席位 + 席位详情里的「AI 补齐」）→ 光标滑到 B1 →
 *   第二账号 recmods02 真 join + ready（加入那一刻就在录屏里）→ 停 2s 看 B1 从
 *   「空位」变成「recmods02 · 玩家 · 已准备」→ 开局确认弹窗打开再关掉。
 */
import {
  makeApi, HOST_ACC, GUEST_ACC, PW, newCursor, primeCursor, glide,
  clickTextSmooth, hoverText, rectOfText, clickEl, idleDrift, shot,
  cleanCastFrames, waitFor, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    const hostToken = await api.ensureUser(HOST_ACC, '13900010001');
    await api.ensureBalance(hostToken);   // 房间档位会预扣，新库先充一点
    const guestToken = await api.ensureUser(GUEST_ACC, '13900010002');
    console.log('  账号就绪');

    await ctx.nav('#/login', { wait: 900 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/room', { wait: 1700 });
    if (!(await waitFor(ctx, `document.body.innerText.includes('创建房间')`))) throw new Error('房间页没渲染');

    const cur = newCursor(1500, 720);
    await primeCursor(ctx, cur);
    results.shots.push(await shot(ctx, '10-room-list'));

    await ctx.startCast('10-room');

    /* ① 建房 */
    await hoverText(ctx, cur, '建房（坐 A1）', { ms: 380 });
    await sleep(120);
    await clickTextSmooth(ctx, cur, '建房（坐 A1）', { ms: 170, settle: 1150 });
    const inRoom = await waitFor(ctx, `document.querySelectorAll('.seatmap .sp').length >= 8`, { timeout: 9000 });
    const code = await ctx.cdp.ev(`(()=>{const m=document.body.innerText.match(/SY-[A-Z0-9]{4}/);return m?m[0]:''})()`);
    console.log('  进房: ' + inRoom + ' code=' + code);
    if (!inRoom || !code) throw new Error('建房后没进房间页');

    /* ② 展开席位详情，停 1.5s 让 8 席位 + 「AI 补齐」读得出来 */
    await clickEl(ctx, cur, 'details.card summary', { ms: 400, settle: 320 });
    const opened = await ctx.cdp.ev(`(()=>{const d=document.querySelector('details.card');return !!(d&&d.open)})()`);
    if (!opened) await ctx.cdp.ev(`(()=>{const d=document.querySelector('details.card');if(d)d.open=true;return 1})()`);
    console.log('  详情展开: ' + opened);
    await idleDrift(ctx, cur, 460, '.seatmap');
    await sleep(760);          // 空位状态合计约 1.5s 以上的静止展示
    results.shots.push(await shot(ctx, '10-room-seats'));

    /* ③ 光标滑到 B1，第二账号真 join + ready —— 加入那一刻必须在画面里 */
    const b1 = await ctx.cdp.ev(`(()=>{const s=[...document.querySelectorAll('.seatmap .sp')][4];if(!s)return null;const r=s.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    if (b1) await glide(ctx, cur, b1.x, b1.y, 440);
    await sleep(260);

    const join = await api.post('/api/rooms/' + code + '/join', { seat: 'B1' }, guestToken);
    const ready = await api.post('/api/rooms/' + code + '/ready', { ready: true }, guestToken);
    console.log('  第二账号 join=' + join.status + ' ready=' + ready.status + ' @' + code);

    // 房间页 1.2s 轮询一次：等 B1 真的变成 recmods02，落座那一刻立刻留图
    const lit = await waitFor(ctx, `document.body.innerText.includes('${GUEST_ACC}')`, { timeout: 8000, interval: 90 });
    console.log('  座位亮起: ' + lit);
    // 光标挪开一点再留图：别让自己的光点压住 recmods02 的名字
    if (b1) await glide(ctx, cur, b1.x + 96, b1.y + 44, 180);
    results.shots.push(await shot(ctx, '10-room-join'));

    // 停 2s：让「空位」→「recmods02 · 玩家 · 已准备」的差别看清楚
    await idleDrift(ctx, cur, 900, '.seatmap');
    await sleep(880);

    /* ④ 开局确认弹窗：只打开，再关掉 */
    const btn = await rectOfText(ctx, '开始辩论');
    if (btn) {
      await glide(ctx, cur, btn.x, btn.y, 460);
      await ctx.clickAt(btn.x, btn.y);
      await sleep(620);
      const modal = await ctx.cdp.ev(`document.body.innerText.includes('将由 AI 补齐')`);
      console.log('  确认弹窗: ' + modal);
      if (modal) await clickTextSmooth(ctx, cur, '再等等', { ms: 340, settle: 340 });
    }
    await sleep(160);

    const cast = await ctx.stopCast('../10-room.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);

    /* 录完补静帧（不占录屏时长）：座位亮起的最后状态 + 确认弹窗 */
    results.shots.push(await shot(ctx, '10-room-guest'));
    const btn2 = await rectOfText(ctx, '开始辩论');
    if (btn2) {
      await ctx.clickAt(btn2.x, btn2.y);
      await sleep(700);
      results.shots.push(await shot(ctx, '10-room-confirm'));
      await ctx.cdp.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='再等等');if(b)b.click();return 1})()`);
    }
    console.log('  10-room ok: ' + cast.file + '  span=' + (cast.spanMs / 1000).toFixed(2) + 's');
  }
};
