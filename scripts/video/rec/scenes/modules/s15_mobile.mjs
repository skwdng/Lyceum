/**
 * brief 15 · 手机端（竖屏）
 *
 * 为什么不用 1080x1920 的 CSS 视口：侧栏/底部 tab 的断点是 `max-width: 860px`，
 * 1080 CSS px 会直接渲染桌面布局（左边一列侧栏），看起来不像手机。
 * 做法：**渲染用 860×1529**（断点内侧、9:16），录完把 ctx.viewport 设成 1080×1920，
 * stopCast 合成时就按 1080×1920 出片（2.00 倍整数放大，且卡片正好铺满宽度）。
 * 截图另走一轮：360×640 @ dsf 3 → PNG 正好 1080×1920，字最清。
 */
import {
  makeApi, HOST_ACC, PW, newCursor, primeCursor, glide, hoverSel, hoverText,
  scrollBy, shot, cleanCastFrames, waitFor, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 540, height: 960, mobile: true, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    await api.ensureUser(HOST_ACC, '13900010001');

    await ctx.nav('#/login', { wait: 900 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/me', { wait: 1800 });
    const mobile = await ctx.cdp.ev(`JSON.stringify({w:innerWidth,mq:matchMedia('(max-width: 860px)').matches,tab:getComputedStyle(document.querySelector('.tabbar')).display,sb:getComputedStyle(document.querySelector('.sb')).display})`);
    console.log('  移动壳: ' + mobile);
    if (!(await waitFor(ctx, `getComputedStyle(document.querySelector('.tabbar')).display === 'flex'`, { timeout: 6000 }))) {
      throw new Error('没进移动布局（870px 断点问题）');
    }

    const cur = newCursor(270, 560);
    await primeCursor(ctx, cur);

    await ctx.startCast('15-mobile');

    // 首屏：钱包 + 三个入口
    await glide(ctx, cur, 240, 470, 700);
    await sleep(700);
    await hoverSel(ctx, cur, '.me-balance', 520);
    await sleep(700);

    // 往下看昵称/改密，再回来
    await scrollBy(ctx, 400, 900);
    await hoverText(ctx, cur, '保存昵称', { ms: 520 });
    await sleep(600);
    await scrollBy(ctx, -400, 900);
    await sleep(300);

    // 底部 tab：滑到「社区」再回「我的」
    await hoverText(ctx, cur, '社区', { scope: '.tabbar', ms: 520 });
    await sleep(600);
    await hoverText(ctx, cur, '我的', { scope: '.tabbar', ms: 460 });
    await sleep(500);

    // 合成尺寸按 1080x1920 走（手机竖屏）
    ctx.viewport = { width: 1080, height: 1920 };
    const cast = await ctx.stopCast('../15-mobile.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);

    /* ---------------- 截图：dsf 3，出 1080×1920 ---------------- */
    await ctx.cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 3, mobile: true });
    await sleep(700);
    await ctx.nav('#/me', { wait: 1800 });
    await ctx.cdp.ev(`window.__recCursor && (window.__recCursor.style.opacity='0')`);
    results.shots.push(await shot(ctx, '15-mobile-me'));
    results.shots.push(await shot(ctx, '15-mobile-me', { full: true }));

    await ctx.nav('#/community', { wait: 1900 });
    await ctx.cdp.ev(`window.__recCursor && (window.__recCursor.style.opacity='0')`);
    results.shots.push(await shot(ctx, '15-mobile-community'));

    console.log('  15-mobile ok: ' + cast.file);
  }
};
