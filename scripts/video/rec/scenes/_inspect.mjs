/**
 * _inspect 场景：把某个页面的可交互元素 dump 出来，供写场景时挑选择器。
 *   node run.mjs _inspect --path=%23/solo [--account=...] [--password=...] [--login=1]
 * 产物：<out>/_inspect/<slug>.png + <out>/_inspect/<slug>.json
 */
export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag, has }) {
    const p = flag('path', '#/me');
    const slug = p.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'root';

    if (has('login') || flag('account', '')) {
      const account = flag('account', 'recprobe6233');
      const password = flag('password', 'Rec123456');
      await ctx.nav('#/login', { wait: 1200 });
      const r = await ctx.login(account, password);
      console.log('  login ->', JSON.stringify(r));
    }
    await ctx.nav(p, { wait: 2200 });

    const dump = await ctx.cdp.ev(`(()=>{
      const vis = el => { const r=el.getBoundingClientRect(); const st=getComputedStyle(el);
        return r.width>2 && r.height>2 && st.visibility!=='hidden' && st.display!=='none' && r.top < innerHeight*1.2; };
      const grab = sel => [...document.querySelectorAll(sel)].filter(vis).slice(0,60).map(el=>{
        const r=el.getBoundingClientRect();
        return { tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0,70),
                 text: (el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,50),
                 ph: el.getAttribute('placeholder')||'', x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) };
      });
      return JSON.stringify({
        url: location.href,
        title: document.title,
        buttons: grab('button, [role=button], .btn, a'),
        inputs: grab('input, textarea'),
        heads: grab('h1,h2,h3,.card,section').slice(0,25),
        scrollHeight: document.documentElement.scrollHeight,
        viewport: [innerWidth, innerHeight]
      });
    })()`);
    const data = JSON.parse(dump);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = path.join(ctx.outDir, '_inspect');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, slug + '.json'), JSON.stringify(data, null, 2), 'utf8');
    results.shots.push(await ctx.shot(path.join('_inspect', slug)));

    console.log(`  ${p}  scrollH=${data.scrollHeight}  buttons=${data.buttons.length}  inputs=${data.inputs.length}`);
    for (const b of data.buttons.slice(0, 24)) console.log(`    <${b.tag}> "${b.text}"  .${b.cls}  @${b.x},${b.y}`);
    for (const b of data.inputs) console.log(`    [input] ph="${b.ph}" .${b.cls}`);
  }
};
