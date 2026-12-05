/**
 * brief 12 · 讨论社区（#/community）—— v2
 *
 * v1 的问题：只有列表 + 鼠标，没有「进帖」这个动作。
 * v2 拍法（一条 cast）：列表 hover 一张卡 → 点进去 → 详情页正文 + 评论同屏停 1.5s →
 * 点「返回社区」回列表停 0.8s。截图另出 12-forum-detail2.png（正文 + 评论同屏）。
 */
import {
  makeApi, HOST_ACC, GUEST_ACC, PW, seedCommunity, newCursor, primeCursor, glide,
  hoverText, clickTextSmooth, scrollBy, shot, cleanCastFrames, waitFor, idleDrift, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    await api.ensureUser(HOST_ACC, '13900010001');
    const hostToken = await api.login(HOST_ACC);
    const guestToken = await api.ensureUser(GUEST_ACC, '13900010002');
    const posts = await seedCommunity(api, hostToken, guestToken);
    console.log('  社区帖子数: ' + posts.length + ' · 最新: ' + (posts[0] && posts[0].title));

    await ctx.nav('#/login', { wait: 900 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/community', { wait: 2000 });
    if (!(await waitFor(ctx, `document.querySelectorAll('.post').length > 0`))) throw new Error('社区列表是空的');

    const cur = newCursor(1560, 640);
    await primeCursor(ctx, cur);
    results.shots.push(await shot(ctx, '12-forum-list'));
    results.shots.push(await shot(ctx, '12-forum-list', { full: true }));

    await ctx.startCast('12-forum');

    /* ① 列表：看一眼卡片，再点进去 */
    await hoverText(ctx, cur, '常见偷换清单', { ms: 520 });
    await sleep(420);
    await scrollBy(ctx, 240, 480);
    await hoverText(ctx, cur, '复盘模板', { ms: 460 });
    await sleep(360);
    await scrollBy(ctx, -240, 460);
    await sleep(160);

    const firstTitle = (posts[0] && posts[0].title) || '常见偷换清单';
    await clickTextSmooth(ctx, cur, firstTitle.slice(0, 8), { ms: 440, settle: 1050 });

    /* ② 详情：正文 + 评论同屏，停 1.5s */
    let title = await ctx.cdp.ev(`(()=>{const h=document.querySelector('h2');return h?h.textContent.trim():''})()`);
    if (!title) {
      console.log('  点击未跳转，改用深链');
      await ctx.nav('#/community/' + posts[0].id, { wait: 1500 });
      title = await ctx.cdp.ev(`(()=>{const h=document.querySelector('h2');return h?h.textContent.trim():''})()`);
    }
    console.log('  详情标题: ' + title);
    if (!title) throw new Error('详情页没打开');
    await waitFor(ctx, `document.body.innerText.includes('全部回复')`, { timeout: 6000 });
    await idleDrift(ctx, cur, 500, 'h2');
    results.shots.push(await shot(ctx, '12-forum-detail2'));
    results.shots.push(await shot(ctx, '12-forum-detail2', { full: true }));
    await sleep(900);          // 详情页合计停 ~1.5s

    /* ③ 返回列表，停 0.8s */
    await clickTextSmooth(ctx, cur, '返回社区', { ms: 380, settle: 900 });
    const back = await ctx.cdp.ev(`document.querySelectorAll('.post').length > 0`);
    console.log('  回到列表: ' + back);
    await idleDrift(ctx, cur, 520);
    await sleep(320);

    const cast = await ctx.stopCast('../12-forum.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);
    console.log('  12-forum ok: ' + cast.file + '  span=' + (cast.spanMs / 1000).toFixed(2) + 's');
  }
};
