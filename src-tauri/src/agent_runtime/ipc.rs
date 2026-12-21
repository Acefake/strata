use super::*;
#[derive(serde::Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
  List,
  Discover {
    server: String,
  },
  #[cfg(desktop)]
  Export {
    body: String,
  },
  Create {
    root: String,
    agent: String,
    mcp: String,
    title: String,
  },
  ImportLegacy {
    conversation_id: String,
    root: String,
    agent: String,
    mcp: String,
  },
  LegacyHistory {
    session: String,
    limit: Option<i64>,
  },
  Page {
    session: String,
    before: Option<i64>,
  },
  SubscribeRun {
    id: String,
    after: i64,
  },
  Send {
    session: String,
    input: String,
    retry: Option<String>,
    edit: Option<bool>,
    #[serde(default)]
    options: actions::Options,
  },
  SpawnSubagent {
    session: String,
    parent_run_id: String,
    input: String,
    allowed_tools: Option<Vec<String>>,
    max_tool_calls: Option<u32>,
  },
  ChildRuns {
    parent_run_id: String,
  },
  Decide {
    id: String,
    call: String,
    allow: bool,
  },
  Cancel {
    id: String,
  },
  Branches {
    session: String,
  },
  CreateBranch {
    session: String,
    from_run: Option<String>,
    name: String,
  },
  SwitchBranch {
    session: String,
    branch_id: String,
  },
  Artifacts {
    session: String,
  },
  SaveArtifact {
    session: String,
    run_id: Option<String>,
    kind: String,
    name: String,
    mime: String,
    body: String,
  },
  Checkpoints {
    session: String,
  },
  CreateCheckpoint {
    session: String,
    summary: String,
  },
  WorkspaceConfig {
    session: String,
  },
  UpsertWorkspaceSkill {
    session: String,
    skill_id: String,
    version: String,
    title: String,
    instructions: String,
    enabled: bool,
  },
  UpsertWorkspaceMcp {
    session: String,
    server_id: String,
    credential_ref: String,
    allowed_tools: Vec<String>,
    enabled: bool,
  },
  RevokeWorkspacePermissions {
    session: String,
    server_id: Option<String>,
  },
  RestoreWorkspacePolicy {
    session: String,
    allowed_tools: Vec<String>,
    max_tool_calls: u32,
  },
  InstallPlugin {
    session: String,
    manifest: policy::PluginManifest,
  },
  UninstallPlugin {
    session: String,
    plugin_id: String,
  },
}

#[tauri::command]
pub async fn agent_workspace(
  app: tauri::AppHandle,
  webview: tauri::Webview,
  runtime: State<'_, Arc<Runtime>>,
  mgr: State<'_, Arc<SessionManager>>,
  request: Request,
) -> std::result::Result<Value, String> {
  if webview.label() != "manager" {
    return Err("仅管理窗口可访问工作区".into());
  }
  handle(app, runtime.inner().clone(), mgr.inner().clone(), request)
    .await
    .map_err(|e| e.to_string())
}

async fn handle(
  app: tauri::AppHandle,
  rt: Arc<Runtime>,
  mgr: Arc<SessionManager>,
  request: Request,
) -> Result<Value> {
  use Request::*;
  match request {
    #[cfg(desktop)]
    Export { body } => {
      use tauri_plugin_dialog::DialogExt;
      if body.len() > 128000 {
        return Err("报告过长".into());
      }
      let file = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md"])
        .set_file_name("Report.md")
        .blocking_save_file();
      if let Some(path) = file.and_then(|p| p.into_path().ok()) {
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
          return Err("请选择 .md 文件".into());
        }
        std::fs::write(&path, body)?;
        return Ok(json!(path));
      }
      return Ok(Value::Null);
    }
    Page { session, before } => {
      return Ok(json!(rt.with(|db| db.page(&session, before.unwrap_or(i64::MAX)))?))
    }
    SubscribeRun { id, after } => return Ok(json!(rt.with(|db| db.events(&id, after))?)),
    Decide { id, call, allow } => rt.signal(&app, &id, Some((&call, allow)))?,
    Cancel { id } => rt.signal(&app, &id, None)?,
    ChildRuns { parent_run_id } => return Ok(json!(rt.with(|db| db.child_runs(&parent_run_id))?)),
    Branches { session } => return Ok(json!(rt.with(|db| db.branches(&session))?)),
    CreateBranch {
      session,
      from_run,
      name,
    } => {
      let id = rt.with(|db| db.create_branch(&session, from_run.as_deref(), &name))?;
      let _ = app.emit_to("manager", "agent-run-changed", &session);
      return Ok(json!(id));
    }
    SwitchBranch { session, branch_id } => {
      rt.with(|db| db.switch_branch(&session, &branch_id))?;
      let _ = app.emit_to("manager", "agent-run-changed", &session);
    }
    Artifacts { session } => return Ok(json!(rt.with(|db| db.list_artifacts(&session))?)),
    SaveArtifact {
      session,
      run_id,
      kind,
      name,
      mime,
      body,
    } => {
      let id = rt.with(|db| db.save_artifact(&session, run_id.as_deref(), &kind, &name, &mime, &body))?;
      return Ok(json!(id));
    }
    Checkpoints { session } => return Ok(json!(rt.with(|db| db.list_checkpoints(&session))?)),
    CreateCheckpoint { session, summary } => {
      let id = rt.with(|db| db.create_checkpoint(&session, &summary))?;
      return Ok(json!(id));
    }
    WorkspaceConfig { session } => {
      return Ok(rt.with(|db| db.workspace_config(&session))?);
    }
    UpsertWorkspaceSkill {
      session,
      skill_id,
      version,
      title,
      instructions,
      enabled,
    } => {
      rt.with(|db| db.upsert_workspace_skill(&session, &skill_id, &version, &title, &instructions, enabled))?;
    }
    UpsertWorkspaceMcp {
      session,
      server_id,
      credential_ref,
      allowed_tools,
      enabled,
    } => {
      rt.with(|db| db.upsert_workspace_mcp(&session, &server_id, &credential_ref, &allowed_tools, enabled))?;
    }
    RevokeWorkspacePermissions { session, server_id } => {
      let active_ids = rt.with(|db| db.revoke_workspace_permissions(&session, server_id.as_deref()))?;
      rt.cancel_runs(&app, &active_ids);
      let _ = app.emit_to("manager", "agent-run-changed", &session);
    }
    RestoreWorkspacePolicy {
      session,
      allowed_tools,
      max_tool_calls,
    } => {
      rt.with(|db| db.restore_workspace_policy(&session, &allowed_tools, max_tool_calls))?;
      let _ = app.emit_to("manager", "agent-run-changed", &session);
    }
    InstallPlugin { session, manifest } => {
      rt.with(|db| db.install_plugin(&session, &manifest))?;
      let _ = app.emit_to("manager", "agent-run-changed", &session);
    }
    UninstallPlugin { session, plugin_id } => {
      rt.with(|db| db.uninstall_plugin(&session, &plugin_id))?;
      let _ = app.emit_to("manager", "agent-run-changed", &session);
    }
    LegacyHistory { session, limit } => {
      return Ok(json!(
        rt.with(|db| db.legacy_history(&session, limit.unwrap_or(200)))?
      ))
    }
    List => {
      let (agents, servers) = mgr.workspace_sources().await;
      let legacy = mgr.chat_list_summaries().await;
      return Ok(json!({
        "sessions": rt.with(|db| db.sessions())?,
        "agents": agents.iter().map(|a| json!({"id": a.id, "name": a.name, "model": a.model})).collect::<Vec<_>>(),
        "servers": servers.iter().map(|s| json!({"id": s.id, "name": s.name})).collect::<Vec<_>>(),
        "legacyConversations": legacy.summaries,
      }));
    }
    Create {
      root,
      agent,
      mcp,
      title,
    } => {
      let (agents, servers) = mgr.workspace_sources().await;
      if !agents.iter().any(|a| a.id == agent) || (!mcp.is_empty() && !servers.iter().any(|s| s.id == mcp)) {
        return Err("执行器或工具不可用".into());
      }
      if root.is_empty() && !title.trim().is_empty() && title.len() <= 300 {
        return Ok(json!(rt.with(|db| db.create("", &agent, &mcp, title.trim()))?));
      }
      let path = PathBuf::from(&root);
      if !path.is_absolute() || !path.is_dir() || title.trim().is_empty() || title.len() > 300 {
        return Err("请选择项目目录并填写会话名称".into());
      }
      let path = path.canonicalize()?;
      return Ok(json!(rt.with(|db| db.create(
        path.to_str().ok_or("无效路径")?,
        &agent,
        &mcp,
        title.trim()
      ))?));
    }
    ImportLegacy {
      conversation_id,
      root,
      agent,
      mcp,
    } => {
      let (agents, servers) = mgr.workspace_sources().await;
      if !agents.iter().any(|a| a.id == agent) || (!mcp.is_empty() && !servers.iter().any(|s| s.id == mcp)) {
        return Err("执行器或工具不可用".into());
      }
      let path = PathBuf::from(&root);
      if !path.is_absolute() || !path.is_dir() {
        return Err("请选择项目目录".into());
      }
      let path = path.canonicalize()?;
      let (title, _kind, rows) = mgr.legacy_conversation_for_migration(&conversation_id).await?;
      let id = rt.with(|db| {
        db.import_legacy(
          path.to_str().ok_or("无效路径")?,
          &agent,
          &mcp,
          &title,
          &conversation_id,
          &rows,
        )
      })?;
      let _ = app.emit_to("manager", "agent-run-changed", &id);
      return Ok(json!(id));
    }
    Discover { server } => {
      let (_, servers) = mgr.workspace_sources().await;
      let config = servers.iter().find(|s| s.id == server).ok_or("MCP 服务已停用")?;
      return Ok(json!(crate::mcp_bridge::list_server_tools(config).await?));
    }
    Send {
      session,
      input,
      retry,
      edit,
      options,
    } => {
      let (root, agent, mcp) = rt.with(|db| db.binding(&session))?;
      let (agents, servers) = mgr.workspace_sources().await;
      let agent = agents
        .into_iter()
        .find(|a| a.id == agent)
        .ok_or("会话绑定的账号不可用，请重新登录或检查「模型与调度」设置")?;
      if !mcp.is_empty() && !servers.iter().any(|s| s.id == mcp) {
        return Err("MCP 服务已停用".into());
      }
      let tools = options.tools(&root, &mcp, edit == Some(true))?;
      if options.reviewers.len() > 3 {
        return Err("一次最多选择三个协作账号".into());
      }
      let (available, _) = mgr.workspace_sources().await;
      let mut seen = std::collections::HashSet::new();
      for id in &options.reviewers {
        if id == &agent.id || !seen.insert(id) || !available.iter().any(|a| &a.id == id) {
          return Err("协作账号不可用或重复".into());
        }
      }
      let (id, messages, effective) = rt.with(|db| {
        let policy = db.resolve_run_policy(&session, Some(&tools), None, None)?;
        for tool in &tools {
          if !project::READ.contains(&tool.as_str()) && !policy.allowed_tools.contains(tool) {
            return Err(format!("当前工作区未授权 {tool}，请调整本次任务选项或工作区权限").into());
          }
        }
        db.enqueue_with_policy(&session, &input, retry, &agent.model, None, Some(&tools), None)
      })?;
      let server = if let Some(ref sid) = effective.mcp_server_id {
        Some(
          servers
            .into_iter()
            .find(|s| &s.id == sid)
            .ok_or("MCP 服务已停用")?,
        )
      } else {
        None
      };
      rt.schedule(
        app,
        mgr,
        executor::Job {
          id: id.clone(),
          session,
          root: root.into(),
          agent,
          server,
          options,
          messages,
          allowed_tools: effective.allowed_tools,
          max_tool_calls: effective.max_tool_calls,
        },
        None,
      );
      return Ok(json!(id));
    }
    SpawnSubagent {
      session,
      parent_run_id,
      input,
      allowed_tools,
      max_tool_calls,
    } => {
      let (root, agent, mcp) = rt.with(|db| db.binding(&session))?;
      let (agents, servers) = mgr.workspace_sources().await;
      let agent = agents
        .into_iter()
        .find(|a| a.id == agent)
        .ok_or("会话绑定的账号不可用，请重新登录或检查「模型与调度」设置")?;
      if !mcp.is_empty() && !servers.iter().any(|s| s.id == mcp) {
        return Err("MCP 服务已停用".into());
      }
      let (id, messages, effective) = rt.with(|db| {
        db.enqueue_with_policy(
          &session,
          &input,
          None,
          &agent.model,
          Some(&parent_run_id),
          allowed_tools.as_deref(),
          max_tool_calls,
        )
      })?;
      let server = if let Some(ref sid) = effective.mcp_server_id {
        Some(
          servers
            .into_iter()
            .find(|s| &s.id == sid)
            .ok_or("MCP 服务已停用")?,
        )
      } else {
        None
      };
      rt.schedule(
        app,
        mgr,
        executor::Job {
          id: id.clone(),
          session,
          root: root.into(),
          agent,
          server,
          options: Default::default(),
          messages,
          allowed_tools: effective.allowed_tools,
          max_tool_calls: effective.max_tool_calls,
        },
        Some(parent_run_id),
      );
      return Ok(json!(id));
    }
  }
  Ok(Value::Null)
}
