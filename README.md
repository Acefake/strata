<p align="center">
  <img src="public/logos/diehao-jade.png" width="128" alt="叠境 Strata" />
</p>

<h1 align="center">叠境 Strata</h1>

<p align="center">多账号 AI 对话与群聊协作工作台</p>

<p align="center">
  <a href="https://github.com/Acefake/Strata/releases"><img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat-square" alt="1.0.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-green?style=flat-square" alt="Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android%20%7C%20iOS-lightgrey?style=flat-square" alt="Windows, macOS, Android, iOS" />
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%7C%20TypeScript%20%7C%20Rust-4b32c3?style=flat-square" alt="Tauri 2, TypeScript, Rust" />
  <a href="https://github.com/Acefake/Strata/stargazers"><img src="https://img.shields.io/github/stars/Acefake/Strata?style=flat-square" alt="GitHub stars" /></a>
</p>

<p align="center">叠境 Strata 是 <a href="https://github.com/ldjx7/multi-agent-account-manager">Multi-Agent Account Manager</a> 的非官方分支，由 Acefake 独立维护和发布。</p>

<p align="center">
  <a href="https://github.com/Acefake/Strata/releases"><strong>下载叠境 Strata</strong></a> ·
  <a href="docs/guide.md">使用指南</a> ·
  <a href="https://github.com/Acefake/Strata/issues">问题反馈</a> ·
  <a href="README.en.md">English</a>
</p>

---

## 管理账号与对话

- 在左侧选择 Muse、Hark、Cue、小豆或 Dot，分别登录多个账号。每个账号独立保存登录状态。
- 在「内置大脑」选择已登录的账号，或填写兼容 OpenAI 的 API。点击加号开启空白对话，在左侧切回历史话题。
- 将多个助手加入群聊，通过 @ 指定回答者，或配置工作流让成员依次处理任务。
- 用笔记本保存常用内容，通过 MCP 接入工具。电脑控制需要在设置中单独开启。

## 界面预览

以下为早期版本截图，展示工作台与群聊的使用场景。

| 桌面工作台 | 多助手群聊 |
| --- | --- |
| <img src="docs/screenshots/desktop-v05-overview.png" alt="工作台" width="100%" /> | <img src="docs/screenshots/desktop-group-chat.png" alt="群聊" width="100%" /> |

## 下载安装

在 [Releases](https://github.com/Acefake/Strata/releases) 选择对应平台的安装包。首次发布前可按下方步骤从源码运行。

| 平台 | 下载文件 | 架构 / 系统要求 |
| --- | --- | --- |
| macOS | `account-manager-macos-universal.dmg` | Apple Silicon & Intel（macOS 14.0+） |
| Windows | `account-manager-windows-x64-setup.exe` | x64（Windows 10 / 11） |
| Android | `account-manager-android-universal-release.apk` | 通用 ABI（Android 7.0+） |
| iOS | `account-manager-ios-unsigned.ipa` | arm64 未签名安装包（iOS 17.0+，需自签） |
| Chrome 浏览器伴侣扩展 | `account-manager-browser-extension.zip` | Chrome / Edge 解压安装（开发者模式） |

Windows 正式版会在后台下载并校验更新包。点击「立即安装」后才会启动安装器。macOS 和 Android 按应用提示更新，iOS 下载 IPA 后需自行签名。

## 本地开发

环境要求：Node.js 22+、Rust 1.85+；移动端内置 sing-box 编译需 Go 1.25+；Android 构建需配置 Android SDK 与 NDK 26+；iOS 构建需在 macOS 上安装 Xcode。

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
```

## 相关文档

- [完整使用与安装指南](docs/guide.md)
- [构建与发版流程](.github/workflows/release.yml)
- [自托管同步服务](sync-server)

## 反馈与贡献

请在 [Issues](https://github.com/Acefake/Strata/issues) 提供系统、叠境 Strata 版本和复现步骤。提交截图或日志前请遮挡账号、Cookie 和 API Key。

## 许可与署名

本分支基于 [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager) 的开源社区版开发。上游官方发行版可能包含的闭源 Pro 扩展不随本仓库提供。

- [qybaihe/botark](https://github.com/qybaihe/botark)：参考了其原生协议直连工作台思路，用于完善 Muse（Noise + Protobuf）、Hark 原生会话收发及富媒体协议回传能力。
- [Resinat/Resin](https://github.com/Resinat/Resin)：参考了其代理池网关的粘性路由（Sticky Session）与 `{account}` 会话分流设计，用于构建叠境 Strata 内置路由器代理池与故障自动转移机制。
- 本项目已加入并致谢 [LINUX DO](https://linux.do/) 开源社区，基于 [Apache-2.0](LICENSE) 协议开源。
