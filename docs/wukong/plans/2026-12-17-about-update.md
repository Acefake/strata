# 关于与更新实施计划

1. 在 src/main.ts 复用更新结果和事件，增加版本记录、下载偏好和升级说明。通过模拟版本切换验证首次安装及重复启动。
2. 在 src/main.ts、scripts/ui-icons.ts、src/ui/settings.css、src/locales/en.ts 实现参考卡片、图标、链接、双语及离线许可。保留已有更新安装状态。
3. 执行 npx tsc --noEmit、npm test 和 Vite 构建。在浏览器用模拟 Tauri 检查更新、下载、重启、链接和布局。禁止实际安装。自审并请求只读评审。
