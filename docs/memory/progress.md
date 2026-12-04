# progress.md（模板）

> 所有**确定性**改动都追加到这里：合并、修复、口径变更、部署、回滚。
> 一条一行，带日期与证据；不要写「大概/可能」。

## 2026-12-05

- [修复] 余额不足不再留下空对局：create 在预扣失败时回滚（`Store.deleteMatch`）；证据：prod 零余额创建 409 + `sy_match` 无新行；单测 `MatchServiceTest.余额不足不会留下空对局`
- [修复] 单人页进入时清空待选席位（`debate.clearSeats()`）；证据：prod 访问 B2 对局后回 `#/solo` 显示「未选择」
- [部署] 发布 `b5912c1`；predeploy 5 层通过；verify_prod_full 22/22；回滚包 `siyige.jar.bak-*`

## 待确认

- 短链域名（自定义域名解析未定）
- 多人房弱网压测（未开始）
