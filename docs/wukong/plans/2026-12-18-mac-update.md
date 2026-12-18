# Mac 更新修复和发布

1. 在 src/main.ts 和 src-tauri/src/lib.rs 打通 macOS 更新选项与预下载命令。
2. 在 src-tauri/src/updater.rs 复用下载缓存、校验清单与安装包并打开 PKG。运行 cargo test 和 npm test、npm run build。
3. 在 .github/workflows/release.yml 调用 scripts/release-manifest.py。核对版本文件，隔离其他改动，发布标签并下载核验附件。
