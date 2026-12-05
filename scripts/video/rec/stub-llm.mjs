/**
 * 本地桩模型（OpenAI 兼容），只服务于「录屏素材」这一个用途。
 *
 * 为什么需要它：smoke profile 关掉 LLM 时，AI 发言走模板、status=TEMPLATE，
 * 界面上每条 AI 气泡都会挂一个「离线草稿」标签——录进宣传片等于自曝在离线状态。
 * 线上 demo 账号余额只有 0.40 元（一局估算 0.57 元），跑不动真模型。
 * 所以录制时挂这个桩：UI/节奏/赛制全是真实的，只有模型输出是本地下发的。
 *
 * **它产出的不是 DeepSeek 输出**，素材 manifest 与 docs 里必须如实标注。
 *
 *   node scripts/video/rec/stub-llm.mjs --port=18191
 *   java -jar server/target/siyige-backend-0.1.0.jar --server.port=18091 \
 *     --spring.profiles.active=smoke \
 *     --siyige.llm.speech-enabled=true --siyige.llm.api-key=stub \
 *     --siyige.llm.base-url=http://127.0.0.1:18191/v1 --siyige.llm.model=stub
 *
 * 语料按「立场 × 环节」分：正方（A 席位）主张应当，反方（B 席位）主张不应当；
 * 句子刻意不绑定具体辩题（说「这项安排」「对方方案」），换题也能用。
 */
import http from 'node:http';

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};
const PORT = Number(arg('port', 18191));

const CORPUS = {
  pro: {
    opening: [
      '我方主张应当，先立判准：只看两条——是否面向全体、是否在现有条件下可落地。两条都成立，我方立场就成立。',
      '开宗明义：我方框架先界定概念，再给判准，最后用判准筛对方每一条论据。对方若守不住这两条，立场就不成立。',
      '我方判断标准很干脆：不看这件事有没有用，而看它是不是人人需要、且制度上办得到。这两条我方守得住。',
    ],
    rebut: [
      '对方把「部分人做得到」当成「全体都有保障」，这一步是跳的：方案覆盖不到的人，在对方的逻辑里没有位置。',
      '我先接住对方一半：它指出的成本问题是真的。但成本高推出的是「要调整资源」，推不出「不应当」。',
      '对方一直在讲意愿，我方讲的是保障。意愿解决「有人会做」，保障解决「人人都做得到」，两者不能互换。',
    ],
    queryQ: [
      '请对方正面回答：你说的覆盖全体，按什么口径统计？是人数，还是开设的单位数？',
      '如果条件最差的那部分学校办不到，对方的方案还成立吗？请给一个可核查的办法。',
      '对方刚才说成本可控，可控到什么程度？谁核算、什么时候出结果？',
    ],
    queryA: [
      '我方的口径是全体：按应覆盖的人数算，不按实际参与的人数算。这个口径写在方案里，不需要另设统计。',
      '条件最差的学校正是我方主张的理由——只有统一安排才有统一保障，靠自愿只会让资源好的先跑。',
      '成本我方认一半：确实要投入。但投入的规模可以分阶段核算，这属于执行问题，不影响方向。',
    ],
    free: [
      '对方三个论点都停在原则层面：覆盖没有、主体没有、时间表没有。按判准走，一条都过不了。',
      '把对方的逻辑推到底：如果自愿就够，那所有基础安排都能改成自愿。对方显然不能接受这个结论。',
      '我方退一步也成立：即便承认对方说的部分有效，它覆盖的仍是一部分，推不到全体。',
    ],
    summary: [
      '整场只剩一个分歧：是不是要有人对「全覆盖」负责。按我方两条判准，我方成立，请评委按这两条打分。',
      '收束一下：对方的方案缺覆盖率、缺执行主体、缺时间表，三个缺口都还在。',
      '最后一句：这不是要不要做之争，而是谁保证人人都做到之争。答案只能是有约束的统一安排。',
    ],
  },
  con: {
    opening: [
      '我方主张不应当，先立判准：一是是否真的解决问题，二是代价是否可承受。对方两条都过不去。',
      '开宗明义：对方把手段当成了目的。真正的分歧在「有没有更省的做法」，而不是「这件事重不重要」。',
      '我方判准只有一条：能不能在不牺牲其他部分的前提下达成目标。对方给不出这个证明。',
    ],
    rebut: [
      '对方用「人人需要」来论证「必须统一安排」，这是把需要直接等同于手段，中间那一步没有论证。',
      '对方说成本可以分阶段核算——那恰恰说明它自己也没算清。一个算不清的投入，不该被推成统一安排。',
      '对方举的正面例子都来自条件好的地方。这些地方本来就能自己做到，不需要额外约束；需要约束的地方，约束也未必办得到。',
    ],
    queryQ: [
      '请对方给出一个可核查的口径：你说的「解决问题」，用什么指标衡量？什么时候能看到？',
      '如果统一安排之后效果没有改善，对方准备怎么收回？请给一个退出机制。',
      '对方说代价可承受，请把代价列出来：哪几项被挤掉，由谁承担？',
    ],
    queryA: [
      '我方的替代方案是分层推进：先把条件好的做起来，再看效果决定要不要扩大。这比一刀切更可核查。',
      '退出机制我方有：按年度评估，达不到指标的调整或撤回。对方没有这一条。',
      '被挤掉的部分我方不回避：就是其他安排的课时与经费，所以我方主张先试点、再推开。',
    ],
    free: [
      '对方的三个论点都建立在一个没被证明的前提上：统一安排一定能落地。前提没证成，论证就不成立。',
      '我方退一步也成立：即便统一安排有效，它也只在条件具备的地方有效，推不到「应当普遍推行」。',
      '回到判准：是否真解决问题、代价是否可承受。对方两条都停在「应该会」，没有一条落到「确实能」。',
    ],
    summary: [
      '这场真正的分歧是：要不要为一个没被证明的手段付出确定的代价。我方认为不应当，请评委按判准打分。',
      '收束：对方没有给出指标、没有给出退出机制、没有列出代价。三条缺口在，我方立场就站得住。',
      '最后一句：方向对不等于手段对。我方反对的从来不是目标，而是这条不肯被检验的路径。',
    ],
  },
  any: {
    queryQ: ['请对方把口径说清楚：按什么标准、由谁执行、什么时候生效？'],
    queryA: ['我方口径已经说清：按应覆盖范围算，不按实际参与算。'],
  },
};

/** 从 prompt 里取「当前环节」与「身份（正方/反方）」 */
function parsePrompt(system, user) {
  const all = (system || '') + '\n' + (user || '');
  const segRaw = (all.match(/当前环节】\s*([^\n]+)/) || all.match(/当前环节：\s*([^\n]+)/) || [])[1] || '';
  const seg = segRaw.trim();
  const identity = (all.match(/身份】\s*([^\n（(]+)/) || [])[1] || '';
  const side = /反方/.test(identity) ? 'con' : /正方/.test(identity) ? 'pro' : 'pro';
  const seat = (all.match(/（([AB][1-4])）/) || all.match(/\(([AB][1-4])\)/) || [])[1] || '';

  let cat = 'opening';
  if (/质询/.test(seg)) cat = /答/.test(seg) ? 'queryA' : 'queryQ';
  else if (/自由辩/.test(seg)) cat = 'free';
  else if (/总结|结辩/.test(seg)) cat = 'summary';
  else if (/驳/.test(seg)) cat = 'rebut';
  else if (/立论/.test(seg)) cat = 'opening';
  return { cat, side, seat, seg, needsJson: /"claim"|"fallacies"/.test(system || '') };
}

const counters = new Map();
function nextLine(side, cat, seat) {
  const bag = (CORPUS[side] && CORPUS[side][cat]) || (CORPUS.pro && CORPUS.pro[cat]) || CORPUS.any.queryQ;
  // 按「立场+环节+席位」各自轮转，避免同一场里同一席连续说同一句
  const key = side + '|' + cat + '|' + seat;
  const n = counters.get(key) || 0;
  counters.set(key, n + 1);
  return bag[n % bag.length];
}

function sse(res, text) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const chunks = text.match(/[\s\S]{1,16}/g) || [text];
  let i = 0;
  const tick = () => {
    if (i >= chunks.length) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 800, completion_tokens: 200, total_tokens: 1000 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i] }, index: 0 }] })}\n\n`);
    i++;
    setTimeout(tick, 22);
  };
  tick();
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'stub', object: 'model' }] }));
    return;
  }
  if (req.method !== 'POST' || !req.url.includes('/chat/completions')) {
    res.writeHead(404).end('not found');
    return;
  }
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const msgs = body.messages || [];
    const system = msgs.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const user = msgs.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    const p = parsePrompt(system, user);

    let text;
    if (p.needsJson) {
      // 分析器：字段与 AiService.ANALYST 的契约对齐（claim/evidence/fallacies/weakness）
      text = JSON.stringify({
        claim: '对方的方案要求统一安排，但没有给出覆盖口径与执行主体。',
        evidence: ['只给了原则层面的判断', '没有说明谁来核算代价'],
        fallacies: [{ type: '以偏概全', quote: '人人都会受益' }],
        weakness: '标准未给出',
      });
    } else {
      text = nextLine(p.side, p.cat, p.seat);
    }

    if (body.stream) { sse(res, text); return; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: 'stub-' + Date.now(),
      object: 'chat.completion',
      model: body.model || 'stub',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 800, completion_tokens: 200, total_tokens: 1000 },
    }));
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`[stub-llm] listening on http://127.0.0.1:${PORT}/v1`));
