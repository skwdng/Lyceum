/**
 * probe 场景：台架自检。登录 → 首页截图 → 录 5 秒 → 出一段 mp4。
 * 目的只有一个：证明 Chrome/CDP/录屏/ffmpeg 这条链在当前机器上通。
 */
export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag }) {
    const account = flag('account', 'recprobe' + Math.floor(Math.random() * 9000 + 1000));
    const password = flag('password', 'Rec123456');
    const phone = flag('phone', '139' + String(Math.floor(Math.random() * 90000000 + 10000000)));

    // 先注册（已存在则忽略），再登录
    await ctx.nav('#/login', { wait: 1200 });
    console.log('  register ->', await ctx.apiPost('/api/auth/register', { account, password, phone }));
    const login = await ctx.login(account, password);
    console.log('  login ->', JSON.stringify(login));
    if (!login.ok) throw new Error('登录失败');

    await ctx.nav('#/me', { wait: 1600 });
    results.shots.push(await ctx.shot('01-home'));

    await ctx.startCast('probe-cast');
    await ctx.wait(1200);
    await ctx.clickText('单人辩论', { settle: 1500 });
    await ctx.wait(1200);
    results.shots.push(await ctx.shot('02-after-click'));
    await ctx.wait(1000);
    const cast = await ctx.stopCast('probe.mp4');
    results.casts.push(cast);

    console.log('  ctx url ->', await ctx.cdp.ev('location.href'));
  }
};
