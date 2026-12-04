# design.md（模板）

> 本次需求的全局约束：边界、契约、不做的事。低频变更；每次改都要在 progress.md 记一条。

## 边界

- 只改移动端 Web 与对局交互；小程序端不在本次范围。
- 生产数据源为 MySQL；单测固定 H2（`application-test.yml`）。

## 契约

- 发言提交：`POST /api/matches/{id}/turns`，先过 `speech-check`；不合格 409 `SPEECH_REJECTED:*`。
- 房间加入：`POST /api/rooms/{code}/join {seat}`；同一用户一席；被占 409 `SEAT_TAKEN`。
- 短链：`POST /api/shortlinks {target}` → `{code, path, url}`；`GET /s/{code}` 302。

## 不做

- 不做实时语音房（只做浏览器语音转写）。
- 不改评分权重（rubric v3 冻结）。
