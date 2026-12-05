/**
 * 本地「慢模型」桩：接受连接后**永不回应**（也不主动断开），
 * 用来把 MatchService 的 AI 生成拖到 15 秒兜底阈值之后，验证超时兜底路径。
 *
 * 只监听 127.0.0.1。默认端口 18181。Ctrl+C 结束，或 `node slow-llm-stub.mjs --port=18181`。
 *
 * 预期：AiService 先跑分析（12s 超时）再跑生成（25s 超时），单步生成墙钟 ≈ 37s，
 * 于是 MatchService 的 15s 兜底必然先触发。
 */
import http from 'node:http';

const port = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=18181').split('=')[1]);
let held = 0;

const server = http.createServer((req, res) => {
  held++;
  const at = new Date().toISOString();
  console.log(`[slow-llm ${at}] ${req.method} ${req.url} → 挂起不回应（第 ${held} 条）`);
  req.on('close', () => console.log(`[slow-llm ${at}] 客户端放弃连接`));
  // 故意不 end / 不 destroy：让上游的 read timeout 生效
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[slow-llm] 监听 http://127.0.0.1:${port}/v1 （永不回应）`);
});
