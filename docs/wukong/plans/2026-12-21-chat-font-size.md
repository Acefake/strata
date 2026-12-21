# 对话文字大小设置实现计划

1. 创建 `src/modules/chat/fontSize.ts` 与 `src/modules/chat/fontSize.test.ts`：实现字号合法范围校验（12–24px，默认 16px）、预设档位、步进增减与 `localStorage` 持久化。
2. 在 `src/main.ts` 中启动时应用 `--chat-font-size`，封装 `renderChatFontSizeControlHtml()` 接入桌面/手机单聊与群聊右上角，并绑定浮层开关、档位点击、步进、恢复默认与外部点击关闭事件。
3. 在 `src/ui/chat.css` 中将消息正文 `.group-msg-text` 改为消费 `var(--chat-font-size, 16px)`，并添加 `.chat-font-wrap` / `.chat-font-popover` 明暗主题样式。
4. 在 `src/locales/en.ts` 补充对应英文翻译。
5. 自审 diff 与边界条件。
