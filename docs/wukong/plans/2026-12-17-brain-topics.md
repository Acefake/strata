# 内置大脑独立话题 Implementation Plan

> **执行方式：** 主会话 run-plan，独立只读评审，不提交。

**Goal:** 新话题不继承旧消息，左侧始终展开大脑话题。

**Architecture:** TypeScript 模板在 src/main.ts 的大脑行后插入同级按钮，src/ui/chat.css 负责缩进和高亮。复用现有 Tauri 命令与归档结构。

- [ ] Node 提取实际函数测试无历史、有历史、切换群聊、标题转义与草稿，先验证缺少 renderBrainTopics 时失败。
- [ ] 添加 renderBrainTopics(chat, active) 渲染当前及归档话题，使用 data-brain-topic 区分侧栏和原菜单。点击明确传入本机大脑标识，调用 switch_direct_chat_topic 和 switch_account，发送时禁用切换。
- [ ] clear_direct_chat 成功后隔离草稿和待发文件，关闭旧搜索。历史选择复用同一隔离逻辑。保持原有归档上限与普通会话行为。
- [ ] 复跑定向测试、npm test、npm run build。核对新增按钮与话题切换的命令参数、渲染及异常路径，真机验证边界单列。
