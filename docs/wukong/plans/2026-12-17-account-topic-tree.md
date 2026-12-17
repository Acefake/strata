# 桌面账号历史对话树实施计划

依据 [设计稿](../specs/2026-12-17-account-topic-tree-design.md)，在现有 TypeScript 会话列表中实施。沿用已有 Tauri 命令、Lucide 图标、国际化和主题变量。保留工作区原有改动，不提交。

1. 在 `src/ui/accountTopics.test.ts` 先写 Vitest 用例，再在 `src/ui/accountTopics.ts` 实现按账号隔离的展开状态和话题排序。使用 `expanded.get(key) ?? active`，复制历史后按更新时间降序，默认 `slice(0, 5)`。运行 `npx vitest run src/ui/accountTopics.test.ts` 验证测试先失败再通过。
2. 在 `src/main.ts` 的 renderDesktopChatsTab 中用已有 directChatMap 为轻量单聊和外部成员生成同一组按钮，取代 renderBrainTopics。以 `providerId + ":" + uuid` 为键，在账号行内放独立箭头，行外放子项。更新 `src/ui/chat.css`、`scripts/ui-icons.ts` 和 `src/locales/en.ts`，提供图标、时间、截断、焦点和中英文标签。
3. 在桌面列表事件中阻止箭头冒泡。子项切换复用 callCommand 和 changeDirectTopic。跨账号等待 switch_account 成功，核对 navSwitchGen、最新 activeAccount 和目标 ID，保护发送中状态及草稿。展开和查看更多只更新界面。
4. 运行 `node_modules/.bin/tsc.cmd --noEmit`、`npm.cmd test` 和 Vite 构建。用 Chromium 加载实际模板、样式和模拟会话，验证折叠、更多、切换目标、失败与窄屏。核对 diff、调用方并做只读独立评审。
