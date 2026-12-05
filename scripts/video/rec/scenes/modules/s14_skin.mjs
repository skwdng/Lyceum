/**
 * brief 14 · 皮肤（#/settings）—— v2
 *
 * v1 的问题：纸白只占了 0.23 秒就切走，末帧还停在暗色，观感像掉电。
 * v2：默认·纸白 → 庭辩现场 → 深夜电台，**每套停 1.4s 硬切**，
 * 最后切回纸白停 1.5s 收尾（截图 14-skin-paper-final.png）。
 * 庭辩现场/深夜电台的静帧在 stopCast 之后再补拍，不占录屏时长。
 */
import {
  makeApi, HOST_ACC, PW, newCursor, primeCursor, hoverText, clickTextSmooth,
  idleDrift, shot, cleanCastFrames, waitFor, sleep
} from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },

  async run(ctx, { results }) {
    const api = makeApi(ctx.base);
    const token = await api.ensureUser(HOST_ACC, '13900010001');
    await api.ensureBalance(token);   // 新库刚注册只有 1 元，充一点免得画面里余额太寒酸

    await ctx.nav('#/login', { wait: 900 });
    const login = await ctx.login(HOST_ACC, PW);
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/settings', { wait: 1500 });
    if (!(await waitFor(ctx, `document.querySelectorAll('.skins .skin').length >= 7`, { timeout: 8000 }))) {
      throw new Error('皮肤卡片没渲染');
    }

    const cur = newCursor(1500, 640);
    await primeCursor(ctx, cur);
    results.shots.push(await shot(ctx, '14-skin-grid'));
    results.shots.push(await shot(ctx, '14-skin-grid', { full: true }));

    const skin = () => ctx.cdp.ev(`document.documentElement.getAttribute('data-skin') || 'default'`);
    await ctx.startCast('14-skin');

    /* ① 默认 · 纸白：停 1.6s */
    await hoverText(ctx, cur, '默认 · 纸白', { scope: '.skins', ms: 320 });
    await idleDrift(ctx, cur, 560, '.skins');
    await sleep(600);
    console.log('  皮肤: ' + (await skin()));

    /* ② 庭辩现场：停 1.6s */
    await clickTextSmooth(ctx, cur, '庭辩现场', { scope: '.skins', ms: 320, settle: 200 });
    await idleDrift(ctx, cur, 560, '.skins');
    await sleep(620);
    console.log('  皮肤: ' + (await skin()));

    /* ③ 深夜电台：停 1.6s */
    await clickTextSmooth(ctx, cur, '深夜电台', { scope: '.skins', ms: 320, settle: 200 });
    await idleDrift(ctx, cur, 560, '.skins');
    await sleep(620);
    console.log('  皮肤: ' + (await skin()));

    /* ④ 收在纸白：停 1.7s，末帧是浅色 */
    await clickTextSmooth(ctx, cur, '默认 · 纸白', { scope: '.skins', ms: 320, settle: 200 });
    await idleDrift(ctx, cur, 560, '.skins');
    await sleep(660);
    const final = await skin();
    console.log('  收尾皮肤: ' + final);
    if (final !== 'default') throw new Error('没有切回纸白，收尾错了: ' + final);
    results.shots.push(await shot(ctx, '14-skin-paper-final'));
    await sleep(180);

    const cast = await ctx.stopCast('../14-skin.mp4');
    results.casts.push(cast);
    cleanCastFrames(ctx);

    /* 录完补其余静帧（不占录屏时长），最后把皮肤复位 */
    results.shots.push(await shot(ctx, '14-skin-paper-final', { full: true }));
    await clickTextSmooth(ctx, cur, '庭辩现场', { scope: '.skins', ms: 240, settle: 500 });
    results.shots.push(await shot(ctx, '14-skin-chamber'));
    await clickTextSmooth(ctx, cur, '深夜电台', { scope: '.skins', ms: 240, settle: 500 });
    results.shots.push(await shot(ctx, '14-skin-radio'));
    await ctx.cdp.ev(`(()=>{localStorage.setItem('sy_skin','default');document.documentElement.removeAttribute('data-skin');return 1})()`);

    console.log('  14-skin ok: ' + cast.file + '  span=' + (cast.spanMs / 1000).toFixed(2) + 's');
  }
};
