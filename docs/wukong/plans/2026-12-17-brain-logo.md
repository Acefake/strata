# 内置大脑 Logo Implementation Plan

> **执行方式：** 主会话按 run-plan 实施，完成后只读评审。

**Goal:** 在三个入口显示同一枚可呼吸的标识。

**Architecture:** 使用独立 SVG 与 CSS 关键帧，React 和字符串模板通过 img 加载。无依赖、状态和事件变更，不提交。

- [ ] 创建 public/logos/brain.svg。用对称路径与渐变绘制脑形，在 @media (prefers-reduced-motion: no-preference) 中使用 animation: breathe 3.6s ease-in-out infinite。预览 26、20、18 像素和放大效果。纯视觉改动用渲染预览检查。
- [ ] src/ui/Workspace.tsx 中用 <img src="/logos/brain.svg" width="26" height="26" alt="" /> 替换侧栏 Brain，保留状态点。src/main.ts 中在通讯录分组和手机入口复用此资源，保留群操作 ICON_BRAIN。
- [ ] 运行 npm test 与 npm run build，核对三处引用、dist/logos/brain.svg 和静态回退。预览不覆盖真机交互。
