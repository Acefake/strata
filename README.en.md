<p align="center">
  <img src="public/logos/diehao-jade.png" width="128" alt="Strata" />
</p>

<h1 align="center">Strata</h1>

<p align="center">A workspace for multiple AI accounts, private chats and group conversations</p>

<p align="center">
  <a href="https://github.com/Acefake/Strata/releases"><img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat-square" alt="1.0.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-green?style=flat-square" alt="Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android%20%7C%20iOS-lightgrey?style=flat-square" alt="Windows, macOS, Android, iOS" />
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%7C%20TypeScript%20%7C%20Rust-4b32c3?style=flat-square" alt="Tauri 2, TypeScript, Rust" />
  <a href="https://github.com/Acefake/Strata/stargazers"><img src="https://img.shields.io/github/stars/Acefake/Strata?style=flat-square" alt="GitHub stars" /></a>
</p>

<p align="center">Strata is an unofficial fork of <a href="https://github.com/ldjx7/multi-agent-account-manager">Multi-Agent Account Manager</a>, independently maintained and released by Acefake.</p>

<p align="center">
  <a href="https://github.com/Acefake/Strata/releases"><strong>Download Strata</strong></a> ·
  <a href="docs/guide.en.md">User guide</a> ·
  <a href="https://github.com/Acefake/Strata/issues">Report an issue</a> ·
  <a href="README.md">简体中文</a>
</p>

---

## Accounts and conversations

- Sign in to multiple Muse, Hark, Cue, Xiaodou or Dot accounts with isolated sessions.
- Connect signed-in accounts or an OpenAI-compatible API to Built-in Brain. Use the plus button for a fresh chat and the sidebar to revisit earlier topics.
- Invite assistants to a group, mention a specific member or run a workflow in sequence.
- Save notes and connect MCP tools. Computer control requires separate activation.

## Screenshots

These screenshots show the workspace and group chat in an earlier version.

| Desktop workspace | Group chat |
| --- | --- |
| <img src="docs/screenshots/desktop-v05-overview.png" alt="Workspace" width="100%" /> | <img src="docs/screenshots/desktop-group-chat.png" alt="Group chat" width="100%" /> |

## Installation

Choose an installer from [Releases](https://github.com/Acefake/Strata/releases). Until the first release, run the app from source.

| Platform | File | Requirements |
| --- | --- | --- |
| macOS | `account-manager-macos-universal.dmg` | Apple Silicon & Intel (macOS 14.0+) |
| Windows | `account-manager-windows-x64-setup.exe` | x64 (Windows 10 / 11) |
| Android | `account-manager-android-universal-release.apk` | Universal ABI (Android 7.0+) |
| iOS | `account-manager-ios-unsigned.ipa` | Unsigned arm64 IPA (iOS 17.0+, self-sign) |
| Chrome / Edge Companion Extension | `account-manager-browser-extension.zip` | Load unpacked in Developer mode |

Windows release builds download and verify updates in the background. The installer starts only after you select **Install now**. Follow the prompts on macOS and Android. Sign the updated IPA yourself on iOS.

## Local Development

Requirements: Node.js 22+, Rust 1.85+, Go 1.25+ (for mobile embedded sing-box), Android SDK + NDK 26+ for Android, macOS + Xcode for iOS.

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
```

## Documentation

- [Full user and installation guide](docs/guide.en.md)
- [Build and release workflow](.github/workflows/release.yml)
- [Self-hosted sync server](sync-server)

## Feedback and contributions

Include your OS, Strata version and reproduction steps in [Issues](https://github.com/Acefake/Strata/issues). Redact account details, cookies and API keys from screenshots and logs.

## License and credits

This fork is based on the community edition of [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager). Proprietary Pro extensions from upstream releases are not included in this repository.

- [qybaihe/botark](https://github.com/qybaihe/botark): Reference for native protocol direct workbench patterns (Muse Noise+Protobuf, Hark, and rich media).
- [Resinat/Resin](https://github.com/Resinat/Resin): Reference for sticky-session `{account}` proxy pool routing and failover design.
- Open-sourced under [Apache-2.0](LICENSE) and active in the [LINUX DO](https://linux.do/) community.
