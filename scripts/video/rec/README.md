# scripts/video/rec — 无头 Chrome 录屏/截图台架

介绍片的 15 条素材本质是「产品页面上的一次可重复操作」。与其让用户开 OBS 手录，
不如用 CDP 驱动 headless Chrome：分辨率恒定、无通知弹窗、同一段随时重录。

## 跑一个场景

```powershell
# 本地实例（H2 + 模板 AI，不烧真模型 token）
node scripts\video\rec\run.mjs match\s04_speech --base=http://127.0.0.1:18090 --out=D:\siyige\media\raw\self

# 自检（登录 → 截图 → 录 5 秒 → 合成 mp4）
node scripts\video\rec\run.mjs probe --base=http://127.0.0.1:18090 --out=D:\siyige\media\raw\self

# DOM 侦察：把页面可点元素 dump 成 json + png
node scripts\video\rec\run.mjs _inspect --path="#/solo" --login=1 --account=你的账号
```

`--port=` 换 Chrome 调试端口（多人并行时必改，默认 9333）。

## 场景文件

`scenes/<组>/<名字>.mjs`，默认导出：

```js
export default {
  viewport: { width: 1920, height: 1080, mobile: false, scale: 1 },
  async run(ctx, { results, flag, has }) { /* ... */ }
};
```

## ctx API（harness.mjs）

| 方法 | 说明 |
|---|---|
| `ctx.nav('#/solo', {wait})` | 走 hash 路由并注入假光标 |
| `ctx.login(account, password)` | 页面内 fetch 登录，token 写 localStorage；返回 `{ok,status}` |
| `ctx.apiPost(path, body)` / `ctx.apiGet(path)` | 页面内带 token 打后端（造数据用） |
| `ctx.clickSel(sel, {settle})` | 选择器点击（自动 scrollIntoView + 假光标 + 波纹） |
| `ctx.clickText(text, {exact,nth,settle})` | **按可见文本点**，取最深命中元素；Vue 页面首选 |
| `ctx.type(sel, text, {cps})` | 逐字符输入（真 keydown/char 事件，触发 v-model） |
| `ctx.press('Enter')` / `ctx.scroll(dy)` / `ctx.scrollIn(sel,dy)` | 键盘 / 页面滚动 / 容器内滚动 |
| `ctx.shot(name, {full})` | PNG 截图到 `<out>/<scene>/<name>.png`，`full:true` 截整页 |
| `ctx.startCast(tag)` / `ctx.stopCast('x.mp4')` | Page.startScreencast 录屏；静态页面不产生帧属正常（帧率跟重绘走，打字/滚动时约 30fps） |
| `ctx.wait(ms)` / `ctx.moveTo(x,y)` / `ctx.rectOf(sel)` | 等 / 移动假光标 / 取元素中心坐标 |

## 已知选择器（2026-12-05 实测）

- 侧栏导航：`<a>` 文本 `单人辩论 / 多人辩论 / 对局 / 离线对练 / 热辩榜 / 能力分析 / 辩论记录 / 皮肤 / 讨论社区 / 视频 / 消息 / 好友 / 通知 / 我的`
- 题库：`.chip`（`全部26 / 科技8 / 教育6 / 价值5 / 自定义`，难度 `全部/新手/进阶/竞赛`），题卡右侧 `.go`（文本 `开练 →`），搜索框 `input.inp`
- 选座面板：`div.panel.seat-panel`，席位 `.seat`（A1–A4/B1–B4），预设 `.preset`（只练一辩/只练二辩/一辩+二辩/己方四人/正反全占），底部主按钮文本含 `进入对局`
- 对局页：输入框 `textarea[placeholder^="写下这一段"]`，按钮 `结束发言`（`.act-end`）/`发送`（`.act-send`）/`催一下`/`🎤 语音`/`📋 材料`/`退出✕`
- 提示词片：`.assist-hint`（右侧一列，点一下插入输入框）
- 社区：`/api/community/posts` 空库时前端是空态，需要先 `ctx.apiPost('/api/community/posts', {title, content, tags:[...]})` 造几条

## 踩坑记录

- **注册必须带手机号**：`POST /api/auth/register {account,password,phone}`，缺 phone 返回 `INVALID_PARAM: 手机号不能为空`。
- **不要用 `--headless` 判断帧率**：静态页面 screencast 只在重绘时出帧，看到 10fps 不代表性能差；持续打字/滚动时实测 32–34fps。
- **`--path=#/solo` 别写成 `%23`**：会落到未知路由被重定向。
- 场景里的 `ct.x` 都是视口坐标；页面滚动后用 `rectOf` 重新取，别缓存坐标。
