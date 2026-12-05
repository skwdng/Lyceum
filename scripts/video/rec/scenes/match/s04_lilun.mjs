/**
 * brief 04-speech：立论 —— 进入对局 → 逐字打 110 余字立论（cps 11）→ 结束发言 → AI 接话
 * 标准赛制第 1 步「立论 · A1 · 你」，所以不存在 AI 开场白，第一句就是我方立论。
 * 全程用 typeInPlace：禁止 scrollIntoView，否则标题栏/席位条会被滚出画面。
 */
import { login, shot, cast, stop, endSpeech, createMatch, openMatch, state, typeInPlace, waitStep, typedSoft } from './_lib.mjs';

const DRAFT =
  '我方认为中小学应当把编程列为必修。第一，判准只看一条：它是否面向全体学生——选修只覆盖资源好的学校，必修才有统一课时和师资。' +
  '第二，编程训练的是把问题拆开的能力，这门能力对文科生同样成立。所以我方主张必修，并要求把课时与师资一并写进课标。';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    const matchId = await createMatch(ctx, { topicId: 't22', seats: ['A1'], mode: 'FULL' });
    await openMatch(ctx, matchId, { wait: 2400 });
    console.log('  enter: ' + JSON.stringify(await state(ctx)).slice(0, 220));

    await cast(ctx, 's04-lilun');
    await ctx.wait(1400);

    // 逐字打立论（真 keydown/char，cps 11 ≈ 12 秒）
    const typing = (async () => { await typeInPlace(ctx, '.composer textarea', DRAFT, { cps: 11 }); })();
    await ctx.wait(4600);
    await shot(ctx, 's04-lilun-typing');
    await typing;
    await ctx.wait(600);
    await shot(ctx, 's04-lilun-draft');
    console.log('  draft len=' + (await ctx.cdp.ev(`document.querySelector('.composer textarea').value.length`)));

    // 结束发言 → 二次确认
    await endSpeech(ctx);
    console.log('  after submit: ' + JSON.stringify(await state(ctx)).slice(0, 220));

    // AI 接话：先截「空气泡/思考中」，再等整段打完
    await waitStep(ctx, 2, { timeout: 25000 });
    await ctx.wait(700);
    await shot(ctx, 's04-lilun-ai-pending');
    await typedSoft(ctx);
    await ctx.wait(900);
    await shot(ctx, 's04-lilun-ai-reply');
    console.log('  after ai: ' + JSON.stringify(await state(ctx)).slice(0, 320));

    await ctx.wait(700);
    const info = await stop(ctx, 's04-lilun.mp4');
    results.casts.push(info);
  }
};
