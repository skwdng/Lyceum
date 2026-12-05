/**
 * brief 09-review：复盘 —— 总分 / 五维 / 按席位 / 逐条抓漏 / 逐回合点评（滚动 9–10 秒）。
 * 用 s08 打完之后的那一场（matchId 从 match/_state.json 读）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { login, shot, cast, stop, waitFor, scrollTop, ev } from './_lib.mjs';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag }) {
    await login(ctx);
    const stFile = path.join(ctx.outDir, '..', '_state.json');
    const st = fs.existsSync(stFile) ? JSON.parse(fs.readFileSync(stFile, 'utf8')) : {};
    const matchId = flag('match', st.reviewMatchId || '');
    if (!matchId) throw new Error('没有可复盘的 matchId（先跑 s08_summary）');

    await ctx.nav('#/review?match=' + matchId, { wait: 2800 });
    await waitFor(ctx, `!!document.querySelector('.big')`, { label: 'review-render', timeout: 20000 });
    await scrollTop(ctx);
    await ctx.wait(600);
    console.log('  review head: ' + String(await ev(ctx, `(()=>{const h=document.querySelector('h1');const b=document.querySelector('.big');return (h?h.innerText:'')+' | '+(b?b.innerText:'');})()`)).replace(/\s+/g, ' '));

    await shot(ctx, 's09-review-score');
    await shot(ctx, 's09-review-full', { full: true });

    await cast(ctx, 's09-review');
    await ctx.wait(700);
    // 第一屏：总分 + 五维（假光标轻微移动，逼出持续重绘 → 帧率贴近 30fps）
    await ctx.moveTo(1180, 420);
    await ctx.wait(500);
    await shot(ctx, 's09-review-dims');
    // 往下：按席位 → 逐条抓漏 → 逐回合点评（慢慢滚，每段停一下）
    await ctx.scroll(230, { steps: 26, stepDelay: 30 });
    await ctx.wait(800);
    await shot(ctx, 's09-review-per-seat');
    await ctx.scroll(260, { steps: 26, stepDelay: 30 });
    await ctx.wait(900);
    await shot(ctx, 's09-review-flaws');
    await ctx.scroll(300, { steps: 26, stepDelay: 30 });
    await ctx.wait(900);
    await ctx.moveTo(1240, 640);
    await ctx.wait(400);
    await shot(ctx, 's09-review-sentences');
    await ctx.scroll(240, { steps: 26, stepDelay: 30 });
    await ctx.wait(800);
    await shot(ctx, 's09-review-cost');
    const info = await stop(ctx, 's09-review.mp4');
    results.casts.push(info);

    const page = await ev(ctx, `(()=>{const bd=document.body;return JSON.stringify({scrollY: Math.round(window.scrollY), h: bd.scrollHeight});})()`);
    console.log('  page: ' + page);
  }
};
