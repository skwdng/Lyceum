/**
 * brief 07-free：自由辩 —— 连续两轮快速来回（我方二辩 A2 / 三辩 A3 交替）。
 * 标准赛制第 13 步起「自由辩 · A2 · 你」；前面的环节用接口推进，不进画面。
 *
 * 注意：单人局发言要过「发言审核官」（纯规则），一段话必须有判断词
 * （我方/应当/因为/标准/口径…）且 ≥20 字，否则 409 SPEECH_REJECTED、对局卡住。
 */
import { login, shot, cast, stop, endSpeech, createMatch, openMatch, state, waitFor, typeInPlace, hintText, curStepText, myTurn, waitMyTurn, submitTurnApi, ev, waitStep, typedSoft, stepNo } from './_lib.mjs';

const POOL = {
  立论: ['我方立论只给两条判准：是否面向全体学生、是否可落地，其余争论都该回到这两条上。'],
  驳立论: ['我方回应：对方把成本当成不该做的理由，成本高只说明要先补师资，推不出不该必修。'],
  '质询·问': [
    '请对方只回答是或否：没有师资的学校，必修课时由谁来上？我方要的是一个可查的口径。',
    '请给一个数字：你方说的覆盖率是多少所学校、由谁统计？我方不接受没有口径的「在推进」。'
  ],
  '质询·答': [
    '我方正面回答：由省级统筹补师资，理由是课标统一之后培训才有规模效应。',
    '我方口径很明确：以整个区为试点单位，理由是样本可比、三年能出结论。'
  ],
  自由辩: [
    '对方一直在换判准：谈收益用效率，谈风险用安全，这两个标准互相打架。',
    '我方退一步讲：即便第一年要补贴，那也只是钱的问题，不是方向的问题。',
    '对方说可以慢慢来，但没说慢到什么时候，我方要的是阶段目标。'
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

/** 逐条打印聊天区（排障用） */
async function dumpChat(ctx, tag) {
  const d = JSON.parse(await ctx.cdp.ev(`(()=>{
    const ms=[...document.querySelectorAll('.chat .msg')];
    return JSON.stringify({ n: ms.length, rows: ms.map(m => ({
      cls: String(m.className).slice(0, 30),
      typing: !!m.querySelector('.bub-live, .bub-ghost, .pending'),
      t: m.innerText.replace(/\\s+/g,' ').slice(0, 48)
    })) });
  })()`));
  console.log(`  [chat:${tag}] n=${d.n}`);
  d.rows.forEach((r, i) => console.log(`    ${i + 1}. ${r.cls}${r.typing ? '(typing)' : ''} ${r.t}`));
  return d;
}

/** 等我方回合，并且把最后一条 AI 气泡等它打完（打不完也不卡住） */
async function waitFreshAi(ctx, { need = '自由辩', timeout = 30000 } = {}) {
  await waitMyTurn(ctx, { timeout, need });
  await typedSoft(ctx);
}

export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results }) {
    await login(ctx);
    const matchId = await createMatch(ctx, { topicId: 't22', seats: ['A2', 'A3'], mode: 'FULL' });
    await openMatch(ctx, matchId, { wait: 2400 });

    // 推进到「自由辩 · 我方回合」（前面 12 步：4 开场 + 8 质询）
    let stuckAt = '';
    for (let i = 0; i < 80; i++) {
      const cur = await curStepText(ctx);
      const mine = await myTurn(ctx);
      if (/自由辩/.test(cur) && mine) break;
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
    console.log('  at: ' + (await curStepText(ctx)) + ' | ' + (await hintText(ctx)));
    await ctx.wait(400);

    // 录：两轮快速来回（第 13 步 A2 我 → 14 B2 → 15 A3 我 → 16 B3）
    await cast(ctx, 's07-free');
    await ctx.wait(900);
    await dumpChat(ctx, 'free-start');
    const s0 = await stepNo(ctx);
    console.log('  step0=' + s0);

    const L1 = '对方把成本和可行性混在一起了：能不能落地说的是方法，该不该做才是标准，我方不接受偷换。';
    await typeInPlace(ctx, '.composer textarea', L1, { cps: 14 });
    await ctx.wait(250);
    await shot(ctx, 's07-free-draft1');
    await endSpeech(ctx, { settle: 200 });
    await waitStep(ctx, s0 + 1, { timeout: 30000 });
    await typedSoft(ctx);
    await ctx.wait(350);
    await shot(ctx, 's07-free-ai1');
    await dumpChat(ctx, 'after-L1');

    // 第二轮：自由辩轮数随机（3–6），所以只等「下一步仍是自由辩且轮到我」
    const L2 = '我方退一步：就算第一年要补贴，那也只是钱的问题，不是方向的问题。';
    await waitMyTurn(ctx, { timeout: 30000, need: '自由辩' });
    await ctx.wait(300);
    await typeInPlace(ctx, '.composer textarea', L2, { cps: 14 });
    await ctx.wait(250);
    await shot(ctx, 's07-free-draft2');
    const s1 = await stepNo(ctx);
    await endSpeech(ctx, { settle: 200 });
    await waitStep(ctx, s1 + 1, { timeout: 30000 });
    await typedSoft(ctx);
    await ctx.wait(350);
    await shot(ctx, 's07-free-ai2');
    await dumpChat(ctx, 'after-L2');
    console.log('  after: ' + JSON.stringify(await state(ctx)).slice(0, 300));

    await ctx.wait(700);
    const info = await stop(ctx, 's07-free.mp4');
    results.casts.push(info);
  }
};
