/**
 * 无头 Chrome + CDP 录屏/截图台架（思弈阁介绍片用）
 *
 * 为什么不用 OBS：介绍片的 15 条素材其实都是产品页面的可重复操作，
 * 用 CDP 驱动可以做到「同一段画面随时重录、分辨率/帧率恒定、无通知弹窗」。
 *
 * 能力：
 *   · launch()     启动 headless Chrome，固定 1920×1080、scale 1
 *   · connect()    连上 /json/list 里的 page target，给 send/ev 两个原语
 *   · 场景 API     nav / wait / clickSel / clickText / type / hover / scroll / shot
 *   · 录屏         Page.startScreencast 抓 JPEG 帧 + 时间戳，收工后交给 ffmpeg 合成 CFV 30fps
 *   · 假光标       页面内注入一个圆点 + 点击波纹，headless 里没有真光标，靠它让观众看见手
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Users/15248/AppData/Local/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].filter(Boolean);

export function findChrome() {
  for (const p of CHROME_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error('找不到 chrome.exe，设 CHROME_PATH 环境变量指定');
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 启动一个干净的 Chrome，返回 {proc, port, userDataDir}；headed=true 用真窗口（GPU 渲染，帧率更高） */
export async function launch({ port = 9333, width = 1920, height = 1080, userDataDir, headed = false } = {}) {
  const dir = userDataDir || path.join(os.tmpdir(), 'siyige-rec-' + Date.now());
  fs.mkdirSync(dir, { recursive: true });
  const args = [
    ...(headed ? ['--window-position=0,0'] : ['--headless=new']),
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}`,
    `--window-size=${width},${height}`,
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--mute-audio',
    'about:blank'
  ];
  const { spawn } = await import('node:child_process');
  const proc = spawn(findChrome(), args, { stdio: 'ignore', windowsHide: true });

  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return { proc, port, userDataDir: dir };
    } catch {}
    await sleep(250);
  }
  throw new Error('Chrome 没起来（remote debugging 端口无响应）');
}

/** 连上 page target，返回 {send, ev, ws, close} */
export async function connect(port) {
  let wsUrl;
  for (let i = 0; i < 80; i++) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = l.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(200);
  }
  if (!wsUrl) throw new Error('找不到 page target');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const pend = new Map();
  const listeners = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      const { resolve, reject } = pend.get(m.id);
      pend.delete(m.id);
      m.error ? reject(new Error(m.method + ' ' + JSON.stringify(m.error))) : resolve(m.result);
      return;
    }
    const arr = listeners.get(m.method);
    if (arr) for (const fn of arr) { try { fn(m.params); } catch {} }
  };
  const send = (method, params = {}) => {
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params }));
    return new Promise((resolve, reject) => pend.set(i, { resolve, reject }));
  };
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面 JS 异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };
  return { send, ev, on, ws, close: () => ws.close() };
}

/* ---------------------------------------------------------------- 页面内注入 */

const CURSOR_JS = `
(() => {
  if (window.__recCursor) return 'already';
  const c = document.createElement('div');
  c.id = '__rec_cursor';
  c.style.cssText = [
    'position:fixed','left:0','top:0','width:22px','height:22px','border-radius:50%',
    'border:2px solid rgba(0,0,0,.35)','background:rgba(255,255,255,.55)',
    'box-shadow:0 2px 8px rgba(0,0,0,.25)','pointer-events:none','z-index:2147483000',
    'transform:translate(-50%,-50%)','transition:left .18s cubic-bezier(.2,.8,.2,1),top .18s cubic-bezier(.2,.8,.2,1)',
    'opacity:0'
  ].join(';');
  document.documentElement.appendChild(c);
  const style = document.createElement('style');
  style.textContent = '@keyframes __rec_ripple{from{transform:translate(-50%,-50%) scale(.35);opacity:.85}to{transform:translate(-50%,-50%) scale(2.6);opacity:0}}';
  document.documentElement.appendChild(style);
  window.__recCursor = c;
  window.__recMove = (x, y) => { c.style.opacity = '1'; c.style.left = x + 'px'; c.style.top = y + 'px'; };
  window.__recRipple = (x, y) => {
    const r = document.createElement('div');
    r.style.cssText = 'position:fixed;left:'+x+'px;top:'+y+'px;width:46px;height:46px;border-radius:50%;'+
      'background:rgba(233,185,73,.42);border:2px solid rgba(233,185,73,.85);pointer-events:none;'+
      'z-index:2147482999;animation:__rec_ripple .55s ease-out forwards;transform:translate(-50%,-50%)';
    document.documentElement.appendChild(r);
    setTimeout(() => r.remove(), 620);
  };
  return 'ok';
})()`;

/* ------------------------------------------------------------------ 场景上下文 */

export function makeCtx({ cdp, base, outDir, log = console.log }) {
  const ctx = {
    cdp, base, outDir, log,
    frameDir: null,
    _frames: [],
    _castOn: false,

    async init({ width = 1920, height = 1080, mobile = false, scale = 1 } = {}) {
      ctx.viewport = { width, height };
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      cdp.on('Page.screencastFrame', async (p) => {
        if (!ctx._castOn) return;
        const idx = ctx._frames.length + 1;
        const file = path.join(ctx.frameDir, `f${String(idx).padStart(6, '0')}.jpg`);
        fs.writeFileSync(file, Buffer.from(p.data, 'base64'));
        ctx._frames.push({ file, t: Date.now() });
        try { await cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }); } catch {}
      });
      return ctx;
    },

    async nav(hashPath, { wait = 900 } = {}) {
      await cdp.send('Page.navigate', { url: base + (hashPath.startsWith('#') ? hashPath : '#' + hashPath) });
      await sleep(wait);
      await cdp.ev(CURSOR_JS);
    },

    wait: (ms) => sleep(ms),

    /** 用页面内 fetch 拿 token 存 localStorage，省掉录登录页 */
    async login(account, password) {
      const r = await cdp.ev(`(async()=>{
        const res = await fetch(${JSON.stringify(base)} + '/api/auth/login', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account:${JSON.stringify(account)},password:${JSON.stringify(password)}})});
        const d = await res.json();
        if (d.token) localStorage.setItem('sy_jwt', d.token);
        return JSON.stringify({ok: !!d.token, status: res.status, keys: Object.keys(d)});
      })()`);
      return JSON.parse(r);
    },

    async apiGet(pathname) {
      const r = await cdp.ev(`(async()=>{const t=localStorage.getItem('sy_jwt');const res=await fetch(${JSON.stringify(base)}+${JSON.stringify(pathname)},{headers:t?{'Authorization':'Bearer '+t}:{}});return (await res.text()).slice(0,4000)})()`);
      try { return JSON.parse(r); } catch { return r; }
    },

    async apiPost(pathname, body) {
      const r = await cdp.ev(`(async()=>{const t=localStorage.getItem('sy_jwt');const res=await fetch(${JSON.stringify(base)}+${JSON.stringify(pathname)},{method:'POST',headers:Object.assign({'Content-Type':'application/json'},t?{'Authorization':'Bearer '+t}:{}),body:${JSON.stringify(JSON.stringify(body || {}))}});return res.status+' '+(await res.text()).slice(0,600)})()`);
      return r;
    },

    /** 元素中心点坐标（视口坐标） */
    async rectOf(sel) {
      return await cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,visible:r.width>0&&r.height>0}})()`);
    },

    async moveTo(x, y) { await cdp.ev(`window.__recMove && window.__recMove(${x||0},${y||0})`); await sleep(220); },

    async clickAt(x, y) {
      await ctx.moveTo(x, y);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await sleep(60);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await cdp.ev(`window.__recRipple && window.__recRipple(${x},${y})`);
      await sleep(220);
    },

    async clickSel(sel, { scrollIntoView = true, settle = 700 } = {}) {
      if (scrollIntoView) await cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(el)el.scrollIntoView({block:'center'});return 1})()`);
      await sleep(260);
      const r = await ctx.rectOf(sel);
      if (!r || !r.visible) throw new Error('元素不可点: ' + sel);
      await ctx.clickAt(r.x, r.y);
      if (settle) await sleep(settle);
    },

    /** 按可见文本点：找 textContent 完全等于或包含目标的最深可见元素 */
    async clickText(text, { exact = false, settle = 700, nth = 0 } = {}) {
      const xpathish = await cdp.ev(`(()=>{
        const t=${JSON.stringify(text)}; const exact=${exact};
        const all=[...document.querySelectorAll('button,a,div,span,li,label,p,h1,h2,h3,h4,td')];
        const hit=all.filter(el=>{
          const s=(el.textContent||'').trim();
          if(!s) return false;
          const ok = exact ? s===t : s.includes(t);
          if(!ok) return false;
          const r=el.getBoundingClientRect();
          if(r.width<4||r.height<4) return false;
          const st=getComputedStyle(el); if(st.visibility==='hidden'||st.display==='none') return false;
          return true;
        });
        // 取最深的（没有更深的同名子元素）
        const leaf=hit.filter(el=>!hit.some(o=>o!==el&&el.contains(o)));
        const pick=leaf[${nth}]||hit[${nth}];
        if(!pick) return null;
        pick.scrollIntoView({block:'center'});
        const r=pick.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,tag:pick.tagName,cls:String(pick.className).slice(0,80),text:(pick.textContent||'').trim().slice(0,40)};
      })()`);
      if (!xpathish) throw new Error('找不到文本可点元素: ' + text);
      await sleep(240);
      await ctx.clickAt(xpathish.x, xpathish.y);
      if (settle) await sleep(settle);
      return xpathish;
    },

    async hover(sel) {
      const r = await ctx.rectOf(sel);
      if (r) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    },

    async type(sel, text, { cps = 14, clear = true } = {}) {
      await ctx.clickSel(sel, { settle: 250 });
      if (clear) await cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return 0;el.focus();const set=Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;set.call(el,'');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
      for (const ch of text) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: ch, unmodifiedText: ch });
        await sleep(Math.round(1000 / cps));
      }
    },

    async press(key, code = key) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: key === 'Enter' ? 13 : 0 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key === 'Enter' ? 13 : 0 });
      await sleep(120);
    },

    async scroll(dy, { steps = 10, stepDelay = 40 } = {}) {
      for (let i = 0; i < steps; i++) {
        await cdp.ev(`window.scrollBy(0, ${dy / steps})`);
        await sleep(stepDelay);
      }
    },

    /** 内部滚动容器滚动（页面里很多列表是独立滚动区） */
    async scrollIn(sel, dy, { steps = 10, stepDelay = 45 } = {}) {
      for (let i = 0; i < steps; i++) {
        await cdp.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(el)el.scrollTop+=${dy / steps};return 1})()`);
        await sleep(stepDelay);
      }
    },

    async shot(name, { full = false } = {}) {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
      const file = path.join(outDir, name.endsWith('.png') ? name : name + '.png');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      log('  shot -> ' + path.relative(process.cwd(), file));
      return file;
    },

    async startCast(tag) {
      ctx.frameDir = path.join(outDir, '_cast', tag);
      fs.rmSync(ctx.frameDir, { recursive: true, force: true });
      fs.mkdirSync(ctx.frameDir, { recursive: true });
      ctx._frames = [];
      ctx._castOn = true;
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1920, everyNthFrame: 1 });
      log('  cast start: ' + tag);
    },

    async stopCast(mp4Name, { fps = 30, crf = 18 } = {}) {
      ctx._castOn = false;
      try { await cdp.send('Page.stopScreencast'); } catch {}
      await sleep(300);
      const frames = ctx._frames;
      if (frames.length < 2) throw new Error('帧太少，录屏失败: ' + frames.length);
      // 逐帧时长 → concat 清单
      const list = path.join(ctx.frameDir, 'frames.txt');
      const lines = [];
      for (let i = 0; i < frames.length; i++) {
        const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 60;
        lines.push(`file '${frames[i].file.replace(/\\/g, '/')}'`);
        lines.push(`duration ${Math.max(0.008, d / 1000).toFixed(4)}`);
      }
      lines.push(`file '${frames[frames.length - 1].file.replace(/\\/g, '/')}'`);
      fs.writeFileSync(list, lines.join('\n'), 'utf8');
      const out = path.join(outDir, mp4Name.endsWith('.mp4') ? mp4Name : mp4Name + '.mp4');
      mx(list, out, fps, crf, ctx.viewport);
      const dur = frames[frames.length - 1].t - frames[0].t;
      log(`  cast stop: ${path.relative(process.cwd(), out)}  frames=${frames.length} span=${(dur / 1000).toFixed(2)}s  fps≈${(frames.length / (dur / 1000)).toFixed(1)}`);
      return { file: out, frames: frames.length, spanMs: dur };
    }
  };
  return ctx;
}

export function mx(listFile, outFile, fps = 30, crf = 18, vp = { width: 1920, height: 1080 }) {
  const w = vp.width || 1920, h = vp.height || 1080;
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps),
    outFile
  ], { stdio: 'inherit' });
}
