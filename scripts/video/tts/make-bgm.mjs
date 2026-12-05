/**
 * 原创 BGM 生成器（无版权风险）：自己合成鼓/贝斯/琶音/铺底，不下载任何外部音频。
 *
 * 为什么自己合成：宣传片要商用/答辩公开放映，网上"免费"音乐大多要署名或限制用途，
 * 一旦被问版权就麻烦。这里每个音符都是本脚本算出来的。
 *
 *   node scripts/video/tts/make-bgm.mjs --out=media/out/main255/bgm-90s.wav --dur=90 --bpm=120
 *
 * 结构（120 BPM，每小节 2s，8 小节一个乐句）：
 *   0–8s   前奏：铺底 + 稀疏琶音 + 底鼓半拍
 *   8–24s  进入：四拍底鼓 + 8 分踩镲 + 贝斯
 *   24–40s 全量：加 16 分踩镲 + 八度琶音
 *   40–56s 高能：加拍手 + 上行琶音
 *   56–72s 抽空：去掉底鼓与踩镲，只留铺底与琶音（给人声让位）
 *   72–84s 回归：全量 + 上升噪声
 *   84–88s 收尾：一击 + 尾音
 *   88–90s 淡出
 */
import fs from 'node:fs';

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};

const OUT = arg('out', 'media/out/main255/bgm-90s.wav');
const DUR = Number(arg('dur', 90));
const BPM = Number(arg('bpm', 120));
const SR = 48000;
const N = Math.round(DUR * SR);
const BEAT = 60 / BPM;
const BAR = BEAT * 4;

const L = new Float32Array(N);
const R = new Float32Array(N);

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** 简易共振低通（一极点 + 直流阻断） */
function makeLowpass(cutoff) {
  const a = Math.exp((-2 * Math.PI * cutoff) / SR);
  let y = 0;
  return (x) => (y = (1 - a) * x + a * y);
}

function add(buf, at, samples, fn) {
  const start = Math.round(at * SR);
  for (let i = 0; i < samples; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= N) continue;
    buf[idx] += fn(i / SR, i);
  }
}

/** 底鼓：正弦 + 快速下滑的音高包络 */
function kick(at, gain = 1) {
  const len = Math.round(0.26 * SR);
  const f = (t) => 118 * Math.exp(-t * 26) + 44;
  let phase = 0;
  add(L, at, len, (t) => {
    phase += (2 * Math.PI * f(t)) / SR;
    const env = Math.exp(-t * 11) * (1 - Math.exp(-t * 900));
    return Math.sin(phase) * env * gain;
  });
  add(R, at, len, (t) => {
    const env = Math.exp(-t * 11) * (1 - Math.exp(-t * 900));
    return Math.sin(2 * Math.PI * f(t) * t) * env * gain;
  });
}

/** 踩镲：高通噪声（用差分近似高通） */
function hat(at, gain = 0.12, decay = 26) {
  let prev = 0;
  const len = Math.round(0.08 * SR);
  add(L, at, len, (t, i) => {
    const n = Math.random() * 2 - 1;
    const hp = n - prev;
    prev = n;
    return hp * Math.exp(-t * decay) * gain;
  });
  add(R, at, len, (t) => {
    const n = Math.random() * 2 - 1;
    return n * Math.exp(-t * decay) * gain * 0.9;
  });
}

/** 拍手：短噪声 + 带通近似 */
function clap(at, gain = 0.22) {
  const lp1 = makeLowpass(3200);
  const lp2 = makeLowpass(900);
  const len = Math.round(0.22 * SR);
  add(L, at, len, (t) => {
    const n = Math.random() * 2 - 1;
    const band = lp1(n) - lp2(n);
    const env = Math.exp(-t * 16) * (1 - Math.exp(-t * 400));
    return band * env * gain * 3;
  });
  add(R, at + 0.004, len, (t) => {
    const n = Math.random() * 2 - 1;
    const band = lp1(n) - lp2(n);
    const env = Math.exp(-t * 16) * (1 - Math.exp(-t * 400));
    return band * env * gain * 3;
  });
}

/** 贝斯：锯齿过一个温和低通，八分音符 */
function bass(at, freq, dur, gain = 0.2) {
  const lp = makeLowpass(420);
  let phase = 0;
  const len = Math.round(dur * SR);
  add(L, at, len, (t) => {
    phase += (2 * Math.PI * freq) / SR;
    const saw = ((phase / (2 * Math.PI)) % 1) * 2 - 1;
    const env = Math.min(1, t * 200) * Math.exp(-t * 3.2);
    return lp(saw) * env * gain;
  });
  add(R, at, len, (t) => {
    const saw = ((2 * Math.PI * freq * t / (2 * Math.PI)) % 1) * 2 - 1;
    const env = Math.min(1, t * 200) * Math.exp(-t * 3.2);
    return saw * env * gain * 0.85;
  });
}

/** 琶音拨弦：三角波 + 快速衰减 */
function pluck(at, freq, gain = 0.14, dur = 0.18) {
  let phase = 0;
  const len = Math.round(dur * SR);
  const one = (t) => {
    phase += (2 * Math.PI * freq) / SR;
    const p = (phase / (2 * Math.PI)) % 1;
    const tri = 4 * Math.abs(p - 0.5) - 1;
    return tri * Math.exp(-t * 22) * (1 - Math.exp(-t * 600));
  };
  add(L, at, len, one);
  add(R, at + 0.006, len, one);       // 轻微右声道延迟，做宽度
}

/** 铺底：三个微失真正弦叠置，慢起慢落 */
function pad(at, freqs, dur, gain = 0.09) {
  const len = Math.round(dur * SR);
  const gen = (t) => {
    let s = 0;
    for (const f of freqs) s += Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 1.003 * t) * 0.3;
    const env = Math.min(1, t / 0.35) * Math.min(1, (dur - t) / 0.5);
    return s * env * gain;
  };
  add(L, at, len, gen);
  add(R, at + 0.012, len, gen);
}

/** 上升噪声（转场/进入高潮前的 riser） */
function riser(at, dur, gain = 0.1) {
  const len = Math.round(dur * SR);
  const lp = makeLowpass(6000);
  add(L, at, len, (t) => {
    const n = Math.random() * 2 - 1;
    const env = Math.pow(t / dur, 2);
    return lp(n) * env * gain;
  });
  add(R, at, len, (t) => {
    const n = Math.random() * 2 - 1;
    return n * Math.pow(t / dur, 2) * gain * 0.8;
  });
}

/* ---------------------------------------------------------------- 乐句编排 */

// A 小调走四个和弦：Am / F / C / G（8 小节一循环：Am F C G Am F G G）
const CHORDS = [
  { root: 110.0, notes: [220.0, 261.63, 329.63], name: 'Am' },
  { root: 87.31, notes: [174.61, 220.0, 261.63], name: 'F' },
  { root: 130.81, notes: [261.63, 329.63, 392.0], name: 'C' },
  { root: 98.0, notes: [196.0, 246.94, 293.66], name: 'G' }
];
const PROG = [0, 1, 2, 3, 0, 1, 3, 3];

const bars = Math.ceil(DUR / BAR);
for (let b = 0; b < bars; b++) {
  const t0 = b * BAR;
  if (t0 >= DUR) break;
  const ch = CHORDS[PROG[b % PROG.length]];
  const bar8 = Math.floor(b / 8);           // 每 8 小节换一次强度

  // 铺底：每小节一次
  pad(t0, ch.notes, Math.min(BAR * 1.05, DUR - t0), 0.085);

  // 底鼓
  const full = !(b >= 28 && b < 36);        // 56–72s 抽空
  if (full) {
    for (let i = 0; i < 4; i++) if (t0 + i * BEAT < DUR) kick(t0 + i * BEAT, i === 0 ? 1.0 : 0.86);
  } else {
    kick(t0, 0.8); kick(t0 + 2 * BEAT, 0.7);
  }

  // 拍手（第 2、4 拍）
  if (bar8 >= 1 && full) {
    clap(t0 + BEAT, 0.2); clap(t0 + 3 * BEAT, 0.2);
  }

  // 踩镲
  if (full) {
    for (let i = 0; i < 8; i++) hat(t0 + (i * BEAT) / 2, i % 2 === 0 ? 0.11 : 0.07);
    if (bar8 >= 2) for (let i = 0; i < 16; i++) hat(t0 + (i * BEAT) / 4, i % 4 === 0 ? 0 : 0.045, 34);
  }

  // 贝斯：根音八分
  if (full) {
    const pattern = [0, 0, 7, 0, 0, 0, 7, 5];
    for (let i = 0; i < 8; i++) {
      const semi = pattern[i];
      const freq = ch.root * Math.pow(2, semi / 12) / 2;
      bass(t0 + (i * BEAT) / 2, freq, BEAT * 0.46, 0.19);
    }
  }

  // 琶音：十六分，往上跑到八度（40s 之后加一层高八度）
  const arpOrder = [0, 1, 2, 1, 0, 2, 1, 2];
  for (let i = 0; i < 16; i++) {
    const chordNote = ch.notes[arpOrder[i % arpOrder.length] % ch.notes.length];
    const oct = t0 + (i * BEAT) / 4;
    if (oct >= DUR) break;
    pluck(oct, chordNote * 2, bar8 === 0 ? 0.08 : 0.115, 0.16);
    if (bar8 >= 2 && i % 2 === 0) pluck(oct + 0.02, chordNote * 4, 0.05, 0.12);
  }
}

// 转场 riser：进主歌前、进高潮前、结尾前
riser(8 - 0.8, 0.8, 0.09);
riser(24 - 1.0, 1.0, 0.1);
riser(72 - 1.2, 1.2, 0.11);
riser(84 - 0.6, 0.6, 0.08);

// 收尾一击（84s）+ 全局淡出（88–90s）
kick(84, 1.1); clap(84, 0.3); pad(84, CHORDS[0].notes, 3.2, 0.12);

/* ---------------------------------------------------------------- 母带处理 */

const masterLP = makeLowpass(13500);
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const fade = t < 0.15 ? t / 0.15 : t > DUR - 2 ? Math.max(0, (DUR - t) / 2) : 1;
  // 软限幅，避免数字削顶
  const soft = (x) => Math.tanh(x * 1.15) / 1.15;
  L[i] = masterLP(soft(L[i])) * fade;
  R[i] = masterLP(soft(R[i])) * fade;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}

const norm = peak > 0 ? 0.72 / peak : 1;   // 峰值压到 -3dBFS 左右，后面还有 sidechain + loudnorm

const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + N * 4, 4);
buf.write('WAVE', 8);
buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(N * 4, 40);
let o = 44;
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(Math.round(clamp(L[i] * norm, -1, 1) * 32767), o); o += 2;
  buf.writeInt16LE(Math.round(clamp(R[i] * norm, -1, 1) * 32767), o); o += 2;
}
fs.mkdirSync(OUT.replace(/[/\\][^/\\]+$/, ''), { recursive: true });
fs.writeFileSync(OUT, buf);
console.log(`bgm -> ${OUT}  ${DUR}s @ ${BPM}bpm, ${bars} bars, peak ${(20 * Math.log10(0.72)).toFixed(1)} dBFS`);
