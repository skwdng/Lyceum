/**
 * brief 08-summary：总结 —— 四辩收束（我方 A4 最后一段）→ 本场结束卡片。
 * 用「己方四人」开局（一人分饰四角）：这一场同时留给 s09 复盘用（有 10 段我方发言）。
 * 前面的环节走接口推进，不进画面；录屏从 AI 四辩（B4）的总结开始。
 */
import fs from 'node:fs';
import path from 'node:path';
import { login, shot, cast, stop, endSpeech, createMatch, openMatch, state, waitFor, typeInPlace, hintText, curStepText, myTurn, waitMyTurn, submitTurnApi, ev, typedSoft } from './_lib.mjs';

const POOL = {
  立论: ['我方立论给两条判准：一是这门课是否面向全体学生，二是师资与课时能不能在现有条件下落地。选修补不齐这两条，只有必修能。'],
  驳立论: ['我方回应：对方把执行成本当成不该做的理由，这是从实然跳到应然。成本高只支持「应当先补师资」，支撑不到「不该必修」，而且对方始终没给替代路径。'],
  '质询·问': [
    '请对方只回答是或否：没有师资的学校，必修课时到底由谁来上？我方要的是一个可查的口径：谁执行、按什么标准、什么时候到位。',
    '请给一个数字：你方说的覆盖率是多少所学校、由谁统计？我方不接受没有口径的「在推进」，覆盖不到偏远学校就等于没有覆盖。'
  ],
  '质询·答': [
    '我方正面回答：师资缺口由省级统筹的教师培训来补，理由是课标统一之后培训才有规模效应，零散选修只会让资源好的学校越跑越远。',
    '我方口径很明确：以整个区为试点单位，理由是样本可比、三年能出结论。如果要更保守，也可以先选两个县，但必须有评估节点。'
  ],
  自由辩: [
    '对方一直在换判准：谈收益的时候用效率，谈风险的时候用安全，这两个标准互相打架，我方只要一条能被核查的。',
    '我方退一步讲：即便第一年要补贴，那也只是钱的问题，不是方向的问题。对方把「现在难」说成「不该做」，这一步推得太远。',
    '对方说可以慢慢来，但没说慢到什么时候，也没给任何阶段目标。没有时间表的「慢慢来」，其实就是不做。',
    '把对方逻辑推到底：如果选修已经足够，那所有基础学科都应当改成选修。对方显然不接受这个结论，所以前提不成立。'
  ]
};
const SAFE = '我方口径很清楚：这件事由省级统筹承担，理由是它本来就在职责范围之内。';
const used = {};

function dutyOf(hint) {
  const s = String(hint || '');
  if (s.includes('质询·问')) return '质询·问';
  if (s.includes('质询·答')) return '质询·答';
  if (s.includes('驳立论')) return '驳立论';
  if (s.includes('立论')) return '立论';
  return '自由辩';
}
function nextLine(duty) {
  const arr = POOL[duty] || POOL['自由辩'];
  const i = used[duty] || 0;
  used[duty] = i + 1;
  return arr[Math.min(i, arr.length - 1)];
}

const SUMMARY =
  '最后收一下：我方守住两条，面向全体、可以落地。对方三个论点始终没有落到师资、课时、覆盖率这三件事上，' +
  '所以对方证明的是「现在难」，不是我方「不该做」。按我方判准，这道题应当判正方。';

/** 等聊天区所有气泡把打字机走完（结束卡片依赖这个状态） */
async function waitNoTyping(ctx, { timeout = 60000 } = {}) {
  try {
    await waitFor(ctx, `document.querySelectorAll('.chat .msg .bub-live, .chat .msg .bub-ghost, .chat .msg .pending').length === 0`,
      { timeout, interval: 250, label: 'no-typing' });
  } catch (e) {
    console.log('  (仍有气泡在打字，继续)');
  }
}

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    const matchId = await createMatch(ctx, { topicId: 't22', seats: ['A1', 'A2', 'A3', 'A4'], mode: 'FULL' });
    await openMatch(ctx, matchId, { wait: 2400 });

    // 推进到 AI 四辩的总结（B4，倒数第二步）
    let atSummary = false;
    let stuckAt = '';
    for (let i = 0; i < 90; i++) {
      const cur = await curStepText(ctx);
      const mine = await myTurn(ctx);
      if (/总结/.test(cur)) { atSummary = !mine; break; }
      if (mine) {
        const duty = dutyOf(await hintText(ctx));
        let r = await submitTurnApi(ctx, matchId, nextLine(duty));
        if (!/^200/.test(r)) {
          console.log(`  [${cur}] rejected -> retry safe (${String(r).slice(0, 40)})`);
          r = await submitTurnApi(ctx, matchId, SAFE);
        }
        console.log(`  [${cur}] api -> ${String(r).slice(0, 50)}`);
        if (!/^200/.test(r) && stuckAt === cur) throw new Error('推进失败，卡在 ' + cur + ': ' + r);
        stuckAt = /^200/.test(r) ? '' : cur;
      }
      await ctx.wait(650);
    }
    console.log('  at: ' + (await curStepText(ctx)) + ' | ' + (await hintText(ctx)) + ' atSummary=' + atSummary);
    await ctx.wait(300);

    // 关键：结束卡片要等「所有气泡都打完」才弹（finishPending 由 hasTyping 决定）。
    // 前面 17 步是接口推进的，可能还有气泡在排队打字 —— 先把打字机等干净（不进画面），再开录。
    if (atSummary) await typedSoft(ctx, { timeout: 25000 });
    await waitNoTyping(ctx, { timeout: 90000 });
    await waitMyTurn(ctx, { timeout: 25000, need: '总结' });

    // 录：AI 四辩总结 → 我方总结 → 结束卡片
    await cast(ctx, 's08-summary');
    await ctx.wait(800);
    await shot(ctx, 's08-summary-ai');
    await ctx.wait(400);
    await typeInPlace(ctx, '.composer textarea', SUMMARY, { cps: 11 });
    await ctx.wait(400);
    await shot(ctx, 's08-summary-draft');
    await endSpeech(ctx);

    // 结束卡片（等最后一句打完再弹；偶发「打字机状态没清空」会把卡片挂住，重进一次本页即可）
    try {
      await waitFor(ctx, `!!document.querySelector('.finish-card')`, { label: 'finish-card', timeout: 14000 });
    } catch (e) {
      const st = await state(ctx);
      console.log('  card 没弹，state: ' + JSON.stringify(st).slice(0, 400));
      if (!/FINISHED|ABANDONED/.test(String(st.head))) throw e;
      await ctx.nav('#/match?match=' + matchId, { wait: 2600 });
      await waitFor(ctx, `!!document.querySelector('.finish-card')`, { label: 'finish-card-reload', timeout: 20000 });
    }
    await ctx.wait(1600);
    await shot(ctx, 's08-finish-card');
    await shot(ctx, 's08-finish-card-full', { full: true });
    console.log('  finished: ' + JSON.stringify(await state(ctx)).slice(0, 320));

    await ctx.wait(1200);
    const info = await stop(ctx, 's08-summary.mp4');
    results.casts.push(info);

    // 留给 s09：这一场的 matchId
    const st = path.join(ctx.outDir, '..', '_state.json');
    fs.writeFileSync(st, JSON.stringify({ reviewMatchId: matchId, at: new Date().toISOString() }, null, 2), 'utf8');
    console.log('  state -> ' + st);
  }
};
