#!/usr/bin/env node
/**
 * 思弈阁回归探针：对局节奏 + 超时兜底「双气泡」
 * ============================================================================
 *
 * 只打**本地**端口。默认 http://127.0.0.1:8080，任何非 127.0.0.1 / localhost / ::1
 * 的主机一律直接退出（退出码 2），防止误打线上消耗 demo 余额。
 *
 * 它做四件事：
 *   1) 注册一个一次性本地账号 → 备好余额 → 开一局单人 SPRINT（默认坐 A1）
 *   2) 轮询 GET /api/matches/{id}，把每条 turn 的「首次观测到的时间」+ 落库字段记下来
 *      （轮到我时就 POST 一条合规发言，把对局推下去）
 *   3) 算「相邻 AI 发言」的墙上时间差 → 与 6–8 秒口径比对
 *   4) 检测「同一回合（step）出现两条内容」—— 兜底 + 真实回复都落库就是双气泡的根因
 *
 * 用法（本地）：
 *   node scripts/regress/pacing-double-bubble-probe.mjs --base=http://127.0.0.1:8080
 *   node scripts/regress/pacing-double-bubble-probe.mjs --steps=6 --poll=250
 *   node scripts/regress/pacing-double-bubble-probe.mjs --self-test        # 不打真服务
 *
 * 参数：
 *   --base=URL        本地基座（可带子路径，如 http://127.0.0.1:8080/siyige）
 *   --steps=N         采够 N 条 AI 发言就收工（默认 6）
 *   --poll=MS         轮询间隔（默认 300）
 *   --timeout=SEC     总超时（默认 240）
 *   --topic=ID        辩题 id（默认 t4）
 *   --seat=A1         我坐哪个席位（默认 A1）
 *   --mode=SPRINT|FULL
 *   --window-min=MS / --window-max=MS   节奏口径（默认 6000 / 8000）
 *   --out=PATH        原始 JSON 落盘路径（默认 scripts/regress/raw/<stamp>-live.json）
 *   --self-test       起一个内置 mock 服务验证探针自身的判定逻辑（不联网、不打真服务）
 *
 * 退出码：0 = 全部通过 / 1 = 采到问题 / 2 = 参数或环境不对 / 3 = 採集中断
 */

import http from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

// ----------------------------------------------------------------------------
// 参数
// ----------------------------------------------------------------------------
function parseArgs(argv) {
  const out = { _: [] };
  for (const a of argv.slice(2)) {
    if (a === '--self-test') out.selfTest = true;
    else if (a === '--json') out.json = true;
    else if (a.startsWith('--')) {
      const i = a.indexOf('=');
      if (i < 0) out[a.slice(2)] = true;
      else out[a.slice(2, i)] = a.slice(i + 1);
    } else out._.push(a);
  }
  return out;
}
const ARG = parseArgs(process.argv);
const CFG = {
  base: String(ARG.base || 'http://127.0.0.1:8080').replace(/\/+$/, ''),
  steps: Number(ARG.steps || 6),
  poll: Number(ARG.poll || 300),
  timeout: Number(ARG.timeout || 240) * 1000,
  topic: String(ARG.topic || 't4'),
  seat: String(ARG.seat || 'A1').toUpperCase(),
  mode: String(ARG.mode || 'SPRINT').toUpperCase(),
  windowMin: Number(ARG['window-min'] || 6000),
  windowMax: Number(ARG['window-max'] || 8000),
  out: ARG.out ? String(ARG.out) : null,
};

// ----------------------------------------------------------------------------
// 唯一硬闸门：只允许本地
// ----------------------------------------------------------------------------
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0:0:0:0:0:0:0:1']);
function assertLocal(base) {
  let u;
  try { u = new URL(base); } catch { die2(`--base 不是合法 URL: ${base}`); }
  if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) {
    die2(`拒绝执行：--base 指向 ${u.hostname}，本探针只允许打本地端口（127.0.0.1 / localhost / ::1）。`);
  }
  return u;
}
function die2(msg) { console.error(`[FATAL] ${msg}`); process.exit(2); }

// ----------------------------------------------------------------------------
// HTTP 小工具
// ----------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

async function call(method, url, { token, body, timeout = 20000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      signal: ac.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
    return { status: res.status, ok: res.ok, json, text };
  } finally {
    clearTimeout(t);
  }
}

// ----------------------------------------------------------------------------
// 一条合规的本地发言（要过 SpeechAudit：≥20 字 + 有判断 + 有理由，且逐轮不同）
// ----------------------------------------------------------------------------
const LINES = [
  '我方认为这项制度应当保留，因为它把评价标准摊到了明面上，学生至少知道自己被什么衡量。',
  '我方认为不应当一刀切取消，因为替代方案还没跑通，先把旧工具砸掉只会让执行层自己找土办法。',
  '我方回应对方的成本论点：成本高不等于不该做，真正的问题是分摊机制，不是制度本身。',
  '我方补充一个可核查的例子：同一所学校里公开评分标准之后，申诉量下降而平均分没变。',
  '我方认为对方把相关当成了因果，因为分数变化的时点晚于制度改革，中间还有别的变量。',
  '我方做一次让步式推进：即便承认执行有损耗，也应当先修执行而不是取消标准。',
  '我方最后收束：争议的核心是可核查性，公开口径让争议变得可讨论，这一点无法被成本论否定。',
  '我方重申底线判断：没有公开标准，评价就退化成印象分，这比多花一点管理成本更贵。',
];
const lineFor = (i) => LINES[i % LINES.length];

// ----------------------------------------------------------------------------
// 采集：注册 → 备余额 → 开局 → 轮询
// ----------------------------------------------------------------------------
async function bootstrap(base) {
  const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  // 账号只留字母数字：老版本 normalizeAccount 会拒绝下划线
  const account = `probe${stamp}`.replace(/[^a-zA-Z0-9]/g, '');
  const password = 'Probe123456';
  // 2026-12 起注册要手机号：11 位数字、1 开头（cc79ec5），随机造一个不撞库的
  const phone = '1' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
  let r = await call('POST', `${base}/api/auth/register`, { body: { account, password, phone } });
  if (!r.ok) {
    // 重名就登录
    r = await call('POST', `${base}/api/auth/login`, { body: { account, password } });
    if (!r.ok) throw new Error(`注册/登录失败 ${r.status}: ${r.text.slice(0, 200)}`);
  }
  const token = r.json && r.json.token;
  if (!token) throw new Error('响应里没有 token');
  return { account, password, phone, token };
}

async function topUp(base, token, cents = 2000) {
  const o = await call('POST', `${base}/api/pay/orders`, { token, body: { amountCents: cents } });
  if (!o.ok || !o.json || !o.json.orderId) throw new Error(`下单失败 ${o.status}: ${o.text.slice(0, 160)}`);
  const c = await call('POST', `${base}/api/pay/callback`, {
    token,
    body: { orderId: o.json.orderId, amountCents: o.json.amountCents ?? cents, sign: o.json.sign },
  });
  if (!c.ok) throw new Error(`充值回调失败 ${c.status}: ${c.text.slice(0, 160)}`);
}

async function createMatch(base, token) {
  const body = { topicId: CFG.topic, seats: [CFG.seat], mode: CFG.mode, tier: 'PRO', kind: 'solo' };
  let r = await call('POST', `${base}/api/matches`, { token, body });
  if (!r.ok && /余额|BALANCE|余额不足/.test(r.text || '')) {
    await topUp(base, token);
    r = await call('POST', `${base}/api/matches`, { token, body });
  }
  if (!r.ok || !r.json || !r.json.matchId) throw new Error(`开局失败 ${r.status}: ${r.text.slice(0, 200)}`);
  return r.json.matchId;
}

/** 采一局：返回 {observations, match, submitted, ended} */
async function collect(base, token, matchId, log) {
  const observations = [];      // 每条 turn 的首次观测
  const submitted = new Set();  // 已提交过的 step，防重复提交
  const deadline = now() + CFG.timeout;
  const seen = new Set();
  let lastMatch = null;
  let aiCount = 0;
  let ended = false;

  while (now() < deadline) {
    const r = await call('GET', `${base}/api/matches/${matchId}`, { token });
    if (!r.ok) throw new Error(`拉详情失败 ${r.status}: ${r.text.slice(0, 200)}`);
    const d = r.json || {};
    lastMatch = d.match || null;
    const turns = Array.isArray(d.turns) ? d.turns : [];

    for (let i = 0; i < turns.length; i++) {
      const k = i;                                   // 后端按 id 升序返回，下标稳定
      if (seen.has(k)) continue;
      seen.add(k);
      const t = turns[i];
      const rec = {
        idx: i + 1,
        observedAt: now(),
        observedIso: new Date().toISOString(),
        step: Number(t.step),
        seat: String(t.seat || ''),
        seg: String(t.seg || ''),
        inputType: String(t.input_type || ''),
        status: String(t.status || ''),
        aiReason: t.ai_reason == null ? null : String(t.ai_reason),
        content: String(t.content || ''),
        createdAt: t.created_at == null ? null : String(t.created_at),
      };
      rec.kind = rec.inputType === 'ai' ? 'ai'
        : rec.status === 'TEMPLATE' ? 'fallback'
          : rec.status === 'TIMEOUT' ? 'timeout'
            : 'human';
      rec.isFallback = rec.kind === 'fallback' || /对方暂未回应/.test(rec.content);
      observations.push(rec);
      if (rec.kind === 'ai' || rec.kind === 'fallback') aiCount++;
      log(`  + turn#${rec.idx} step=${rec.step} ${rec.seat} ${rec.kind}${rec.isFallback ? '(兜底)' : ''} ` +
        `${rec.content.slice(0, 28)}${rec.content.length > 28 ? '…' : ''}`);
    }

    if (lastMatch && String(lastMatch.status) !== 'RUNNING') { ended = true; break; }
    if (aiCount >= CFG.steps) break;

    // 轮到我 → 说一句把对局推下去（同一 step 只提交一次）
    const stepNo = Number((lastMatch && lastMatch.step) || 0) + 1;
    if (d.waitingForMe && !submitted.has(stepNo)) {
      submitted.add(stepNo);
      const body = { content: lineFor(stepNo), inputType: 'kb' };
      const s = await call('POST', `${base}/api/matches/${matchId}/turns`, { token, body });
      if (s.ok) log(`  > 提交 step=${stepNo}（${String(body.content).slice(0, 18)}…）`);
      else log(`  ! 提交 step=${stepNo} 被拒 ${s.status}: ${s.text.slice(0, 160)}`);
    }
    await sleep(CFG.poll);
  }

  return { observations, match: lastMatch, submitted: [...submitted], ended, timedOut: now() >= deadline };
}

// ----------------------------------------------------------------------------
// 判定
// ----------------------------------------------------------------------------
function analyze(observations) {
  const ai = observations.filter((o) => o.kind === 'ai' || o.kind === 'fallback');

  // ① 相邻 AI 发言的墙上时间差（跳过中间的我的发言）
  const gaps = [];
  for (let i = 1; i < ai.length; i++) {
    gaps.push({
      from: `turn#${ai[i - 1].idx}(step ${ai[i - 1].step} ${ai[i - 1].kind})`,
      to: `turn#${ai[i].idx}(step ${ai[i].step} ${ai[i].kind})`,
      ms: ai[i].observedAt - ai[i - 1].observedAt,
      stepFrom: ai[i - 1].step,
      stepTo: ai[i].step,
    });
  }
  const inWindow = gaps.filter((g) => g.ms >= CFG.windowMin && g.ms <= CFG.windowMax);
  const fast = gaps.filter((g) => g.ms < CFG.windowMin);
  const slow = gaps.filter((g) => g.ms > CFG.windowMax);
  const noGap = gaps.filter((g) => g.ms < 1500);       // 几乎同时到 → 双气泡观感

  // ② 同一 step 两条内容 / 兜底 + 真实回复并存
  const byStep = new Map();
  for (const o of observations) {
    if (!byStep.has(o.step)) byStep.set(o.step, []);
    byStep.get(o.step).push(o);
  }
  const dupSteps = [];
  for (const [step, rows] of [...byStep.entries()].sort((a, b) => a[0] - b[0])) {
    if (rows.length > 1) {
      const fallbacks = rows.filter((r) => r.isFallback);
      const real = rows.filter((r) => r.kind === 'ai' && !r.isFallback);
      dupSteps.push({
        step,
        rows: rows.map((r) => ({ idx: r.idx, seat: r.seat, kind: r.kind, isFallback: r.isFallback, head: r.content.slice(0, 40) })),
        sameSeat: new Set(rows.map((r) => r.seat)).size === 1,
        hasFallbackAndReal: fallbacks.length > 0 && real.length > 0,
      });
    }
  }

  const fallbacks = observations.filter((o) => o.isFallback);

  const problems = [];
  if (noGap.length) problems.push(`有 ${noGap.length} 对相邻 AI 发言间隔 < 1.5s（疑似双气泡/兜底撞真实回复）`);
  if (dupSteps.some((d) => d.hasFallbackAndReal)) problems.push(`${dupSteps.filter((d) => d.hasFallbackAndReal).length} 个回合同时存在「兜底」和「真实回复」`);
  if (dupSteps.some((d) => !d.sameSeat)) problems.push(`${dupSteps.filter((d) => !d.sameSeat).length} 个回合两条内容席位不同（前端去重键是 step|seat，会渲染成两个气泡）`);
  if (fast.length) problems.push(`${fast.length} 对间隔短于 ${CFG.windowMin}ms`);
  if (slow.length) problems.push(`${slow.length} 对间隔长于 ${CFG.windowMax}ms`);

  return {
    window: { minMs: CFG.windowMin, maxMs: CFG.windowMax },
    aiTurns: ai.length,
    gaps,
    gapStats: {
      count: gaps.length,
      inWindow: inWindow.length,
      fast: fast.length,
      slow: slow.length,
      noGap: noGap.length,
      minMs: gaps.length ? Math.min(...gaps.map((g) => g.ms)) : null,
      maxMs: gaps.length ? Math.max(...gaps.map((g) => g.ms)) : null,
      avgMs: gaps.length ? Math.round(gaps.reduce((a, g) => a + g.ms, 0) / gaps.length) : null,
    },
    dupSteps,
    fallbackCount: fallbacks.length,
    fallbackTurns: fallbacks.map((f) => ({ idx: f.idx, step: f.step, seat: f.seat, head: f.content.slice(0, 60) })),
    problems,
    verdict: problems.length ? 'FAIL' : 'PASS',
  };
}

// ----------------------------------------------------------------------------
// 输出
// ----------------------------------------------------------------------------
function printSummary(result, meta) {
  const L = [];
  L.push('');
  L.push('='.repeat(78));
  L.push('思弈阁回归探针 · 对局节奏 + 超时兜底双气泡');
  L.push('='.repeat(78));
  L.push(`模式      : ${meta.mode}`);
  L.push(`基座      : ${meta.base}`);
  L.push(`对局      : ${meta.matchId || '(未开局)'}   席位 ${CFG.seat}   赛制 ${CFG.mode}`);
  L.push(`采集      : ${result.aiTurns} 条 AI 发言 / ${meta.observations} 条 turn / 提交 ${meta.submitted} 次`);
  L.push(`节奏口径  : ${CFG.windowMin}–${CFG.windowMax} ms（相邻 AI 发言墙上时间差）`);
  L.push('');
  L.push('相邻 AI 发言间隔');
  L.push('-'.repeat(78));
  if (!result.gaps.length) L.push('  (样本不足：只采到 1 条 AI 发言)');
  for (const g of result.gaps) {
    const flag = g.ms < 1500 ? '  <== 几乎同时到达（双气泡观感）'
      : g.ms < CFG.windowMin ? '  <== 偏快'
        : g.ms > CFG.windowMax ? '  <== 偏慢' : '';
    L.push(`  ${String(g.ms).padStart(6)} ms   ${g.from} -> ${g.to}${flag}`);
  }
  const s = result.gapStats;
  L.push(`  统计：n=${s.count} 命中窗口=${s.inWindow} 偏快=${s.fast} 偏慢=${s.slow} ` +
    `min=${s.minMs} max=${s.maxMs} avg=${s.avgMs}`);
  L.push('');
  L.push('同回合重复检测');
  L.push('-'.repeat(78));
  if (!result.dupSteps.length) L.push('  未发现同一 step 出现两条内容 ✔');
  for (const d of result.dupSteps) {
    L.push(`  step ${d.step}: ${d.rows.length} 条  sameSeat=${d.sameSeat} 兜底+真实并存=${d.hasFallbackAndReal}`);
    for (const r of d.rows) L.push(`      turn#${r.idx} ${r.seat} ${r.kind}${r.isFallback ? '(兜底)' : ''} ${r.head}`);
  }
  L.push('');
  L.push(`兜底发言条数：${result.fallbackCount}`);
  L.push('');
  L.push(`结论：${result.verdict}${result.problems.length ? ' — ' + result.problems.join('；') : ' — 节奏与双气泡均未发现异常'}`);
  L.push('='.repeat(78));
  console.log(L.join('\n'));
}

function save(path, payload) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    console.log(`原始输出：${path}`);
  } catch (e) {
    console.error(`原始输出写入失败：${e.message}`);
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ----------------------------------------------------------------------------
// 自检模式：内置 mock 服务（时间线按真实毫秒，验证判定逻辑本身）
// ----------------------------------------------------------------------------
async function selfTest() {
  // 时间线（ms，相对开局）：正常 6.2/7.1/7.4s；一对 0.6s（兜底撞真实回复）；一条 20.5s
  const T0 = 1500;
  const timeline = [
    { at: T0, step: 2, seat: 'B1', seg: '立论', content: '我方认为应当保留这项制度，因为它把标准摊开在明面上。', kind: 'ai' },
    { at: T0 + 6200, step: 3, seat: 'A1', seg: '质询·问', content: '我方回应：成本高不等于不该做，问题在分摊机制。', kind: 'human' },
    { at: T0 + 6400, step: 4, seat: 'B1', seg: '质询·答', content: '我方认为对方混淆了成本与收益，因为分母是全体学生。', kind: 'ai' },
    { at: T0 + 13500, step: 5, seat: 'B1', seg: '驳立论', content: '我方补充：公开口径之后申诉量下降而均分没变。', kind: 'ai' },   // 7100
    { at: T0 + 20900, step: 6, seat: 'B1', seg: '自由辩', content: '我方认为替代方案还没跑通，先砸旧工具只会各显神通。', kind: 'ai' },   // 7400
    // 兜底 + 真实回复同回合（660ms 内到）
    { at: T0 + 41900, step: 7, seat: 'B1', seg: '质询·问', content: '（对方暂未回应，我方先按现有论据推进：请对方把口径落到可核查的执行标准上。）', kind: 'fallback' },
    { at: T0 + 42560, step: 7, seat: 'B1', seg: '质询·问', content: '我方认为对方没有给出可核查口径，因为三条论据都停在原则层面。', kind: 'ai' },
  ];

  const started = now();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (code, obj) => {
      const body = JSON.stringify(obj);
      res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    if (req.method === 'POST' && url.pathname === '/api/auth/register') return send(200, { token: 'mock-token', user: { id: 'u1', account: 'mock' } });
    if (req.method === 'POST' && url.pathname === '/api/pay/orders') return send(200, { orderId: 'O1', amountCents: 2000, sign: 'mock-sign' });
    if (req.method === 'POST' && url.pathname === '/api/pay/callback') return send(200, { ok: true });
    if (req.method === 'POST' && url.pathname === '/api/matches') return send(200, { matchId: 'm-mock' });
    if (req.method === 'POST' && url.pathname.endsWith('/turns')) return send(200, { ok: true, step: 1, total: 10 });
    if (req.method === 'GET' && url.pathname === '/api/matches/m-mock') {
      const el = now() - started;
      const turns = timeline
        .filter((t) => t.at <= el)
        .map((t, i) => ({
          step: t.step, seat: t.seat, seg: t.seg, content: t.content,
          status: t.kind === 'fallback' ? 'TEMPLATE' : t.kind === 'human' ? 'OK' : 'OK',
          input_type: t.kind === 'ai' ? 'ai' : t.kind === 'fallback' ? 'timeout' : 'kb',
          ai_reason: t.kind === 'ai' ? 'ok' : null,
          created_at: new Date(started + t.at).toISOString(),
        }));
      return send(200, {
        match: { id: 'm-mock', status: el > 46000 ? 'FINISHED' : 'RUNNING', step: 7 },
        waitingForMe: false,
        aiState: 'ready',
        turns,
      });
    }
    send(404, { error: 'not found' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  console.log(`[self-test] mock 服务：${base}（判定逻辑与真实采集完全同一条代码路径）`);

  try {
    const { token } = await bootstrap(base);
    const matchId = await createMatch(base, token);
    const { observations, match, submitted, ended, timedOut } = await collect(base, token, matchId, () => {});
    const result = analyze(observations);
    printSummary(result, { mode: 'self-test', base, matchId, observations: observations.length, submitted: submitted.length });

    const raw = join(HERE, 'raw', `${stamp()}-selftest.json`);
    save(raw, { generatedAt: new Date().toISOString(), mode: 'self-test', base, matchId, ended, timedOut, match, observations, analysis: result });

    // 自检断言：必须抓到「兜底+真实同回合」和「<1.5s 相邻」
    const okDup = result.dupSteps.some((d) => d.hasFallbackAndReal && d.sameSeat);
    const okNoGap = result.gapStats.noGap >= 1;
    console.log(`[self-test] 断言 兜底+真实回复同回合（同席位）检出：${okDup ? 'PASS' : 'FAIL'}`);
    console.log(`[self-test] 断言 <1.5s 相邻 AI 发言检出：${okNoGap ? 'PASS' : 'FAIL'}`);
    server.close();
    process.exit(okDup && okNoGap ? 0 : 1);
  } catch (e) {
    console.error(`[self-test] 失败：${e.message}`);
    server.close();
    process.exit(3);
  }
}

// ----------------------------------------------------------------------------
// 主流程
// ----------------------------------------------------------------------------
async function main() {
  if (ARG.selfTest) return selfTest();

  const url = assertLocal(CFG.base);
  const base = CFG.base;
  console.log(`[probe] 基座 ${base}（${url.hostname} 已确认为本地）`);

  try {
    const { account, token } = await bootstrap(base);
    console.log(`[probe] 本地账号 ${account}`);
    const matchId = await createMatch(base, token);
    console.log(`[probe] 开局 ${matchId}（席位 ${CFG.seat} / ${CFG.mode}）`);

    const log = (s) => console.log(s);
    const t0 = now();
    const { observations, match, submitted, ended, timedOut } = await collect(base, token, matchId, log);
    const result = analyze(observations);
    printSummary(result, { mode: 'live', base, matchId, observations: observations.length, submitted: submitted.length });

    const raw = CFG.out || join(HERE, 'raw', `${stamp()}-live.json`);
    save(raw, {
      generatedAt: new Date().toISOString(), mode: 'live', base, matchId, account,
      seat: CFG.seat, matchMode: CFG.mode, topic: CFG.topic,
      elapsedMs: now() - t0, ended, timedOut, match, observations, analysis: result,
      node: process.version,
    });

    if (ARG.json) console.log(JSON.stringify(result, null, 2));
    process.exit(result.verdict === 'PASS' ? 0 : 1);
  } catch (e) {
    console.error(`[probe] 采集失败：${e.message}`);
    process.exit(3);
  }
}

main();
