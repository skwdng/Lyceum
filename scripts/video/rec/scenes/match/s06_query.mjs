/**
 * brief 06-query：质询 —— 我方三辩（A3）先问后答，录问答切换。
 * 标准赛制第 5 步「质询·问 · A3 · 你」起：5 我问 → 6 AI 答 → 7 AI 问 → 8 我答。
 * 质询只存在于标准赛制，所以这一段别改成 SPRINT。
 */
import { login, shot, cast, stop, endSpeech, createMatch, openMatch, state, waitStep, typedSoft, typeInPlace, hintText, curStepText, waitMyTurn } from './_lib.mjs';

const ASK = '请对方只回答是或否：你方是否承认偏远学校现在根本没有计算机师资？如果承认，必修课由谁来上，请给一个可查的口径。';
const ANSWER = '我方正面回答：师资缺口由省级统筹的教师培训来补，理由是课标统一之后培训才有规模效应。你方是否认可这个承担主体？';

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    const matchId = await createMatch(ctx, { topicId: 't22', seats: ['A3'], mode: 'FULL' });
    await openMatch(ctx, matchId, { wait: 2400 });

    // 前 4 步都是 AI（立论 A1/B1、驳立论 A2/B2），等推进到「质询·问 · A3 · 你」
    await waitMyTurn(ctx, { timeout: 150000, need: '质询' });
    console.log('  at: ' + (await curStepText(ctx)) + ' | ' + (await hintText(ctx)));
    await ctx.wait(700);

    await cast(ctx, 's06-query');
    await ctx.wait(900);
    await shot(ctx, 's06-query-turn');

    // ① 我问
    await typeInPlace(ctx, '.composer textarea', ASK, { cps: 12 });
    await ctx.wait(400);
    await shot(ctx, 's06-query-draft');
    await endSpeech(ctx);
    console.log('  q sent: ' + JSON.stringify(await state(ctx)).slice(0, 220));

    // ② AI 答（第 6 步）
    await waitStep(ctx, 6, { timeout: 30000 });
    await typedSoft(ctx);
    await ctx.wait(500);
    await shot(ctx, 's06-answer-ai');

    // ③ AI 反问（第 7 步）
    await waitStep(ctx, 7, { timeout: 30000 });
    await typedSoft(ctx);
    await ctx.wait(500);
    await shot(ctx, 's06-ai-question');
    console.log('  after ai q: ' + (await curStepText(ctx)) + ' | ' + (await hintText(ctx)));

    // ④ 我答（第 8 步）
    await waitMyTurn(ctx, { timeout: 25000, need: '质询' });
    await ctx.wait(400);
    await typeInPlace(ctx, '.composer textarea', ANSWER, { cps: 12 });
    await ctx.wait(400);
    await shot(ctx, 's06-answer-draft');
    await endSpeech(ctx);
    console.log('  a sent: ' + JSON.stringify(await state(ctx)).slice(0, 260));

    await ctx.wait(1500);
    const info = await stop(ctx, 's06-query.mp4');
    results.casts.push(info);
  }
};
