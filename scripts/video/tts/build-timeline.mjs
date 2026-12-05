/**
 * 把旁白音频「塞进」分镜窗口，产出唯一一份时间轴 + SRT + 整轨配音。
 *
 * 为什么要有这一步：字幕不准，十有八九是因为「按镜头时长平均分」而不是按语音实测时长。
 * 这里先量每条 mp3 的真实时长，再决定要不要 atempo 微压，最后按放置点算字幕起止，
 * 画面字幕与 .srt 都从这一份 timeline.json 生成 —— 两边天然一致。
 *
 * 用法：
 *   node scripts/video/tts/build-timeline.mjs --dir=media/out/main255 [--write-vo]
 *
 * 产出：
 *   <dir>/timeline.json   每句的 beatStart / placeAt / atempo / 实际时长 / 字幕区间
 *   <dir>/main-2m55.srt   与画面同一时间轴
 *   <dir>/vo-full.wav     48k 立体声整轨（--write-vo 时）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};
const dir = arg('dir', 'media/out/main255');
const beatsFile = arg('beats', '');
const srtName = arg('srt', 'main-2m55.srt');
const voOut = arg('vo-out', 'vo-full.wav');
const voIn = arg('vo-dir', 'vo');
const linesName = arg('lines', 'lines.json');
const voDir = path.join(dir, voIn);
const writeVo = process.argv.includes('--write-vo');

/** 分镜窗口：默认取 2:55 的 18 镜（与 docs/分镜-主片-2m55-2026-12-05.md 一致）；--beats=xxx.json 可换成别的版本 */
const BEATS_DEFAULT = [
  { id: '01', start: 0, dur: 6 },
  { id: '02', start: 6, dur: 7 },
  { id: '03', start: 13, dur: 7 },
  { id: '04', start: 20, dur: 7 },
  { id: '05', start: 27, dur: 13 },
  { id: '06', start: 40, dur: 12 },
  { id: '07', start: 52, dur: 10 },
  { id: '08', start: 62, dur: 10 },
  { id: '09', start: 72, dur: 8 },
  { id: '10', start: 80, dur: 10 },
  { id: '11', start: 90, dur: 8 },
  { id: '12', start: 98, dur: 12 },
  { id: '13', start: 110, dur: 10 },
  { id: '14', start: 120, dur: 10 },
  { id: '15', start: 130, dur: 10 },
  { id: '16', start: 140, dur: 10 },
  { id: '17', start: 150, dur: 10 },
  { id: '18', start: 160, dur: 15 }
];
const BEATS = beatsFile
  ? JSON.parse(fs.readFileSync(beatsFile, 'utf8').replace(/^\uFEFF/, ''))
  : BEATS_DEFAULT;

const TOTAL = BEATS.reduce((a, b) => Math.max(a, b.start + b.dur), 0);

const probe = (f) =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());

const lines = JSON.parse(fs.readFileSync(path.join(voDir, linesName), 'utf8').replace(/^\uFEFF/, ''));
const byId = new Map(lines.map((l) => [String(l.id), l]));

const items = [];
for (const b of BEATS) {
  const src = path.join(voDir, `${b.id}.mp3`);
  if (!fs.existsSync(src)) throw new Error(`缺配音文件：${src}`);
  const raw = probe(src);
  const placeAt = b.start + (b.start === 0 ? 0.6 : 0.4);
  const room = b.start + b.dur - placeAt - 0.5;           // 该窗口里能给旁白用的时长
  let atempo = 1;
  if (raw > room) atempo = Math.min(1.18, raw / room);     // 最多压 18%，再多就该改文案了
  const out = raw / atempo;
  if (out > room + 0.05) {
    console.warn(`[warn] ${b.id} 旁白 ${raw.toFixed(2)}s 压到 ${out.toFixed(2)}s 仍超出窗口 ${room.toFixed(2)}s —— 建议改文案或加长镜头`);
  }
  items.push({
    id: b.id,
    text: byId.get(b.id)?.text || '',
    beatStart: b.start,
    beatDur: b.dur,
    placeAt: Number(placeAt.toFixed(3)),
    raw: Number(raw.toFixed(3)),
    atempo: Number(atempo.toFixed(4)),
    dur: Number(out.toFixed(3)),
    srtStart: Number((placeAt - 0.25).toFixed(3)),
    srtEnd: Number((placeAt + out + 0.25).toFixed(3))
  });
}

const timeline = {
  generatedAt: new Date().toISOString(),
  totalSec: TOTAL,
  voice: arg('voice', 'zh-CN-YunxiNeural'),
  note: '字幕与画面字幕条都从本文件生成；srtStart/srtEnd 已含 ±0.25s 呼吸',
  items
};
fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(timeline, null, 2), 'utf8');

const ts = (t) => {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0').replace('.', ',')}`;
};
const srt = items
  .map((it, i) => `${i + 1}\n${ts(it.srtStart)} --> ${ts(it.srtEnd)}\n${it.text}\n`)
  .join('\n');
fs.writeFileSync(path.join(dir, srtName), srt, 'utf8');

for (const it of items) {
  console.log(`${it.id}  beat ${String(it.beatStart).padStart(3)}s +${it.beatDur}s  vo ${it.raw.toFixed(2)}s -> ${it.dur.toFixed(2)}s (atempo ${it.atempo})  字幕 ${it.srtStart}~${it.srtEnd}`);
}

if (writeVo) {
  const inputs = [];
  const filters = [];
  items.forEach((it, i) => {
    inputs.push('-i', path.join(voDir, `${it.id}.mp3`));
    const delayMs = Math.round(it.placeAt * 1000);
    filters.push(
      `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,atempo=${it.atempo},` +
      `adelay=${delayMs}|${delayMs},apad=whole_dur=${TOTAL}[a${i}]`
    );
  });
  const mixIn = items.map((_, i) => `[a${i}]`).join('');
  filters.push(`${mixIn}amix=inputs=${items.length}:duration=longest:normalize=0[vo]`);
  const out = path.join(dir, voOut);
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[vo]', '-ar', '48000', '-ac', '2', '-t', String(TOTAL),
    out
  ], { stdio: 'inherit' });
  console.log(`vo-full.wav -> ${out}  (${probe(out).toFixed(2)}s)`);
}

