/**
 * brief 01 · 首页/品牌（#/me）
 * 产品名 + 侧栏 15 项导航，光标依次滑过「单人辩论 / 讨论社区 / 能力分析」。
 */
import {
  makeApi, HOST_ACC, PW, newCursor, primeCursor, glide, hoverSel, hoverText,
  shot, cleanCastFrames, idleDrift, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    await api.ensureUser(HOST_ACC, '13900010001');

    await ctx.nav('#/login', { wait: 1000 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败: ' + JSON.stringify(login));

    await ctx.nav('#/me', { wait: 1600 });
    const brand = await ctx.cdp.ev(`(()=>{const b=document.querySelector('.sb .logo b');return b?b.textContent.trim():''})()`);
    console.log('  品牌: ' + brand);
    if (brand !== '思弈阁') throw new Error('侧栏品牌没渲染出来: ' + brand);

    const cur = newCursor(1180, 560);
    await primeCursor(ctx, cur);

    results.shots.push(await shot(ctx, '01-cover-home'));
    results.shots.push(await shot(ctx, '01-cover-home', { full: true }));

    await ctx.startCast('01-cover');

    // 光标从右下漂到侧栏品牌
    await glide(ctx, cur, 1040, 470, 700);
    await sleep(420);
    await hoverSel(ctx, cur, '.sb .logo', 620);
    await sleep(520);

    // 两个导航项：每个停一下，让 hover 底色被看清
    await hoverText(ctx, cur, '单人辩论', { scope: '.sb .nav', ms: 520 });
    await sleep(560);
    await hoverText(ctx, cur, '讨论社区', { scope: '.sb .nav', ms: 520 });
    await sleep(620);
    results.shots.push(await shot(ctx, '01-cover-side'));

    await hoverText(ctx, cur, '能力分析', { scope: '.sb .nav', ms: 460 });
    await sleep(520);

    // 落到底部用户卡 / 余额胶囊
    await hoverSel(ctx, cur, '.sb .me', 620);
    await sleep(700);
    await idleDrift(ctx, cur, 900, '.sb .me');
    await sleep(400);

    const cast = await ctx.stopCast('../01-cover.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);
    console.log('  01-cover ok: ' + cast.file);
  }
};
