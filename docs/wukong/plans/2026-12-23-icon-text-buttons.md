# 图标 + 文字按钮统一（第一轮）实施计划

对应规格：`docs/wukong/specs/2026-12-23-icon-text-buttons-design.md`

## 步骤

1. **图标常量**：`scripts/ui-icons.ts` 新增 `ICON_SAVE`、`ICON_CHECK`、`ICON_KEY`、`ICON_SPINNER`、`ICON_OPEN`、`ICON_PLUG`、`ICON_MODEL`、`ICON_MONITOR_CTRL`、`ICON_NETWORK_API`；`src/main.ts` 解构处同步加入。验证：`npm run build` 无类型错误。
2. **辅助函数**：`src/main.ts` 新增 `btnLabel(icon, text)`。验证：构建通过。
3. **CSS**：`src/styles.css` 末尾追加一段按钮布局规则（inline-flex、gap、图标尺寸、旋转动画、focus-visible）。验证：构建通过，目视按钮高度不变。
4. **应用到界面**（只改标签，不动 id/class/事件）：
   - 弹窗底部：`#modal-cancel-btn`（X + 取消/关闭）、保存/确认/提交按钮（Save/Check + 文字，保存中用 Spinner）。
   - 设置「模型与调度」页签与 MCP 扩展页按钮。
   - 聊天与 Bot 顶栏、工作流模式条、输入区。
   - `src/ui/StatusBar.tsx` 文本按钮加图标。
5. **验证**：`npm run build`、`npm test`；用脚本统计范围内残留的纯文字按钮；`tauri dev` 目测。
6. **自审**：`git diff` 过一遍，未改的界面记录到第二轮清单。

## 不做

提交与推送；运营中心、代理池、账号弹窗、笔记本、技能中心；配色与文案调整。
