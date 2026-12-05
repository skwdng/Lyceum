/**
 * scenes/modules 公用小工具。
 *
 * 两块东西：
 * 1) `makeApi(base)` —— Node 侧直连后端的极简 API（造数据用，不碰页面登录态）；
 * 2) 动效原语 —— 平滑滚动 / 假光标滑行。
 *
 * 为什么要自己写滚动：`ctx.scroll()` 是 10 步 × 40ms，重绘只有 ~10fps，
 * 录到 mp4 里会一顿一顿的。这里改成页面内 rAF 逐帧插值（60fps 重绘），
 * screencast 就能拿到足够密的帧。
 */
import fs from 'node:fs';
import path from 'node:path';

export const PW = 'Rec123456';
export const HOST_ACC = 'recmods01';
export const GUEST_ACC = 'recmods02';

/* ------------------------------------------------------------------ API */

export function makeApi(base) {
  const call = async (method, p, body, token) => {
    const res = await fetch(base + p, {
      method,
      headers: Object.assign(
        { 'Content-Type': 'application/json' },
        token ? { Authorization: 'Bearer ' + token } : {}
      ),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, text };
  };

  const api = {
    base,
    get: (p, token) => call('GET', p, undefined, token),
    post: (p, body, token) => call('POST', p, body || {}, token),
    async login(account, password = PW) {
      const r = await api.post('/api/auth/login', { account, password });
      if (!r.data || !r.data.token) throw new Error('登录失败 ' + account + ' ' + r.text.slice(0, 200));
      return r.data.token;
    },
    async ensureUser(account, phone) {
      const r = await api.post('/api/auth/register', { account, password: PW, phone });
      if (r.status >= 400 && !/已存在|EXISTS|TAKEN/i.test(r.text)) {
        console.log('  register ' + account + ' -> ' + r.status + ' ' + r.text.slice(0, 120));
      }
      return api.login(account);
    },
    /** 余额够用就别再充：本地 H2，不涉及真钱 */
    async ensureBalance(token, cents = 20000) {
      const w = await api.get('/api/wallet', token);
      const bal = Number((w.data && w.data.balanceCents) || 0);
      if (bal < 3000) await api.post('/api/wallet/recharge', { amountCents: cents }, token);
      return bal;
    }
  };
  return api;
}

/* ------------------------------------------------- 造数据（幂等，重跑不重复） */

const POSTS = [
  {
    type: 'GUIDE',
    tags: ['复盘', '质询'],
    title: '质询不是吵架：三句话把对方口径钉死的复盘',
    body: [
      '这场输得不冤。对方反复说「可执行」，但一直没说谁来执行、钱从哪来、指标怎么算。',
      '',
      '我的做法是三步：',
      '一、先复述他的主张，逼他确认口径：「你的意思是，由学校统一采购，对吧？」',
      '二、再拆执行链条：决策者、预算、考核、申诉渠道，缺一环就说明不可执行。',
      '三、最后回到判准：不可执行的政策，即使方向对，也不该在本场被论证为应当推行。',
      '',
      '复盘结论：质询阶段不要一次抛三个问题，一次只钉一个口径。评委只记得住一个。'
    ].join('\n')
  },
  {
    type: 'GUIDE',
    tags: ['复盘', '立论'],
    title: '立论四步法的落地版：界定、判准、论点、收束我都怎么写',
    body: [
      '很多人把界定写成定义，其实界定是「把对手能偷换的空间先堵掉」。',
      '',
      '我的模板：',
      '· 界定：本场讨论的对象是 X，不含 Y（Y 是对方最想举的例子）。',
      '· 判准：一项政策是否应当推行，看它是否让最弱势群体的处境变好。',
      '· 论点：三条，每条一句结论加一句机制，别在立论里铺例子。',
      '· 收束：把三条论点压成一句话复述，方便评委记。',
      '',
      '写完后自检一遍：把「我方认为」删掉，句子还成立吗？不成立就是没说完。'
    ].join('\n')
  },
  {
    type: 'CHAT',
    tags: ['复盘', '自由辩'],
    title: '自由辩被连追三个问题，我那次是怎么顶回来的',
    body: [
      '对方一上来三连问，我第一反应是逐条反驳，结果越答越散，最后连自己的论点都忘了。',
      '',
      '后来教练让我换成「认小前提 + 拉回战场」：',
      '「你这一点我认，成本确实会上升。但成本上升不构成否定，因为判准比的是收益覆盖面。」',
      '',
      '关键是别在对方选定的战场上打完三个回合。答完一句就抢一句自己的问题，把节奏换回来。',
      '自由辩真正比的是谁定义战场，不是谁句子更响。'
    ].join('\n')
  },
  {
    type: 'CHAT',
    tags: ['复盘', '结辩'],
    title: '结辩别再复读：把评委当成第一次听的人',
    body: [
      '我以前的结辩就是把立论再念一遍，自己都觉得无聊。',
      '',
      '现在只做三件事：',
      '一、指出本场真正的分歧点是什么（往往不是开场立论里那个）。',
      '二、说明这个分歧为什么我们赢：对方在这一点上始终没回应。',
      '三、给评委一句能复述的话，最好带具体场景。',
      '',
      '结辩不是总结陈词，是帮评委写判决书。'
    ].join('\n')
  },
  {
    type: 'GUIDE',
    tags: ['复盘', '方法'],
    title: '复盘模板：一场十一局的对局我拆成四层来看',
    body: [
      '打完不复盘，等于白打。我的四层拆法：',
      '',
      '第一层 事实层：每一步谁说了什么，标出我卡壳的位置。',
      '第二层 结构层：我的三条论点有没有真的推进，还是原地转圈。',
      '第三层 判准层：我和对手争的到底是事实还是价值，争点有没有跑。',
      '第四层 表达层：哪句话评委可能没听懂，下次换哪个说法。',
      '',
      '能力分析里的六维画像适合看趋势，但真正能改的是这四层里的具体句子。'
    ].join('\n')
  },
  {
    type: 'CHAT',
    tags: ['复盘', '逻辑'],
    title: '常见偷换清单：从「可执行」到「谁来执行」',
    body: [
      '整理几个我这周被抓到的偷换，留着自查：',
      '',
      '· 把「难以执行」说成「不可执行」——难度不是否定，除非越过成本阈值。',
      '· 把「有风险」说成「不该做」——风险要和收益放在同一个天平上。',
      '· 把「部分案例失败」说成「整体无效」——样本代表性问题。',
      '· 把「我没想到办法」说成「没有办法」——举证责任的转移。',
      '',
      '对方一旦出现这四种句式，先别急着反驳内容，先把句式点出来，评委会站在你这边。'
    ].join('\n')
  }
];

const COMMENTS = [
  '第三点「不可执行的政策不该被论证为应当推行」我抄走了，质询阶段确实该一次只钉一个口径。',
  '补充一个：逼口径的时候最好把对方的原话复述一遍，评委听到重复会默认那是共识。',
  '我上周也栽在逐条反驳上，答完三句自己的论点全丢了。认小前提这招试试。',
  '结辩帮评委写判决书这句说得好，比复述论点有用多了。'
];

/** 社区：空库时造 6 条中文复盘帖；每帖没评论就补 3–4 条（幂等，重跑不重复） */
export async function seedCommunity(api, hostToken, guestToken) {
  let list = await api.get('/api/community/posts?page=1&size=20', hostToken);
  let items = (list.data && list.data.items) || [];
  if (!items.length) {
    let made = 0;
    for (const p of POSTS) {
      const r = await api.post('/api/community/posts', p, hostToken);
      if (r.status >= 400) { console.log('  发帖失败: ' + r.text.slice(0, 160)); continue; }
      made++;
    }
    console.log('  community: 造了 ' + made + ' 帖');
    list = await api.get('/api/community/posts?page=1&size=20', hostToken);
    items = (list.data && list.data.items) || [];
  } else {
    console.log('  community: 已有 ' + items.length + ' 帖，跳过发帖');
  }

  // 评论区要有东西可滚：按帖子轮换评论文案，已有的不重复加
  let added = 0;
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    if (Number(p.commentCount || 0) > 0) continue;
    const n = i === 0 ? COMMENTS.length : 3;
    for (let k = 0; k < n; k++) {
      const text = COMMENTS[(i + k) % COMMENTS.length];
      const tk = k % 2 === 0 ? guestToken : hostToken;
      const r = await api.post('/api/community/posts/' + p.id + '/comments', { body: text }, tk);
      if (r.status < 400) added++;
    }
  }
  if (added) console.log('  community: 补了 ' + added + ' 条评论');
  return items;
}

const LINES = [
  '我方认为这项政策应当推进，因为它让最弱势的人群先受益，而这正是本场判准的核心。',
  '我方认为对方把执行难度当成了方向错误，因为预算可以通过结构调整解决，所以不构成否定理由。',
  '我方认为数据安全必须前置，因为一旦泄露不可逆，所以先立规矩再谈效率。',
  '我方认为对方始终没有回应覆盖面这个问题，因为他们的例子只涉及个别场景，所以本场我方拿下。',
  '我方认为结论成立，因为前面已经证明收益覆盖面更广，所以我方请评委记住这一句。'
];

/**
 * 用 API 把一场 SPRINT 打到 FINISHED（能力分析需要真实对局数据）。
 * 人不占满席位时，AI 那几步用 /skip 催。
 */
export async function driveMatch(api, token, topicId, seats = ['A1'], { maxRounds = 90 } = {}) {
  const mk = await api.post('/api/matches', {
    topicId, seats, mode: 'SPRINT', kind: 'solo', tier: 'PRO', difficulty: 'entry'
  }, token);
  if (!mk.data || !mk.data.matchId) throw new Error('开局失败: ' + mk.text.slice(0, 200));
  const id = mk.data.matchId;
  let line = 0;
  for (let i = 0; i < maxRounds; i++) {
    const d = await api.get('/api/matches/' + id, token);
    const m = (d.data && d.data.match) || {};
    if (String(m.status) === 'FINISHED') break;
    if (d.data && d.data.waitingForMe) {
      const r = await api.post('/api/matches/' + id + '/turns', { content: LINES[line++ % LINES.length], inputType: 'kb' }, token);
      if (r.status >= 400) console.log('  发言被拒: ' + r.text.slice(0, 120));
      await sleep(220);
    } else {
      const s = await api.post('/api/matches/' + id + '/skip', {}, token);
      await sleep(s.data && s.data.ok ? 500 : 900);
    }
  }
  return id;
}

/** 能力分析要有数据：至少 2 场已结束对局 */
export async function seedMatches(api, token) {
  await api.ensureBalance(token);
  const diag = await api.get('/api/diag?n=0', token);
  const total = Number((diag.data && diag.data.total) || 0);
  if (total >= 2) {
    console.log('  diag: 已有 ' + total + ' 场，跳过造对局');
    return total;
  }
  const topics = await api.get('/api/topics', token);
  const raw = topics.data;
  const list = Array.isArray(raw) ? raw : (raw && (raw.topics || raw.items)) || [];
  const picks = list.filter((t) => t.source !== 'custom').slice(3, 3 + (2 - total));
  console.log('  diag: 现有 ' + total + ' 场，补 ' + picks.length + ' 场');
  for (const t of picks) {
    const id = await driveMatch(api, token, t.id);
    console.log('    打完 ' + id + ' · ' + t.title);
  }
  const after = await api.get('/api/diag?n=0', token);
  return Number((after.data && after.data.total) || 0);
}

/* ------------------------------------------------------------- 动效原语 */

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 轮询页面表达式直到为真（页面异步渲染时别写死 sleep） */
export async function waitFor(ctx, expr, { timeout = 8000, interval = 150 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if (await ctx.cdp.ev(expr)) return true;
    } catch { /* 页面切换中可能抛错，继续等 */ }
    await sleep(interval);
  }
  return false;
}

/** 假光标位置（每个场景一个，nav 后要重置） */
export function newCursor(x = 960, y = 620) {
  return { x, y };
}

export async function primeCursor(ctx, cur) {
  await ctx.cdp.ev(`window.__recCursor && window.__recMove(${Math.round(cur.x)}, ${Math.round(cur.y)})`);
}

/** 光标滑到 (x,y)：页面内 rAF 逐帧插值，screencast 才有 30fps 的料 */
export async function glide(ctx, cur, x, y, ms = 620) {
  const x0 = Math.round(cur.x), y0 = Math.round(cur.y);
  const x1 = Math.round(x), y1 = Math.round(y);
  if (x0 === x1 && y0 === y1) { await sleep(ms); return; }
  await ctx.cdp.ev(`(async()=>{
    const t0 = performance.now(), ms = ${ms};
    const x0 = ${x0}, y0 = ${y0}, x1 = ${x1}, y1 = ${y1};
    await new Promise((res) => {
      const step = () => {
        const p = Math.min(1, (performance.now() - t0) / ms);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        window.__recMove(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e);
        if (p < 1) requestAnimationFrame(step); else res(1);
      };
      requestAnimationFrame(step);
    });
    return 'ok';
  })()`);
  cur.x = x1; cur.y = y1;
}

/** 按可见文本取元素中心点（在 scope 里找最深的命中元素） */
export async function rectOfText(ctx, text, { scope = 'body', exact = false, scrollIntoView = false } = {}) {
  return ctx.cdp.ev(`(()=>{
    const t = ${JSON.stringify(text)}, exact = ${exact};
    const root = document.querySelector(${JSON.stringify(scope)}) || document;
    const all = [...root.querySelectorAll('a,button,div,span,li,label,p,h1,h2,h3,h4,b')];
    const hit = all.filter((el) => {
      const s = (el.textContent || '').trim();
      if (!s) return false;
      if (exact ? s !== t : !s.includes(t)) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      const st = getComputedStyle(el);
      return st.visibility !== 'hidden' && st.display !== 'none';
    });
    const leaf = hit.filter((el) => !hit.some((o) => o !== el && el.contains(o)));
    const pick = leaf[0] || hit[0];
    if (!pick) return null;
    if (${scrollIntoView}) pick.scrollIntoView({ block: 'center' });
    const r = pick.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, visible: true, text: (pick.textContent || '').trim().slice(0, 30) };
  })()`);
}

/** 滑到某段文本并 hover */
export async function hoverText(ctx, cur, text, { scope = 'body', exact = false, ms = 620, scrollIntoView = false } = {}) {
  const r = await rectOfText(ctx, text, { scope, exact, scrollIntoView });
  if (!r || !r.visible) throw new Error('找不到文本: ' + text);
  if (scrollIntoView) await sleep(220);
  await glide(ctx, cur, r.x, r.y, ms);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  return r;
}

/** 滑到某段文本并点击（默认先 scrollIntoView，避免点在视口外） */
export async function clickTextSmooth(ctx, cur, text, { scope = 'body', exact = false, ms = 620, settle = 700 } = {}) {
  const r = await rectOfText(ctx, text, { scope, exact, scrollIntoView: true });
  if (!r || !r.visible) throw new Error('找不到文本: ' + text);
  await sleep(260);
  await glide(ctx, cur, r.x, r.y, ms);
  await ctx.clickAt(r.x, r.y);
  if (settle) await sleep(settle);
  return r;
}

/** 滑到元素中心并真的派发 mouseMoved（触发 :hover） */
export async function hoverSel(ctx, cur, sel, ms = 620) {
  const r = await ctx.rectOf(sel);
  if (!r || !r.visible) return false;
  await glide(ctx, cur, r.x, r.y, ms);
  await ctx.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  return true;
}

/** 滑到元素并点击（不 scrollIntoView，坐标由调用方保证在视口内） */
export async function clickSelSmooth(ctx, cur, sel, { ms = 620, settle = 700 } = {}) {
  const r = await ctx.rectOf(sel);
  if (!r || !r.visible) throw new Error('元素不可点: ' + sel);
  await glide(ctx, cur, r.x, r.y, ms);
  await ctx.clickAt(r.x, r.y);
  if (settle) await sleep(settle);
}

/**
 * 滑到元素后派发一次 DOM click（element.click()）。
 * 有些控件（<details><summary>、纯文本按钮）吃 Input 事件的落点很挑，
 * 这里保证动作真的发生；光标轨迹与波纹仍是「人点的」样子。
 */
export async function clickEl(ctx, cur, sel, { ms = 560, settle = 500 } = {}) {
  const r = await ctx.rectOf(sel);
  if (!r || !r.visible) throw new Error('元素不可点: ' + sel);
  await glide(ctx, cur, r.x, r.y, ms);
  await ctx.cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return 0;el.click();return 1})()`);
  await ctx.cdp.ev(`window.__recRipple && window.__recRipple(${Math.round(r.x)},${Math.round(r.y)})`);
  if (settle) await sleep(settle);
}

/** 页面平滑滚动（document.scrollingElement） */
export async function scrollBy(ctx, dy, ms = 700) {
  await ctx.cdp.ev(`(async()=>{
    const el = document.scrollingElement;
    const t0 = el.scrollTop, ms = ${ms}, dy = ${dy};
    await new Promise((res) => {
      const st = performance.now();
      const step = () => {
        const p = Math.min(1, (performance.now() - st) / ms);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        el.scrollTop = t0 + dy * e;
        if (p < 1) requestAnimationFrame(step); else res(1);
      };
      requestAnimationFrame(step);
    });
    return 1;
  })()`);
  await sleep(120);
}

/** 某个滚动容器内部平滑滚动（社区/视频这类列表） */
export async function scrollInSmooth(ctx, sel, dy, ms = 700) {
  await ctx.cdp.ev(`(async()=>{
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 0;
    const t0 = el.scrollTop, ms = ${ms}, dy = ${dy};
    await new Promise((res) => {
      const st = performance.now();
      const step = () => {
        const p = Math.min(1, (performance.now() - st) / ms);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        el.scrollTop = t0 + dy * e;
        if (p < 1) requestAnimationFrame(step); else res(1);
      };
      requestAnimationFrame(step);
    });
    return 1;
  })()`);
  await sleep(120);
}

/**
 * 「画面别停」：没有滚动/点击的时候，让光标慢慢漂一小段。
 * 纯静态页面 screencast 不出帧，漂移能保证 30fps 的密度，看起来就是人在犹豫。
 */
export async function idleDrift(ctx, cur, ms = 1200, sel = null) {
  let tx = cur.x + 40, ty = cur.y + 18;
  if (sel) {
    const r = await ctx.rectOf(sel);
    if (r && r.visible) { tx = r.x + 24; ty = r.y + 10; }
  }
  await glide(ctx, cur, tx, ty, ms);
}

/* ------------------------------------------------------------- 截图落盘 */

/** 视口图 → modules/shots/<name>.png；整页图 → modules/shots/_full/<name>-full.png */
export async function shot(ctx, name, { full = false } = {}) {
  const rel = full ? `../shots/_full/${name}-full` : `../shots/${name}`;
  return ctx.shot(rel, { full });
}

/** 收尾：清掉本场景的 _cast 帧目录（几千张 jpg），只留 mp4 与截图 */
export function cleanCastFrames(ctx) {
  try {
    if (ctx.frameDir) fs.rmSync(ctx.frameDir, { recursive: true, force: true });
    const dir = path.join(ctx.outDir, '_cast');
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) { /* 清理失败不影响交付 */ }
}

/* ------------------------------------------------------- 视频页专用小工具 */

/**
 * CDP 的 screenshot/screencast 抓不到 <video> 的合成层（点播画面会整块发黑），
 * 真浏览器里不是这样。录屏时在 video 上面叠一块 canvas 逐帧 drawImage 镜像，
 * 抓到的是**同一路解出来的画面**，只是走了会被截到的这条合成路径。
 * 样式对齐 `.vslide video`：object-fit: contain，z-index 1（低于 .vinfo/.vside 的 5）。
 */
export async function mirrorVideos(ctx) {
  const r = await ctx.cdp.ev(`(()=>{
    const vs = [...document.querySelectorAll('.vslide video')];
    let n = 0;
    for (const v of vs) {
      if (v.__mirror) continue;
      const p = v.parentElement;
      if (!p) continue;
      if (getComputedStyle(p).position === 'static') p.style.position = 'relative';
      const c = document.createElement('canvas');
      c.width = v.videoWidth || 1080;
      c.height = v.videoHeight || 1920;
      c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;z-index:1;pointer-events:none';
      p.appendChild(c);
      const g = c.getContext('2d');
      v.muted = true;
      const draw = () => {
        if (!c.isConnected) return;
        if (c.width !== v.videoWidth && v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
        try { g.drawImage(v, 0, 0, c.width, c.height); } catch (e) { /* 还没解出首帧 */ }
        c.__raf = requestAnimationFrame(draw);
      };
      draw();
      v.play().catch(() => {});
      v.__mirror = c;
      n++;
    }
    return n;
  })()`);
  return r;
}
