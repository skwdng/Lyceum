/**
 * brief 02-topic：题库滑动 + 选题（教育分类 → 滚动题库 → hover 题卡 → 点「开练 →」）
 * 录 ~7 秒；另出题库全量 / 筛选后两张 1920×1080 + 两张整页图。
 */
import { login, waitFor, hoverEl, clickTextInPlace, shot, cast, stop, state } from './_lib.mjs';

const TOPIC_KW = '编程';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    await ctx.nav('#/solo', { wait: 2400 });
    await waitFor(ctx, `document.querySelectorAll('.tcard').length > 3`, { label: 'topic-grid' });
    console.log('  topics=' + (await ctx.cdp.ev(`document.querySelectorAll('.tcard').length`)));

    // ① 题库全量（视口 + 整页）
    await shot(ctx, 's02-topics-all');
    await shot(ctx, 's02-topics-all-full', { full: true });

    // ② 切「教育」分类
    await clickTextInPlace(ctx, '.chip', '教育', { settle: 900 });
    console.log('  filtered=' + (await ctx.cdp.ev(`document.querySelectorAll('.tcard').length`)));
    await shot(ctx, 's02-filtered-edu');
    await shot(ctx, 's02-filtered-edu-full', { full: true });

    // ③ 录屏：滚动题库 → hover 题卡 → 点「开练 →」
    await cast(ctx, 's02-topic');
    await ctx.wait(600);
    await ctx.scroll(320, { steps: 12, stepDelay: 55 });
    await ctx.wait(500);
    await ctx.scroll(-260, { steps: 10, stepDelay: 55 });
    await ctx.wait(700);

    // hover 目标题卡（编程必修），让卡片浮起
    const card = await ctx.cdp.ev(`(()=>{
      const el = [...document.querySelectorAll('.tcard')].find(x => x.textContent.includes(${JSON.stringify(TOPIC_KW)}));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height * 0.35, title: el.querySelector('.tcard-title')?.textContent || '' };
    })()`);
    if (!card) throw new Error('找不到目标题卡');
    console.log('  hover card: ' + card.title);
    await ctx.moveTo(card.x - 70, card.y - 26);
    await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: card.x - 70, y: card.y - 26 });
    await ctx.wait(520);
    await ctx.moveTo(card.x + 8, card.y + 16);
    await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: card.x + 8, y: card.y + 16 });
    await ctx.wait(1000);

    // 点这张卡上的「开练 →」
    const goHit = await ctx.cdp.ev(`(()=>{
      const el = [...document.querySelectorAll('.tcard')].find(x => x.textContent.includes(${JSON.stringify(TOPIC_KW)}));
      const go = el && el.querySelector('.go');
      if (!go) return null;
      const r = go.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    if (!goHit) throw new Error('找不到「开练 →」');
    await ctx.clickAt(goHit.x, goHit.y);
    await ctx.wait(1200);
    console.log('  选座面板打开? ' + (await ctx.cdp.ev(`!!document.querySelector('div.panel.seat-panel')`)));
    await ctx.wait(800);
    const info = await stop(ctx, 's02-topic.mp4');
    results.casts.push(info);
    console.log('  state=' + JSON.stringify(await state(ctx)).slice(0, 160));
  }
};
