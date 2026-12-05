/**
 * brief 03-seat：入座 —— 选座面板打开 → 逐个 hover A1..A4 → 点「只练二辩」预设 → 点回「正方二辩」→ 进入对局
 * 录 ~10 秒；截图：面板全貌、预设选中态、手选后的选中态。
 */
import { login, waitFor, shot, cast, stop, state } from './_lib.mjs';

const TOPIC_KW = '编程';

/** 席位矩形（按 .seat 里的 .k 文本找） */
const seatRect = (k) => `(()=>{
  const el = [...document.querySelectorAll('div.panel.seat-panel .seat')].find(x => (x.querySelector('.k')||{}).textContent === ${JSON.stringify(k)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, on: String(el.className).includes('on') };
})()`;

async function pointSeat(ctx, k, { click = false } = {}) {
  const r = await ctx.cdp.ev(seatRect(k));
  if (!r) throw new Error('找不到席位 ' + k);
  await ctx.moveTo(r.x, r.y);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  await ctx.wait(260);
  if (click) {
    await ctx.clickAt(r.x, r.y);
    await ctx.wait(320);
  }
}

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag }) {
    await login(ctx);
    await ctx.nav('#/solo', { wait: 2400 });
    await waitFor(ctx, `document.querySelectorAll('.tcard').length > 3`, { label: 'topic-grid' });

    // 打开选座面板：点「编程必修」那张卡（点卡片任意位置都会开面板）
    const card = await ctx.cdp.ev(`(()=>{
      const el = [...document.querySelectorAll('.tcard')].find(x => x.textContent.includes(${JSON.stringify(TOPIC_KW)}));
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height * 0.4 };
    })()`);
    if (!card) throw new Error('找不到目标题卡');
    await ctx.clickAt(card.x, card.y);
    await waitFor(ctx, `!!document.querySelector('div.panel.seat-panel')`, { label: 'seat-panel' });
    await ctx.wait(700);

    const dump = await ctx.cdp.ev(`(()=>{
      const p = document.querySelector('div.panel.seat-panel');
      const t = el => el ? (el.innerText || '').replace(/\\s+/g,' ').trim() : '';
      return JSON.stringify({
        title: t(p.querySelector('h2, b')),
        seats: [...p.querySelectorAll('.seat')].map(x => t(x) + (String(x.className).includes('on') ? ' [on]' : '')),
        presets: [...p.querySelectorAll('.preset')].map(x => t(x) + (String(x.className).includes('on') ? ' [on]' : '')),
        sum: t(p.querySelector('.sum')),
        buttons: [...p.querySelectorAll('button')].map(x => t(x)).filter(Boolean)
      });
    })()`);
    console.log('  panel: ' + dump);

    // ① 面板全貌（视口 + 整页）
    await shot(ctx, 's03-seat-panel');
    await shot(ctx, 's03-seat-panel-full', { full: true });

    await cast(ctx, 's03-seat');

    // ② 逐个 hover A1..A4
    for (const k of ['A1', 'A2', 'A3', 'A4']) await pointSeat(ctx, k);
    await ctx.wait(300);

    // ③ 点预设「只练二辩」→ A2 高亮
    const preset = await ctx.cdp.ev(`(()=>{
      const el = [...document.querySelectorAll('div.panel.seat-panel .preset')].find(x => (x.textContent||'').trim().startsWith('只练二辩'));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width/2, y: r.y + r.height/2 };
    })()`);
    if (!preset) throw new Error('找不到「只练二辩」预设');
    await ctx.clickAt(preset.x, preset.y);
    await ctx.wait(700);
    console.log('  after preset: ' + (await ctx.cdp.ev(`document.querySelectorAll('div.panel.seat-panel .seat.on').length`)));
    await shot(ctx, 's03-seat-preset');

    // ④ 手点回「正方二辩」：先点 A1 加进来，再点一次 A1 去掉，最终只剩 正方二辩(A2)
    await pointSeat(ctx, 'A1', { click: true });
    await ctx.wait(500);
    await pointSeat(ctx, 'A1', { click: true });
    await ctx.wait(700);
    const picked = await ctx.cdp.ev(`(()=>{
      const on = [...document.querySelectorAll('div.panel.seat-panel .seat.on')].map(x => ((x.querySelector('.k')||{}).textContent + ' ' + (x.querySelector('.r')||{}).textContent));
      const btn = document.querySelector('div.panel.seat-panel .btn.primary');
      return JSON.stringify({ on, enter: btn ? btn.textContent.trim() : '', disabled: btn ? btn.disabled : null });
    })()`);
    console.log('  picked: ' + picked);
    await shot(ctx, 's03-seat-picked');

    // ⑤ 进入对局
    await ctx.wait(400);
    const enter = await ctx.cdp.ev(`(()=>{
      const el = [...document.querySelectorAll('div.panel.seat-panel button')].find(x => (x.textContent||'').includes('进入对局'));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width/2, y: r.y + r.height/2 };
    })()`);
    if (!enter) throw new Error('找不到「进入对局」');
    await ctx.clickAt(enter.x, enter.y);
    await ctx.wait(2200);
    console.log('  after enter hash=' + (await ctx.cdp.ev('location.hash')));
    await ctx.wait(900);

    const info = await stop(ctx, 's03-seat.mp4');
    results.casts.push(info);
    const st = await state(ctx);
    console.log('  state=' + JSON.stringify(st).slice(0, 240));
  }
};
