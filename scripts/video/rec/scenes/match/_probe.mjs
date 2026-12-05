/**
 * _probe：写正式场景前的侦察。注册+登录 → 造一场 solo → dump 对局页 DOM → 截图。
 * 只用于记录选择器，不进交付。
 */
export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag }) {
    const account = flag('account', 'recmatch' + Math.floor(Math.random() * 900 + 100));
    const password = 'Rec123456';
    const phone = '139' + String(Math.floor(Math.random() * 90000000 + 10000000));

    await ctx.nav('#/login', { wait: 1400 });
    console.log('  reg ->', await ctx.apiPost('/api/auth/register', { account, password, phone }));
    const login = await ctx.login(account, password);
    console.log('  login ->', JSON.stringify(login));
    if (!login.ok) throw new Error('登录失败');

    const seats = (flag('seats', 'A1') || 'A1').split(',');
    const mode = flag('mode', 'SPRINT');
    const created = await ctx.apiPost('/api/matches', { topicId: flag('topic', 't4'), seats, mode, pace: 'normal', difficulty: 'pro', tier: 'PRO', kind: 'solo' });
    console.log('  create ->', created);
    const m = /"matchId":"([^"]+)"/.exec(String(created));
    if (!m) throw new Error('开局失败: ' + created);
    const matchId = m[1];

    await ctx.nav('#/match?match=' + matchId, { wait: 2600 });
    results.shots.push(await ctx.shot('p1-match-enter'));

    const dump = async (tag) => {
      const d = JSON.parse(await ctx.cdp.ev(`(()=>{
        const vis = el => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
          return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none'; };
        const grab = sel => [...document.querySelectorAll(sel)].filter(vis).slice(0, 80).map(el => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 60),
                   text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 46),
                   ph: el.getAttribute('placeholder') || '', dis: !!el.disabled,
                   x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        });
        return JSON.stringify({
          url: location.href, hash: location.hash,
          hint: (document.querySelector('.composer .hint') || {}).innerText || '',
          head: (document.querySelector('.mv-head') || {}).innerText || '',
          stepTag: [...document.querySelectorAll('.tag.mono')].map(x => x.innerText),
          msgs: [...document.querySelectorAll('.chat .msg')].map(x => x.innerText.replace(/\\s+/g, ' ').slice(0, 120)),
          buttons: grab('button, [role=button], .btn'),
          inputs: grab('input, textarea'),
          steps: [...document.querySelectorAll('.right-col .steps .st')].map(x => (x.className.includes('cur') ? '> ' : '  ') + x.innerText.replace(/\\s+/g, ' ')),
          seatsStrip: [...document.querySelectorAll('.strip .sp')].map(x => (x.className.includes('cur') ? '> ' : '  ') + x.innerText.replace(/\\s+/g, ' '))
        });
      })()`));
      console.log(`  [${tag}] url=${d.url}`);
      console.log(`  [${tag}] head=${d.head.replace(/\n/g, ' | ')}`);
      console.log(`  [${tag}] hint=${d.hint.replace(/\n/g, ' | ')}  stepTag=${JSON.stringify(d.stepTag)}`);
      console.log(`  [${tag}] steps=` + d.steps.join(' / '));
      console.log(`  [${tag}] strip=` + d.seatsStrip.join(' / '));
      d.buttons.forEach((b) => console.log(`    <${b.tag}> "${b.text}" .${b.cls} @${b.x},${b.y}${b.dis ? ' [disabled]' : ''}`));
      d.inputs.forEach((b) => console.log(`    [in] ph="${b.ph}" .${b.cls} dis=${b.dis}`));
      d.msgs.forEach((x) => console.log(`    msg: ${x}`));
      return d;
    };

    await dump('enter');

    if (seats.join() === 'A1') {
      // 轮到我：直接写一小段，看看提交后 AI 多久接话
      const ta = 'textarea[placeholder^="写下这一段"]';
      await ctx.type(ta, '我方认为期末考试应当取消，因为它考的是记忆速度而不是真实能力。', { cps: 16 });
      await ctx.clickSel('.act-end', { settle: 400 });
      await ctx.wait(500);
      const hasConfirm = await ctx.cdp.ev(`!!document.querySelector('.check-panel')`);
      console.log('  confirm panel? ' + hasConfirm);
      if (hasConfirm) await ctx.clickText('确认结束', { settle: 400 });
      for (let i = 0; i < 8; i++) {
        await ctx.wait(2000);
        const d = await dump('t+' + (i + 1) * 2 + 's');
        if (d.msgs.length >= 2) break;
      }
    } else {
      await ctx.wait(14000);
      await dump('after-ai');
    }
    results.shots.push(await ctx.shot('p2-after'));
    console.log('  matchId=' + matchId + ' account=' + account);
  }
};
