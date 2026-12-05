/**
 * brief 05-rebut：驳立论 —— 听完 AI 一辩的立论，我方二辩（A2）写一段反驳，AI 再回一段。
 * 标准赛制第 3 步「驳立论 · A2 · 你」；第 4 步是反方二辩（B2）的接话。
 */
import { login, shot, cast, stop, endSpeech, createMatch, openMatch, state, waitStep, typedSoft, typeInPlace, waitMyTurn } from './_lib.mjs';

const REBUT = {
  cost: '我方回应：对方把执行成本当成了不该做的理由，这是从实然跳到应然。成本高只支持「应当先补师资」，支撑不到「不该必修」；而且对方没给替代路径，选修到底怎么覆盖全体，请给一个可核查的口径。',
  std: '我方回应：对方说我方判准太宽，可对方自己也没给判准。我方只守两条：是否面向全体、是否可落地，这两条都能被核查；对方说的「可行性不足」连一个数字都没有，这不算反驳。',
  other: '我方回应：对方刚才那段绕开了最要命的一点——选修的覆盖率。我方要的答案很简单：没有师资的学校由谁补、到什么时间补完，这两问对方都没有回答，论证就是不完整的。'
};

function pickRebut(aiText) {
  const t = String(aiText || '');
  if (/成本|执行|预算|垫付|承担/.test(t)) return { key: 'cost', text: REBUT.cost };
  if (/判准|标准|口径|可检验/.test(t)) return { key: 'std', text: REBUT.std };
  return { key: 'other', text: REBUT.other };
}

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    const matchId = await createMatch(ctx, { topicId: 't22', seats: ['A2'], mode: 'FULL' });
    await openMatch(ctx, matchId, { wait: 2400 });
    console.log('  enter: ' + JSON.stringify(await state(ctx)).slice(0, 200));

    // 等 AI 一辩（A1）说完、二辩（B1）接话：从 B1 开口开始录
    await waitStep(ctx, 2, { timeout: 30000 });
    await cast(ctx, 's05-rebut');
    await typedSoft(ctx);
    await ctx.wait(500);
    await shot(ctx, 's05-ai-speech');

    const aiText = await ctx.cdp.ev(`(()=>{const m=[...document.querySelectorAll('.chat .msg')];const a=m.filter(x=>!x.className.includes('me'));return a.length? a[a.length-1].innerText : '';})()`);
    const rebut = pickRebut(aiText);
    console.log('  ai: ' + String(aiText).replace(/\s+/g, ' ').slice(0, 160));
    console.log('  rebut type=' + rebut.key);

    // 轮到我：逐字写反驳
    await waitMyTurn(ctx, { timeout: 25000 });
    await typeInPlace(ctx, '.composer textarea', rebut.text, { cps: 12 });
    await ctx.wait(400);
    await shot(ctx, 's05-my-draft');

    await endSpeech(ctx);
    // AI 再回一段（第 4 步 B2）
    await waitStep(ctx, 4, { timeout: 30000 });
    await typedSoft(ctx);
    await ctx.wait(600);
    await shot(ctx, 's05-ai-after');
    console.log('  after: ' + JSON.stringify(await state(ctx)).slice(0, 320));

    await ctx.wait(600);
    const info = await stop(ctx, 's05-rebut.mp4');
    results.casts.push(info);
  }
};
