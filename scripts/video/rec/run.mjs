/**
 * 录屏/截图 CLI
 *
 *   node scripts/video/rec/run.mjs <scene> [--base=http://127.0.0.1:18090] [--out=media/raw/self] [--keep]
 *
 * 每个场景在 scenes/<name>.mjs，默认导出 { viewport, run(ctx, opts) }。
 * --keep 保留浏览器（调试用，配合 --port 手动连）。
 */
import path from 'node:path';
import fs from 'node:fs';
import { launch, connect, makeCtx, sleep } from './harness.mjs';

const argv = process.argv.slice(2);
const sceneName = argv.find((a) => !a.startsWith('--'));
const flag = (name, def) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};
const has = (name) => argv.includes(`--${name}`);

if (!sceneName) {
  console.error('用法: node run.mjs <scene> [--base=...] [--out=...]');
  process.exit(2);
}

const base = flag('base', 'http://127.0.0.1:18090');
const outRoot = flag('out', 'D:/siyige/media/raw/self');
const port = Number(flag('port', 9333));
const sceneFile = path.resolve('scripts/video/rec/scenes', sceneName + '.mjs');
if (!fs.existsSync(sceneFile)) {
  console.error('没有这个场景: ' + sceneFile);
  process.exit(2);
}

const scene = (await import('file://' + sceneFile.replace(/\\/g, '/'))).default;
const outDir = path.join(outRoot, sceneName);
fs.mkdirSync(outDir, { recursive: true });

console.log(`[rec] scene=${sceneName} base=${base} out=${outDir}`);
const t0 = Date.now();
const { proc, port: p } = await launch({ port, ...(scene.viewport || {}) });
const cdp = await connect(p);
const ctx = await makeCtx({ cdp, base, outDir }).init(scene.viewport || {});
const results = { shots: [], casts: [] };

try {
  await scene.run(ctx, { base, outDir, results, flag, has });
  console.log(`[rec] OK ${((Date.now() - t0) / 1000).toFixed(1)}s  casts=${results.casts.length} shots=${results.shots.length}`);
} catch (e) {
  console.error('[rec] FAILED: ' + (e && e.stack ? e.stack : e));
  try { await ctx.shot('_error'); } catch {}
  process.exitCode = 1;
} finally {
  if (!has('keep')) {
    try { cdp.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(400);
  }
  fs.writeFileSync(path.join(outDir, '_run.json'), JSON.stringify({ scene: sceneName, base, startedAt: new Date(t0).toISOString(), results }, null, 2));
}
