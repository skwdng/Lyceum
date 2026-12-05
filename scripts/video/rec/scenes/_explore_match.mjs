/**
 * _explore_match：走一遍「选题 → 选座 → 开局 → 对局首屏」，把每步 DOM 和截图留下来。
 * 写正式场景前用它挑选择器。不录屏。
 *   node run.mjs _explore_match --account=recprobe6233
 */
export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag }) {
    const account = flag('account', 'recprobe6233');
    const password = flag('password', 'Rec123456');

    await ctx.nav('#/login', { wait: 1200 });
    const login = await ctx.login(account, password);
    if (!login.ok) throw new Error('登录失败');
    await ctx.nav('#/solo', { wait: 1800 });
    results.shots.push(await ctx.shot('e1-topic'));

    // 选分类
    await ctx.clickText('科技', { exact: false, settle: 900 });
    results.shots.push(await ctx.shot('e2-filtered'));

    // 点题卡上的「开练 →」打开选座面板（第 2 个命中＝第二张卡）
    const hit = await ctx.clickText('开练', { nth: 1, settle: 1400 });
    console.log('  clicked 开练 -> ' + JSON.stringify(hit));
    results.shots.push(await ctx.shot('e3-seat'));
    const seatDump = await ctx.cdp.ev(`(()=>{
      const vis = el=>{const r=el.getBoundingClientRect();return r.width>2&&r.height>2};
      const btns=[...document.querySelectorAll('button,[role=button],.seat,.seat-item,li,div[class*=seat]')].filter(vis).slice(0,60).map(el=>{
        const r=el.getBoundingClientRect();
        return (el.tagName.toLowerCase())+'['+(el.className||'')+']'+(el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,30)+'@'+Math.round(r.x)+','+Math.round(r.y);
      });
      return btns.join('\\n');
    })()`);
    console.log('  panel candidates:\n' + String(seatDump).split('\n').slice(0, 40).map((s) => '    ' + s).join('\n'));

    // 选 A1（正方一辩）
    await ctx.clickSel('.seat', { settle: 700 });
    console.log('  picked seat A1, hash=' + (await ctx.cdp.ev('location.hash')));
    results.shots.push(await ctx.shot('e4-seat-picked'));

    // 开始
    for (const t of ['进入对局', '开始对局', '开始']) {
      try { await ctx.clickText(t, { exact: false, settle: 600 }); console.log('  clicked -> ' + t); break; } catch {}
    }
    await ctx.wait(3000);
    results.shots.push(await ctx.shot('e5-match'));
    console.log('  url -> ' + (await ctx.cdp.ev('location.href')));

    const dump = await ctx.cdp.ev(`(()=>{
      const grab = sel => [...document.querySelectorAll(sel)].filter(el=>{const r=el.getBoundingClientRect();return r.width>2&&r.height>2}).slice(0,50).map(el=>{
        const r=el.getBoundingClientRect();
        return {tag:el.tagName.toLowerCase(), cls:String(el.className).slice(0,60), text:(el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,45), ph:el.getAttribute('placeholder')||'', x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};
      });
      return JSON.stringify({ url: location.href, buttons: grab('button,[role=button],.btn,a'), inputs: grab('input,textarea') });
    })()`);
    const d = JSON.parse(dump);
    console.log('  MATCH url=' + d.url);
    for (const b of d.buttons) console.log(`    <${b.tag}> "${b.text}" .${b.cls} @${b.x},${b.y}`);
    for (const b of d.inputs) console.log(`    [input] ph="${b.ph}" .${b.cls} @${b.x},${b.y}`);

    // 等 AI 首个回合，看看打字机
    await ctx.wait(9000);
    results.shots.push(await ctx.shot('e6-after-ai'));
  }
};
