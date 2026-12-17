# 代理池管理迁入设置

1. 在 src/ui/Workspace.tsx 移除代理池导航，在 src/main.ts 移除独立列表和旧入口，复用设置分类、搜索和弹窗外壳。
2. 在 src/main.ts 整理代理池表单和保存、删除、返回逻辑，在 src/ui/settings.css 调整滚动和窄窗布局，在 src/locales/en.ts 同步英文。
3. 运行 npm run build 和 npm test。用模拟 Tauri 数据回放设置切换、代理池增删改、账号绑定、错误和前置代理保存，检查英文及窄窗口。
