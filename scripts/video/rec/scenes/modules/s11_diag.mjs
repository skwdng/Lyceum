/**
 * brief 11 · 能力分析（#/diag）
 * 六维雷达 + 打卡 + 错题本。
 * 本地库是空的：先用 API 把两场 SPRINT 打到 FINISHED（本地 H2，不烧真模型），
 * 再来录，否则页面只有「还没有数据」空态。
 */
import {
  makeApi, HOST_ACC, PW, seedMatches, newCursor, primeCursor, glide, hoverSel,
  hoverText, clickTextSmooth, scrollBy, shot, cleanCastFrames, waitFor, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    const token = await api.ensureUser(HOST_ACC, '13900010001');
    const total = await seedMatches(api, token);
    console.log('  已结束对局: ' + total);
    if (total < 1) throw new Error('没有对局数据，能力分析会是空态');

    await ctx.nav('#/login', { wait: 900 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/diag', { wait: 2200 });
    const ok = await waitFor(ctx, `!!document.querySelector('.dim')`, { timeout: 9000 });
    console.log('  六维渲染: ' + ok);
    if (!ok) throw new Error('雷达/维度条没渲染（可能是空态）');

    const cur = newCursor(700, 560);
    await primeCursor(ctx, cur);
    results.shots.push(await shot(ctx, '11-diag-radar'));
    results.shots.push(await shot(ctx, '11-diag-radar', { full: true }));

    await ctx.startCast('11-diag');

    // 雷达 + 维度条（数值有入场动画，先让它跑完再停）
    await hoverSel(ctx, cur, '.dim', 620);
    await sleep(700);
    await hoverText(ctx, cur, '近 3 场', { ms: 520 });
    await sleep(300);
    await clickTextSmooth(ctx, cur, '近 3 场', { ms: 180, settle: 900 });
    await hoverText(ctx, cur, '全部', { scope: '.card', ms: 460 });
    await sleep(320);
    await clickTextSmooth(ctx, cur, '全部', { scope: '.card', ms: 180, settle: 900 });
    await sleep(400);
    results.shots.push(await shot(ctx, '11-diag-window'));

    // 打卡 / 错题本
    await scrollBy(ctx, 300, 720);
    await hoverText(ctx, cur, '漏洞统计', { ms: 520 });
    await sleep(600);
    results.shots.push(await shot(ctx, '11-diag-flaws'));
    await sleep(220);

    const cast = await ctx.stopCast('../11-diag.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);
    console.log('  11-diag ok: ' + cast.file);
  }
};
