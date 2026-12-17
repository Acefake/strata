# 叠号 1.0 Implementation Plan

> **执行方式：** 主会话 run-plan，独立只读评审，不发布。

**Goal:** 从 Acefake/diehao 发布和更新 1.0.0，Windows 自动缓存，手动确认安装。

**Architecture:** Rust/Tauri 独立命令隔离下载与安装，共用缓存、互斥和校验。TypeScript 通过现有更新弹窗反馈状态。GitHub Actions 依旧生成 latest.json。

- [ ] 校验 package.json、package-lock.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock、src-tauri/tauri.conf.json 的版本，先确认旧值不通过，然后统一 1.0.0。在 .github/workflows/release.yml 校验 vX.Y.Z。
- [ ] src-tauri/src/updater.rs 仅查询本仓 GitHub，校验下载路径与摘要。src-tauri/src/lib.rs、src-tauri/build.rs、src-tauri/capabilities/manager.json 注册独立 prefetch_update，复用 download_to_updates_cache，不调用安装器。
- [ ] src/main.ts 用静默检查和 Windows 正式版条件调用 prefetch_update。src/locales/en.ts 补齐英文文案。手动安装时再次核对版本。
- [ ] website/app.js、website/index.html、website/guide.html 对齐下载源。README.md 和 README.en.md 沿用 YM 主页结构并保留项目使用说明。
- [ ] 运行 npm test、npm run build、cargo test --locked --manifest-path src-tauri/Cargo.toml，检查版本、仓库、清单、链接和下载确认分支。无真实新版本时不启动安装器。
