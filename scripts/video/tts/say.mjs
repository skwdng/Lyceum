/**
 * Edge 神经语音合成（微软 Edge「大声朗读」同一套端点，无需 key）。
 *
 * 为什么换掉 Huihui：Windows 自带的中文 SAPI 只有 Huihui / Kangkang / Yaoyao，都是老的拼接音，
 * 念宣传片旁白一股播报机味。Edge 的 zh-CN 神经音（Xiaoxiao / Yunxi / Xiaoyi / Yunjian …）
 * 是端到端的，气口与语调自然得多，还支持 rate/pitch/volume。
 *
 * 用法：
 *   # 先看有哪些音
 *   node scripts/video/tts/say.mjs --list=zh-CN
 *
 *   # 单句
 *   node scripts/video/tts/say.mjs --voice=zh-CN-YunxiNeural --rate=+8% \
 *        --text="一场辩论，缺的不是勇气，是对手。" --out=media/out/v3/vo/line01.mp3
 *
 *   # 批量（lines.json: [{"id":"01","text":"…","rate":"+8%","pitch":"+0Hz"}]）
 *   node scripts/video/tts/say.mjs --json=media/out/main255/vo/lines.json \
 *        --outdir=media/out/main255/vo --voice=zh-CN-YunxiNeural --rate=+8%
 *
 * 注意：msedge-tts 的 toFile() 只会把音频写成 `audio.mp3`（同目录覆盖），
 * 想自定义文件名必须走 toStream() 自己 pipe —— 这里就是这么做的。
 */
import fs from 'node:fs';
import path from 'node:path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};

const tts = new MsEdgeTTS();
const listFilter = arg('list', '');

if (listFilter) {
  const voices = await tts.getVoices();
  const hit = voices.filter((v) => v.Locale.startsWith(listFilter));
  for (const v of hit) console.log(`${v.ShortName}\t${v.Gender}\t${v.Locale}\t${v.FriendlyName || ''}`);
  console.log(`-- total ${hit.length}`);
  process.exit(0);
}

const voice = arg('voice', 'zh-CN-YunxiNeural');
const rate = arg('rate', '+0%');
const pitch = arg('pitch', '+0Hz');
const volume = arg('volume', '+0%');
const outdir = arg('outdir', '');
const jsonFile = arg('json', '');
const text = arg('text', '');

async function synth(text_, outFile, opt = {}) {
  await tts.setMetadata(opt.voice || voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const { audioStream } = tts.toStream(text_, {
    rate: opt.rate || rate,
    pitch: opt.pitch || pitch,
    volume: opt.volume || volume
  });
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(outFile);
    audioStream.on('data', (d) => ws.write(d));
    audioStream.on('error', reject);
    audioStream.on('end', () => ws.end(resolve));
    ws.on('error', reject);
  });
  const size = fs.statSync(outFile).size;
  if (size < 1000) throw new Error(`合成结果可疑（${size} B）：${outFile}`);
  console.log(`  vo -> ${path.basename(outFile)} (${size} B)`);
  return outFile;
}

if (jsonFile) {
  // Windows PowerShell 5.1 的 Set-Content -Encoding utf8 带 BOM，JSON.parse 会炸，先剥
  const items = JSON.parse(fs.readFileSync(jsonFile, 'utf8').replace(/^\uFEFF/, ''));
  const dir = outdir || path.dirname(jsonFile);
  for (const it of items) {
    const name = /\.mp3$/i.test(it.id) ? it.id : `${it.id}.mp3`;
    await synth(it.text, path.join(dir, name), it);
  }
  console.log(`done: ${items.length} files -> ${dir}`);
} else if (text) {
  await synth(text, arg('out', path.join('media/out/v3/vo', 'line.mp3')));
} else {
  console.error('需要 --text= 或 --json= 或 --list=zh-CN');
  process.exit(2);
}
process.exit(0);
