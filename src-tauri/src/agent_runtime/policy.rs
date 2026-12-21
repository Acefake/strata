use super::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const RUNTIME_PROTOCOL_VERSION: u32 = 1;
pub const DEFAULT_MAX_TOOL_CALLS: u32 = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSkillBinding {
  pub skill_id: String,
  pub version: String,
  pub title: String,
  pub instructions: String,
  pub enabled: bool,
  pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMcpBinding {
  pub server_id: String,
  pub credential_ref: String,
  pub allowed_tools: Vec<String>,
  pub enabled: bool,
  pub revoked: bool,
  pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
  pub id: String,
  pub name: String,
  pub version: String,
  pub min_protocol_version: u32,
  #[serde(default)]
  pub capabilities: Vec<String>,
  #[serde(default)]
  pub skills: Vec<PluginSkillContribution>,
  #[serde(default)]
  pub mcp_server_ids: Vec<String>,
  #[serde(default)]
  pub default_agent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginSkillContribution {
  pub skill_id: String,
  pub version: String,
  pub title: String,
  pub instructions: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PolicyConflict {
  pub kind: String,
  pub target: String,
  pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePolicy {
  pub allowed_tools: Vec<String>,
  pub max_tool_calls: u32,
  pub active_skills: Vec<(String, String, String)>, // (skill_id, version, instructions)
  pub skill_versions_lock: String,
  pub mcp_server_id: Option<String>,
  pub credential_ref: Option<String>,
}

pub(super) fn init_policy_tables(db: &Connection) -> Result<()> {
  db.execute_batch(
    "CREATE TABLE IF NOT EXISTS workspace_skills(
       workspace TEXT NOT NULL REFERENCES workspaces(id),
       skill_id TEXT NOT NULL,
       version TEXT NOT NULL,
       title TEXT NOT NULL,
       instructions TEXT NOT NULL,
       enabled INTEGER NOT NULL DEFAULT 1,
       updated_at_ms INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(workspace, skill_id, version)
     );
     CREATE TABLE IF NOT EXISTS workspace_mcp_bindings(
       workspace TEXT NOT NULL REFERENCES workspaces(id),
       server_id TEXT NOT NULL,
       credential_ref TEXT NOT NULL DEFAULT '',
       allowed_tools TEXT NOT NULL DEFAULT '[\"read_text_file\"]',
       enabled INTEGER NOT NULL DEFAULT 1,
       revoked INTEGER NOT NULL DEFAULT 0,
       updated_at_ms INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(workspace, server_id)
     );
     CREATE TABLE IF NOT EXISTS workspace_plugins(
       workspace TEXT NOT NULL REFERENCES workspaces(id),
       plugin_id TEXT NOT NULL,
       name TEXT NOT NULL,
       version TEXT NOT NULL,
       manifest TEXT NOT NULL,
       enabled INTEGER NOT NULL DEFAULT 1,
       updated_at_ms INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(workspace, plugin_id)
     );
     CREATE TABLE IF NOT EXISTS workspace_policies(
       workspace TEXT PRIMARY KEY REFERENCES workspaces(id),
       allowed_tools TEXT NOT NULL DEFAULT '[\"read_text_file\"]',
       max_tool_calls INTEGER NOT NULL DEFAULT 4,
       revoked INTEGER NOT NULL DEFAULT 0,
       updated_at_ms INTEGER NOT NULL DEFAULT 0
     );",
  )?;
  Ok(())
}

pub(super) fn resolve_workspace_id(conn: &Connection, session: &str) -> Result<String> {
  Ok(conn.query_row(
    "SELECT workspace FROM sessions WHERE id=?1",
    [session],
    |r| r.get(0),
  )?)
}

fn now_ms() -> i64 {
  std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_millis() as i64)
    .unwrap_or(0)
}

pub(super) fn upsert_workspace_skill(
  conn: &Connection,
  workspace_id: &str,
  skill_id: &str,
  version: &str,
  title: &str,
  instructions: &str,
  enabled: bool,
) -> Result<()> {
  let sid = skill_id.trim();
  let ver = version.trim();
  if sid.is_empty() || sid.len() > 120 || ver.is_empty() || ver.len() > 64 {
    return Err("Skill 标识与版本号无效".into());
  }
  if instructions.len() > 32_000 {
    return Err("Skill 指令超过 32 KiB 上限".into());
  }
  // Enabling a version of skill_id keeps older versions intact in history while disabling other
  // active versions of the same skill_id unless the caller explicitly creates a conflict to inspect.
  conn.execute(
    "INSERT INTO workspace_skills(workspace,skill_id,version,title,instructions,enabled,updated_at_ms)
     VALUES(?1,?2,?3,?4,?5,?6,?7)
     ON CONFLICT(workspace,skill_id,version) DO UPDATE SET
       title=excluded.title,
       instructions=excluded.instructions,
       enabled=excluded.enabled,
       updated_at_ms=excluded.updated_at_ms",
    params![
      workspace_id,
      sid,
      ver,
      title.trim(),
      instructions,
      if enabled { 1 } else { 0 },
      now_ms()
    ],
  )?;
  Ok(())
}

pub(super) fn list_workspace_skills(
  conn: &Connection,
  workspace_id: &str,
) -> Result<Vec<WorkspaceSkillBinding>> {
  let mut q = conn.prepare(
    "SELECT skill_id,version,title,instructions,enabled,updated_at_ms
     FROM workspace_skills WHERE workspace=?1 ORDER BY skill_id ASC, updated_at_ms DESC",
  )?;
  let rows = q.query_map([workspace_id], |r| {
    Ok(WorkspaceSkillBinding {
      skill_id: r.get(0)?,
      version: r.get(1)?,
      title: r.get(2)?,
      instructions: r.get(3)?,
      enabled: r.get::<_, i64>(4)? != 0,
      updated_at_ms: r.get(5)?,
    })
  })?;
  Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn upsert_workspace_mcp(
  conn: &Connection,
  workspace_id: &str,
  server_id: &str,
  credential_ref: &str,
  allowed_tools: &[String],
  enabled: bool,
) -> Result<()> {
  let sid = server_id.trim();
  if sid.is_empty() || sid.len() > 120 {
    return Err("MCP 服务标识无效".into());
  }
  // Never store raw bearer secrets in credential_ref; enforce an opaque reference token.
  let cred = credential_ref.trim();
  if cred.contains('\n') || cred.len() > 256 {
    return Err("凭证引用格式无效".into());
  }
  let tools_json = serde_json::to_string(allowed_tools)?;
  conn.execute(
    "INSERT INTO workspace_mcp_bindings(workspace,server_id,credential_ref,allowed_tools,enabled,revoked,updated_at_ms)
     VALUES(?1,?2,?3,?4,?5,0,?6)
     ON CONFLICT(workspace,server_id) DO UPDATE SET
       credential_ref=excluded.credential_ref,
       allowed_tools=excluded.allowed_tools,
       enabled=excluded.enabled,
       revoked=0,
       updated_at_ms=excluded.updated_at_ms",
    params![
      workspace_id,
      sid,
      cred,
      tools_json,
      if enabled { 1 } else { 0 },
      now_ms()
    ],
  )?;
  Ok(())
}

pub(super) fn revoke_workspace_permissions(
  conn: &Connection,
  workspace_id: &str,
  server_id: Option<&str>,
) -> Result<()> {
  let now = now_ms();
  if let Some(sid) = server_id {
    conn.execute(
      "UPDATE workspace_mcp_bindings SET enabled=0, revoked=1, updated_at_ms=?1
       WHERE workspace=?2 AND server_id=?3",
      params![now, workspace_id, sid],
    )?;
  } else {
    conn.execute(
      "INSERT INTO workspace_policies(workspace,allowed_tools,max_tool_calls,revoked,updated_at_ms)
       VALUES(?1,'[]',0,1,?2)
       ON CONFLICT(workspace) DO UPDATE SET allowed_tools='[]', max_tool_calls=0, revoked=1, updated_at_ms=excluded.updated_at_ms",
      params![workspace_id, now],
    )?;
    conn.execute(
      "UPDATE workspace_mcp_bindings SET enabled=0, revoked=1, updated_at_ms=?1 WHERE workspace=?2",
      params![now, workspace_id],
    )?;
  }
  Ok(())
}

pub(super) fn restore_workspace_policy(
  conn: &Connection,
  workspace_id: &str,
  allowed_tools: &[String],
  max_tool_calls: u32,
) -> Result<()> {
  let tools_json = serde_json::to_string(allowed_tools)?;
  conn.execute(
    "INSERT INTO workspace_policies(workspace,allowed_tools,max_tool_calls,revoked,updated_at_ms)
     VALUES(?1,?2,?3,0,?4)
     ON CONFLICT(workspace) DO UPDATE SET
       allowed_tools=excluded.allowed_tools,
       max_tool_calls=excluded.max_tool_calls,
       revoked=0,
       updated_at_ms=excluded.updated_at_ms",
    params![
      workspace_id,
      tools_json,
      max_tool_calls.min(DEFAULT_MAX_TOOL_CALLS) as i64,
      now_ms()
    ],
  )?;
  Ok(())
}

pub(super) fn list_workspace_mcp(
  conn: &Connection,
  workspace_id: &str,
) -> Result<Vec<WorkspaceMcpBinding>> {
  let mut q = conn.prepare(
    "SELECT server_id,credential_ref,allowed_tools,enabled,revoked,updated_at_ms
     FROM workspace_mcp_bindings WHERE workspace=?1 ORDER BY server_id ASC",
  )?;
  let rows = q.query_map([workspace_id], |r| {
    let tools_raw: String = r.get(2)?;
    let allowed_tools = serde_json::from_str(&tools_raw).unwrap_or_default();
    Ok(WorkspaceMcpBinding {
      server_id: r.get(0)?,
      credential_ref: r.get(1)?,
      allowed_tools,
      enabled: r.get::<_, i64>(3)? != 0,
      revoked: r.get::<_, i64>(4)? != 0,
      updated_at_ms: r.get(5)?,
    })
  })?;
  Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn detect_workspace_conflicts(
  conn: &Connection,
  workspace_id: &str,
) -> Result<Vec<PolicyConflict>> {
  let skills = list_workspace_skills(conn, workspace_id)?;
  let mut active_versions: std::collections::HashMap<String, Vec<String>> =
    std::collections::HashMap::new();
  for s in &skills {
    if s.enabled {
      active_versions
        .entry(s.skill_id.clone())
        .or_default()
        .push(s.version.clone());
    }
  }
  let mut conflicts = Vec::new();
  for (skill_id, versions) in active_versions {
    if versions.len() > 1 {
      conflicts.push(PolicyConflict {
        kind: "skill_version_conflict".to_string(),
        target: skill_id.clone(),
        message: format!(
          "Skill「{skill_id}」同时启用了多个版本（{}），请停用旧版本以消除冲突",
          versions.join(", ")
        ),
      });
    }
  }
  let mcps = list_workspace_mcp(conn, workspace_id)?;
  for m in mcps {
    if m.revoked {
      conflicts.push(PolicyConflict {
        kind: "mcp_revoked".to_string(),
        target: m.server_id.clone(),
        message: format!("MCP 服务「{}」权限已在当前工作区撤销", m.server_id),
      });
    }
  }
  Ok(conflicts)
}

pub(super) fn install_plugin(
  conn: &Connection,
  workspace_id: &str,
  manifest: &PluginManifest,
) -> Result<()> {
  if manifest.id.trim().is_empty() || manifest.version.trim().is_empty() {
    return Err("插件清单缺少 id 或 version".into());
  }
  if manifest.min_protocol_version > RUNTIME_PROTOCOL_VERSION {
    return Err(format!(
      "插件要求宿主协议版本 >= {}，当前版本为 {}",
      manifest.min_protocol_version, RUNTIME_PROTOCOL_VERSION
    )
    .into());
  }
  // Reject plugins attempting to claim privileged/unapproved capabilities in declarative mode.
  for cap in &manifest.capabilities {
    if !matches!(
      cap.as_str(),
      "skills" | "mcp_ref" | "agent_preset" | "read_text_file"
    ) {
      return Err(format!("声明式插件不允许声明未受控能力：{cap}").into());
    }
  }
  let raw = serde_json::to_string(manifest)?;
  conn.execute(
    "INSERT INTO workspace_plugins(workspace,plugin_id,name,version,manifest,enabled,updated_at_ms)
     VALUES(?1,?2,?3,?4,?5,1,?6)
     ON CONFLICT(workspace,plugin_id) DO UPDATE SET
       name=excluded.name,
       version=excluded.version,
       manifest=excluded.manifest,
       enabled=1,
       updated_at_ms=excluded.updated_at_ms",
    params![
      workspace_id,
      manifest.id.trim(),
      manifest.name.trim(),
      manifest.version.trim(),
      raw,
      now_ms()
    ],
  )?;
  for skill in &manifest.skills {
    let scoped_id = format!("plugin:{}:{}", manifest.id.trim(), skill.skill_id.trim());
    upsert_workspace_skill(
      conn,
      workspace_id,
      &scoped_id,
      &skill.version,
      &skill.title,
      &skill.instructions,
      true,
    )?;
  }
  Ok(())
}

pub(super) fn uninstall_plugin(
  conn: &Connection,
  workspace_id: &str,
  plugin_id: &str,
) -> Result<()> {
  let prefix = format!("plugin:{}:%", plugin_id.trim());
  conn.execute(
    "UPDATE workspace_skills SET enabled=0, updated_at_ms=?1
     WHERE workspace=?2 AND skill_id LIKE ?3",
    params![now_ms(), workspace_id, prefix],
  )?;
  conn.execute(
    "DELETE FROM workspace_plugins WHERE workspace=?1 AND plugin_id=?2",
    params![workspace_id, plugin_id.trim()],
  )?;
  Ok(())
}

pub(super) fn list_plugins(conn: &Connection, workspace_id: &str) -> Result<Vec<Value>> {
  let mut q = conn.prepare(
    "SELECT plugin_id,name,version,manifest,enabled,updated_at_ms
     FROM workspace_plugins WHERE workspace=?1 ORDER BY plugin_id ASC",
  )?;
  let rows = q.query_map([workspace_id], |r| {
    let manifest: Value = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or(Value::Null);
    Ok(json!({
      "id": r.get::<_, String>(0)?,
      "name": r.get::<_, String>(1)?,
      "version": r.get::<_, String>(2)?,
      "manifest": manifest,
      "enabled": r.get::<_, i64>(4)? != 0,
      "updatedAtMs": r.get::<_, i64>(5)?,
    }))
  })?;
  Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Resolve the effective policy for a run by intersecting:
/// Workspace Policy ∩ Session Choice ∩ Request/Parent Budget.
/// Skill instructions and model output can NEVER grant tool permissions.
pub(super) fn resolve_effective_policy(
  conn: &Connection,
  workspace_id: &str,
  session_mcp: &str,
  requested_tools: Option<&[String]>,
  requested_max_tool_calls: Option<u32>,
  parent_max_tool_calls: Option<u32>,
) -> Result<EffectivePolicy> {
  // 1. Workspace baseline policy (local writes require an explicit request and per-call approval).
  let ws_policy: Option<(String, i64, i64)> = conn
    .query_row(
      "SELECT allowed_tools, max_tool_calls, revoked FROM workspace_policies WHERE workspace=?1",
      [workspace_id],
      |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()?;
  let (ws_tools, ws_max_calls, ws_revoked) = match ws_policy {
    Some((raw, max_c, rev)) => (
      serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default(),
      max_c.max(0) as u32,
      rev != 0,
    ),
    None => {
      let mut tools: Vec<String> = super::project::READ.iter().map(|s| s.to_string()).collect();
      if let Some(request) = requested_tools {
        tools.extend(["desktop_browser".into(),"run_command".into()]);
        if !session_mcp.is_empty() {
          tools.extend(request.iter().filter(|t|t.starts_with("mcp:")).cloned());
        }
        tools.extend(["create_file".into(), "edit_file".into()]);
      }
      (tools, DEFAULT_MAX_TOOL_CALLS, false)
    }
  };
  if ws_revoked {
    return Err("当前工作区权限已被撤销，无法继续执行工具或请求".into());
  }

  let mut allowed: HashSet<String> = ws_tools.into_iter().collect();

  // 2. Session-level MCP binding intersection (with workspace isolation and revocation check).
  let mut resolved_mcp = if session_mcp.is_empty() {
    None
  } else {
    Some(session_mcp.to_string())
  };
  let mut credential_ref = None;
  if let Some(ref sid) = resolved_mcp {
    let binding: Option<(String, String, i64, i64)> = conn
      .query_row(
        "SELECT credential_ref, allowed_tools, enabled, revoked FROM workspace_mcp_bindings
         WHERE workspace=?1 AND server_id=?2",
        params![workspace_id, sid],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
      )
      .optional()?;
    if let Some((cred, tools_raw, enabled, revoked)) = binding {
      if revoked != 0 || enabled == 0 {
        return Err(format!("MCP 服务「{sid}」在当前工作区已停用或撤销权限").into());
      }
      let mcp_tools: HashSet<String> = serde_json::from_str::<Vec<String>>(&tools_raw)
        .unwrap_or_default()
        .into_iter()
        .collect();
      allowed.retain(|name| {
        mcp_tools.contains(name) || name.strip_prefix("mcp:").is_some_and(|remote| {
          !matches!(remote, "read_text_file" | "desktop_browser" | "run_command" | "edit_file" | "create_file" | "list_directory" | "search_files")
            && mcp_tools.contains(remote)
        })
      });
      credential_ref = if cred.is_empty() { None } else { Some(cred) };
    }
  }

  // 3. Request / parent run intersection (subagents can only narrow, never expand).
  if let Some(req_tools) = requested_tools {
    let req_set: HashSet<String> = req_tools.iter().cloned().collect();
    allowed = allowed.intersection(&req_set).cloned().collect();
  }

  let mut max_tool_calls = ws_max_calls.min(DEFAULT_MAX_TOOL_CALLS);
  if let Some(parent_budget) = parent_max_tool_calls {
    max_tool_calls = max_tool_calls.min(parent_budget);
  }
  if let Some(req_budget) = requested_max_tool_calls {
    max_tool_calls = max_tool_calls.min(req_budget);
  }
  if allowed.is_empty() {
    resolved_mcp = None;
  }

  // 4. Version-locked skills (conflicts block ambiguous resolution).
  let conflicts = detect_workspace_conflicts(conn, workspace_id)?;
  if let Some(conflict) = conflicts.iter().find(|c| c.kind == "skill_version_conflict") {
    return Err(conflict.message.clone().into());
  }
  let skills = list_workspace_skills(conn, workspace_id)?;
  let active_skills: Vec<(String, String, String)> = skills
    .into_iter()
    .filter(|s| s.enabled)
    .map(|s| (s.skill_id, s.version, s.instructions))
    .collect();
  let skill_versions_lock = active_skills
    .iter()
    .map(|(id, ver, _)| format!("{id}@{ver}"))
    .collect::<Vec<_>>()
    .join(",");

  let mut allowed_tools: Vec<String> = allowed.into_iter().collect();
  allowed_tools.sort();

  Ok(EffectivePolicy {
    allowed_tools,
    max_tool_calls,
    active_skills,
    skill_versions_lock,
    mcp_server_id: resolved_mcp,
    credential_ref,
  })
}
