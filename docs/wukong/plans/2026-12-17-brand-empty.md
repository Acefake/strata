# 叠号图标与空状态 Implementation Plan

> **执行方式：** 主会话使用 run-plan，完成后只读评审。

**Goal:** 统一叠号品牌并隐藏零账号平台的会话列。

**Architecture:** TypeScript 和 React 共用现有平台判断。Tauri CLI 从蓝紫 PNG 导出系统图标。保留已有工作区修改，不提交，不改第三方标识。

## 图标

- [ ] 在 src/main.ts 用 renderAppLogo 返回带原类名的 img，引用 /logos/diehao-jade.png。index.html、website/index.html 和 website/guide.html 使用 PNG，网站副本放在 website/assets/app-logo.png。
- [ ] 更新 src-tauri/icons/icon.json，用 tauri icon src-tauri/icons/icon.json --fit contain 生成原生资源，浏览器 browser-extension/icons 下 32、64、128 像素图标复用对应输出。核对真实尺寸、透明度和旧引用。

## 空状态

- [ ] 临时 Node 测试提取 src/main.ts 实际判断和宽度函数，零账号时预期宽度为 0，有账号和全部会话应恢复原宽度。先验证失败。
- [ ] src/main.ts 中让 emptyFilterProvider 命中时列表宽度归零，使用 !filtered 控制列表和开关，保留已有手动收起偏好。src/ui/Workspace.tsx 按空平台条件显示 t("添加账号即可开始对话")，src/locales/en.ts 添加英文。
- [ ] 重跑判断测试、npm test 和 npm run build，检查构建资源、原生图标与新增按钮。源码检查无法验证真实系统缓存。
