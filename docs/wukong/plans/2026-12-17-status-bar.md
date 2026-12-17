# 桌面底部状态栏实施计划

依据 [确认的设计](../specs/2026-12-17-status-bar-design.md) 在当前工作区执行，保留现有改动，不提交。沿用 React、Tauri 和 Rust。

1. 在 src-tauri/src/runtime_status.rs 补测试并实现进程树求和、日志容量与清空。Windows 复用锁定的 windows-sys，遍历根进程及子进程，按创建时间剔除复用 PID，读取 PrivateWorkingSetSize。慢查询放 spawn_blocking，失败返回 null。核对同一进程 Windows 计数器。
2. 在 src-tauri/src/lib.rs、build.rs、capabilities/manager.json 仅为 manager 注册 get_runtime_status 和 clear_runtime_logs。mcp_bridge.rs 接入服务启停、会话连接和工具结果，session_manager/tool_activity.rs 接入消息操作，日志使用固定事件与受限名称，VecDeque 最多 200 条。验证令牌不会出现在响应。
3. 在 src/ui/StatusBar.tsx 和 statusBar.css 实现常驻栏与上方详情，Workspace.tsx 挂载。面板最多 160px，由现有原生网页留白机制避让，状态独立刷新。测试格式化、运行状态、日志筛选及输入区布局。补中英文显示。
4. 运行 npm test、npm run build 和 cargo test --manifest-path src-tauri/Cargo.toml。Windows 缺公共控件清单时用已有临时测试运行器。通过本地数据回放检查页面切换、缩放、日志展开与清空、主题。自审关键调用方，独立只读评审后修复并复验。
