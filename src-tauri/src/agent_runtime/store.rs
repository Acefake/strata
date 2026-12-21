use super::*;
use rusqlite::{params, Connection, OptionalExtension, Transaction};

pub struct Store(Connection);

fn append(
  tx: &Transaction,
  run: &str,
  status: &str,
  kind: &str,
  body: &str,
  call: Option<&str>,
) -> Result<()> {
  tx.execute(
    "UPDATE runs SET status=?2 WHERE id=?1",
    params![run, status],
  )?;
  tx.execute("INSERT INTO run_events SELECT ?1, coalesce(max(sequence),0)+1,?2,?3,?4,?5 FROM run_events WHERE run_id=?1",params![run,status,kind,body,call])?;
  Ok(())
}

fn ensure_column(db: &Connection, table: &str, column: &str, definition: &str) -> Result<()> {
  let mut stmt = db.prepare(&format!("PRAGMA table_info({table})"))?;
  let exists = stmt
    .query_map([], |row| row.get::<_, String>(1))?
    .collect::<rusqlite::Result<Vec<_>>>()?
    .iter()
    .any(|name| name == column);
  if !exists {
    db.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"), [])?;
  }
  Ok(())
}

fn now_epoch_ms() -> i64 {
  std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_millis() as i64)
    .unwrap_or(0)
}

impl Store {
  pub fn open(path: &std::path::Path) -> Result<Self> {
    let mut db = Connection::open(path)?;
    db.execute_batch(
      "PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,root TEXT UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,workspace TEXT REFERENCES workspaces,title TEXT,agent TEXT,mcp TEXT);
        CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,session TEXT REFERENCES sessions,input TEXT);
        CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,turn TEXT REFERENCES turns,model TEXT,status TEXT);
        CREATE TABLE IF NOT EXISTS run_events(run_id TEXT REFERENCES runs,sequence INTEGER,status TEXT,kind TEXT,body TEXT,call TEXT,PRIMARY KEY(run_id,sequence));
        CREATE TABLE IF NOT EXISTS approvals(call TEXT PRIMARY KEY,run_id TEXT REFERENCES runs,version TEXT,digest TEXT,decision TEXT);
        CREATE TABLE IF NOT EXISTS branches(
          id TEXT PRIMARY KEY,
          session TEXT NOT NULL REFERENCES sessions(id),
          name TEXT NOT NULL,
          parent_branch TEXT REFERENCES branches(id),
          fork_turn TEXT REFERENCES turns(id),
          created_at_ms INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS artifacts(
          id TEXT PRIMARY KEY,
          session TEXT NOT NULL REFERENCES sessions(id),
          branch_id TEXT,
          run_id TEXT REFERENCES runs(id),
          kind TEXT NOT NULL,
          name TEXT NOT NULL,
          mime TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS checkpoints(
          id TEXT PRIMARY KEY,
          session TEXT NOT NULL REFERENCES sessions(id),
          branch_id TEXT NOT NULL,
          through_turn TEXT REFERENCES turns(id),
          summary TEXT NOT NULL,
          turn_count INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS legacy_history(
          id TEXT PRIMARY KEY,
          session TEXT NOT NULL REFERENCES sessions(id),
          position INTEGER NOT NULL,
          role TEXT NOT NULL,
          sender TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          content TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS session_turns ON turns(session);
        CREATE INDEX IF NOT EXISTS turn_runs ON runs(turn);
        CREATE INDEX IF NOT EXISTS session_branches ON branches(session);
        CREATE INDEX IF NOT EXISTS session_artifacts ON artifacts(session);
        CREATE INDEX IF NOT EXISTS session_checkpoints ON checkpoints(session, branch_id);
        CREATE INDEX IF NOT EXISTS session_legacy_history ON legacy_history(session, position);",
    )?;
    // Additive schema upgrades for existing P0/Slice-3 databases.
    policy::init_policy_tables(&db)?;
    ensure_column(&db, "sessions", "active_branch", "TEXT")?;
    ensure_column(&db, "sessions", "source_conversation", "TEXT")?;
    ensure_column(&db, "turns", "branch_id", "TEXT")?;
    ensure_column(&db, "runs", "parent_run_id", "TEXT")?;
    ensure_column(&db, "runs", "max_tool_calls", "INTEGER NOT NULL DEFAULT 4")?;
    ensure_column(&db, "runs", "skill_versions", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(&db, "runs", "allowed_tools", "TEXT NOT NULL DEFAULT '[\"read_text_file\"]'")?;
    db.execute(
      "CREATE INDEX IF NOT EXISTS run_parent ON runs(parent_run_id)",
      [],
    )?;

    let tx = db.transaction()?;
    // Backfill default "main" branch for pre-slice-3 sessions.
    let sessions_without_branch = tx
      .prepare("SELECT id FROM sessions WHERE active_branch IS NULL OR active_branch=''")?
      .query_map([], |r| r.get::<_, String>(0))?
      .collect::<rusqlite::Result<Vec<_>>>()?;
    let now = now_epoch_ms();
    for sid in sessions_without_branch {
      let branch_id = format!("main-{sid}");
      tx.execute(
        "INSERT OR IGNORE INTO branches(id,session,name,parent_branch,fork_turn,created_at_ms) VALUES(?1,?2,'main',NULL,NULL,?3)",
        params![branch_id, sid, now],
      )?;
      tx.execute(
        "UPDATE sessions SET active_branch=?1 WHERE id=?2",
        params![branch_id, sid],
      )?;
      tx.execute(
        "UPDATE turns SET branch_id=?1 WHERE session=?2 AND (branch_id IS NULL OR branch_id='')",
        params![branch_id, sid],
      )?;
    }

    let unfinished = tx
      .prepare(
        "SELECT id,status FROM runs WHERE status IN ('queued','running','waiting','dispatching')",
      )?
      .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
      .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, state) in unfinished {
      if state == "dispatching" {
        append(
          &tx,
          &id,
          "unknown",
          "error",
          "工具结果待核实，未自动重发",
          None,
        )?;
      } else {
        append(&tx, &id, "failed", "error", "应用已重启，执行中断", None)?;
      }
    }
    tx.execute(
      "UPDATE approvals SET decision='expired' WHERE decision='pending'",
      [],
    )?;
    tx.commit()?;
    Ok(Self(db))
  }

  pub fn create(&self, root: &str, agent: &str, mcp: &str, title: &str) -> Result<String> {
    let tx = self.0.unchecked_transaction()?;
    tx.execute(
      "INSERT OR IGNORE INTO workspaces VALUES(?1,?2)",
      params![uuid(), root],
    )?;
    let id = uuid();
    let branch_id = format!("main-{id}");
    tx.execute(
      "INSERT INTO sessions(id,workspace,title,agent,mcp,active_branch,source_conversation)
       SELECT ?1,id,?2,?3,?4,?5,NULL FROM workspaces WHERE root=?6",
      params![id, title, agent, mcp, branch_id, root],
    )?;
    tx.execute(
      "INSERT INTO branches(id,session,name,parent_branch,fork_turn,created_at_ms)
       VALUES(?1,?2,'main',NULL,NULL,?3)",
      params![branch_id, id, now_epoch_ms()],
    )?;
    tx.commit()?;
    Ok(id)
  }

  /// Import a legacy direct chat topic or group chat into a workspace session while preserving
  /// original sender names and timestamps. Missing execution traces are never fabricated.
  pub fn import_legacy(
    &mut self,
    root: &str,
    agent: &str,
    mcp: &str,
    title: &str,
    source_conversation: &str,
    messages: &[(String, String, u64, String)],
  ) -> Result<String> {
    let tx = self.0.transaction()?;
    if let Some(existing) = tx
      .query_row(
        "SELECT id FROM sessions WHERE source_conversation=?1",
        [source_conversation],
        |r| r.get::<_, String>(0),
      )
      .optional()?
    {
      return Ok(existing);
    }
    tx.execute(
      "INSERT OR IGNORE INTO workspaces VALUES(?1,?2)",
      params![uuid(), root],
    )?;
    let id = uuid();
    let branch_id = format!("main-{id}");
    tx.execute(
      "INSERT INTO sessions(id,workspace,title,agent,mcp,active_branch,source_conversation)
       SELECT ?1,id,?2,?3,?4,?5,?6 FROM workspaces WHERE root=?7",
      params![id, title, agent, mcp, branch_id, source_conversation, root],
    )?;
    tx.execute(
      "INSERT INTO branches(id,session,name,parent_branch,fork_turn,created_at_ms)
       VALUES(?1,?2,'main',NULL,NULL,?3)",
      params![branch_id, id, now_epoch_ms()],
    )?;
    for (position, (role, sender, created_at_ms, content)) in messages.iter().enumerate() {
      tx.execute(
        "INSERT INTO legacy_history(id,session,position,role,sender,created_at_ms,content)
         VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![
          uuid(),
          id,
          position as i64,
          role,
          sender,
          *created_at_ms as i64,
          content
        ],
      )?;
    }
    tx.commit()?;
    Ok(id)
  }

  pub fn legacy_history(&self, session: &str, limit: i64) -> Result<Vec<Value>> {
    let mut q = self.0.prepare(
      "SELECT position,role,sender,created_at_ms,content FROM legacy_history
       WHERE session=?1 ORDER BY position ASC LIMIT ?2",
    )?;
    let rows = q.query_map(params![session, limit.clamp(1, 500)], |r| {
      Ok(json!({
        "position": r.get::<_, i64>(0)?,
        "role": r.get::<_, String>(1)?,
        "sender": r.get::<_, String>(2)?,
        "createdAtMs": r.get::<_, i64>(3)?,
        "content": r.get::<_, String>(4)?,
      }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  pub fn binding(&self, session: &str) -> Result<(String, String, String)> {
    Ok(self.0.query_row(
      "SELECT w.root,s.agent,s.mcp FROM sessions s JOIN workspaces w ON w.id=s.workspace WHERE s.id=?",
      [session],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))
    )?)
  }

  pub fn workspace_config(&self, session: &str) -> Result<Value> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    let skills = policy::list_workspace_skills(&self.0, &ws)?;
    let mcp = policy::list_workspace_mcp(&self.0, &ws)?;
    let plugins = policy::list_plugins(&self.0, &ws)?;
    let conflicts = policy::detect_workspace_conflicts(&self.0, &ws)?;
    let revoked: bool = self
      .0
      .query_row(
        "SELECT COALESCE((SELECT revoked FROM workspace_policies WHERE workspace=?1), 0)",
        [&ws],
        |r| Ok(r.get::<_, i64>(0)? != 0),
      )?;
    Ok(json!({
      "workspaceId": ws,
      "revoked": revoked,
      "skills": skills,
      "mcpBindings": mcp,
      "plugins": plugins,
      "conflicts": conflicts,
    }))
  }

  pub fn upsert_workspace_skill(
    &mut self,
    session: &str,
    skill_id: &str,
    version: &str,
    title: &str,
    instructions: &str,
    enabled: bool,
  ) -> Result<()> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::upsert_workspace_skill(&self.0, &ws, skill_id, version, title, instructions, enabled)
  }

  pub fn upsert_workspace_mcp(
    &mut self,
    session: &str,
    server_id: &str,
    credential_ref: &str,
    allowed_tools: &[String],
    enabled: bool,
  ) -> Result<()> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::upsert_workspace_mcp(&self.0, &ws, server_id, credential_ref, allowed_tools, enabled)
  }

  pub fn revoke_workspace_permissions(
    &mut self,
    session: &str,
    server_id: Option<&str>,
  ) -> Result<Vec<String>> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::revoke_workspace_permissions(&self.0, &ws, server_id)?;
    self.active_runs_in_workspace(&ws)
  }

  pub fn restore_workspace_policy(
    &mut self,
    session: &str,
    allowed_tools: &[String],
    max_tool_calls: u32,
  ) -> Result<()> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::restore_workspace_policy(&self.0, &ws, allowed_tools, max_tool_calls)
  }

  pub fn install_plugin(&mut self, session: &str, manifest: &policy::PluginManifest) -> Result<()> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::install_plugin(&self.0, &ws, manifest)
  }

  pub fn uninstall_plugin(&mut self, session: &str, plugin_id: &str) -> Result<()> {
    let ws = policy::resolve_workspace_id(&self.0, session)?;
    policy::uninstall_plugin(&self.0, &ws, plugin_id)
  }

  pub fn active_runs_in_workspace(&self, workspace_id: &str) -> Result<Vec<String>> {
    let mut q = self.0.prepare(
      "SELECT r.id FROM runs r
       JOIN turns t ON t.id=r.turn
       JOIN sessions s ON s.id=t.session
       WHERE s.workspace=?1 AND r.status IN ('queued','running','waiting','dispatching')",
    )?;
    let rows = q.query_map([workspace_id], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  pub fn resolve_run_policy(
    &self,
    session: &str,
    requested_tools: Option<&[String]>,
    requested_max_calls: Option<u32>,
    parent_run_id: Option<&str>,
  ) -> Result<policy::EffectivePolicy> {
    let (ws, mcp): (String, String) = self.0.query_row(
      "SELECT workspace, mcp FROM sessions WHERE id=?1",
      [session],
      |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let (parent_tools, parent_budget): (Option<Vec<String>>, Option<u32>) = if let Some(pid) = parent_run_id {
      let (tools_raw, max_c): (String, i64) = self.0.query_row(
        "SELECT allowed_tools, max_tool_calls FROM runs WHERE id=?1",
        [pid],
        |r| Ok((r.get(0)?, r.get(1)?)),
      )?;
      (
        Some(serde_json::from_str(&tools_raw).unwrap_or_default()),
        Some(max_c.max(0) as u32),
      )
    } else {
      (None, None)
    };
    let intersected_request: Option<Vec<String>> = match (parent_tools, requested_tools) {
      (Some(pt), Some(rt)) => Some(
        pt.into_iter()
          .filter(|t| rt.iter().any(|r| r == t))
          .collect(),
      ),
      (Some(pt), None) => Some(pt),
      (None, Some(rt)) => Some(rt.to_vec()),
      (None, None) => None,
    };
    policy::resolve_effective_policy(
      &self.0,
      &ws,
      &mcp,
      intersected_request.as_deref(),
      requested_max_calls,
      parent_budget,
    )
  }

  pub fn child_runs(&self, parent_run_id: &str) -> Result<Vec<Value>> {
    let mut q = self.0.prepare(
      "SELECT r.id, r.model, r.status, t.input, r.max_tool_calls, r.skill_versions, r.allowed_tools
       FROM runs r JOIN turns t ON t.id=r.turn
       WHERE r.parent_run_id=?1 ORDER BY r.rowid ASC",
    )?;
    let rows = q.query_map([parent_run_id], |r| {
      let tools: Value = serde_json::from_str(&r.get::<_, String>(6)?).unwrap_or(json!([]));
      Ok(json!({
        "id": r.get::<_, String>(0)?,
        "model": r.get::<_, String>(1)?,
        "status": r.get::<_, String>(2)?,
        "input": r.get::<_, String>(3)?,
        "maxToolCalls": r.get::<_, i64>(4)?,
        "skillVersions": r.get::<_, String>(5)?,
        "allowedTools": tools,
      }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  fn active_branch_of(&self, session: &str) -> Result<String> {
    Ok(self.0.query_row(
      "SELECT COALESCE(active_branch, 'main-' || id) FROM sessions WHERE id=?1",
      [session],
      |r| r.get(0),
    )?)
  }

  /// Collect the ordered chain of `(branch_id, max_turn_rowid)` visible from `branch_id` back to
  /// the root branch. Each ancestor segment is bounded at the fork point turn rowid so forked
  /// branches see only committed history up to the fork point.
  fn lineage_segments(conn: &Connection, branch_id: &str) -> Result<Vec<(String, Option<i64>)>> {
    let mut segments = Vec::new();
    let mut current = Some(branch_id.to_string());
    let mut bound: Option<i64> = None;
    let mut guard = 0usize;
    while let Some(bid) = current {
      if guard > 64 {
        return Err("分支深度超限".into());
      }
      guard += 1;
      segments.push((bid.clone(), bound));
      let (parent, fork_turn): (Option<String>, Option<String>) = conn.query_row(
        "SELECT parent_branch, fork_turn FROM branches WHERE id=?1",
        [&bid],
        |r| Ok((r.get(0)?, r.get(1)?)),
      )?;
      bound = if let Some(turn_id) = fork_turn {
        Some(conn.query_row("SELECT rowid FROM turns WHERE id=?1", [&turn_id], |r| r.get(0))?)
      } else {
        None
      };
      current = parent;
    }
    Ok(segments)
  }

  fn turn_visible_in_lineage(
    turn_branch: &str,
    turn_rowid: i64,
    segments: &[(String, Option<i64>)],
  ) -> bool {
    segments.iter().any(|(bid, max_rowid)| {
      bid == turn_branch && max_rowid.is_none_or(|limit| turn_rowid <= limit)
    })
  }

  pub fn branches(&self, session: &str) -> Result<Vec<Value>> {
    let active = self.active_branch_of(session)?;
    let mut q = self.0.prepare(
      "SELECT id,name,parent_branch,fork_turn,created_at_ms FROM branches
       WHERE session=?1 ORDER BY rowid ASC",
    )?;
    let rows = q.query_map([session], |r| {
      let id: String = r.get(0)?;
      Ok(json!({
        "id": id,
        "name": r.get::<_, String>(1)?,
        "parentBranch": r.get::<_, Option<String>>(2)?,
        "forkTurn": r.get::<_, Option<String>>(3)?,
        "createdAtMs": r.get::<_, i64>(4)?,
        "active": id == active,
      }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  /// Create a new branch starting from a committed run (status done/failed/cancelled/unknown).
  /// Never inherits pending approvals and never replays tool calls.
  pub fn create_branch(
    &mut self,
    session: &str,
    from_run: Option<&str>,
    name: &str,
  ) -> Result<String> {
    let clean_name = name.trim();
    if clean_name.is_empty() || clean_name.len() > 80 {
      return Err("分支名称需为 1 至 80 个字符".into());
    }
    let tx = self.0.transaction()?;
    let active_branch: String = tx.query_row(
      "SELECT active_branch FROM sessions WHERE id=?1",
      [session],
      |r| r.get(0),
    )?;
    let (parent_branch, fork_turn) = if let Some(run_id) = from_run {
      let (turn_id, turn_branch, status): (String, String, String) = tx.query_row(
        "SELECT t.id, t.branch_id, r.status FROM runs r JOIN turns t ON t.id=r.turn
         WHERE r.id=?1 AND t.session=?2",
        params![run_id, session],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
      )?;
      if matches!(status.as_str(), "queued" | "running" | "waiting" | "dispatching") {
        return Err("只能从已提交的执行结果分叉，未决审批与运行中的任务不可分叉".into());
      }
      (turn_branch, Some(turn_id))
    } else {
      let latest_committed_turn: Option<String> = tx
        .query_row(
          "SELECT t.id FROM turns t JOIN runs r ON r.turn=t.id
           WHERE t.session=?1 AND t.branch_id=?2 AND r.status IN ('done','failed','cancelled','unknown')
           ORDER BY t.rowid DESC LIMIT 1",
          params![session, active_branch],
          |r| r.get(0),
        )
        .optional()?;
      (active_branch, latest_committed_turn)
    };
    let branch_id = uuid();
    tx.execute(
      "INSERT INTO branches(id,session,name,parent_branch,fork_turn,created_at_ms)
       VALUES(?1,?2,?3,?4,?5,?6)",
      params![
        branch_id,
        session,
        clean_name,
        parent_branch,
        fork_turn,
        now_epoch_ms()
      ],
    )?;
    tx.execute(
      "UPDATE sessions SET active_branch=?1 WHERE id=?2",
      params![branch_id, session],
    )?;
    tx.commit()?;
    Ok(branch_id)
  }

  pub fn switch_branch(&mut self, session: &str, branch_id: &str) -> Result<()> {
    let tx = self.0.transaction()?;
    let exists: bool = tx.query_row(
      "SELECT EXISTS(SELECT 1 FROM branches WHERE id=?1 AND session=?2)",
      params![branch_id, session],
      |r| r.get(0),
    )?;
    if !exists {
      return Err("分支不存在".into());
    }
    tx.execute(
      "UPDATE sessions SET active_branch=?1 WHERE id=?2",
      params![branch_id, session],
    )?;
    tx.commit()?;
    Ok(())
  }

  pub fn save_artifact(
    &mut self,
    session: &str,
    run_id: Option<&str>,
    kind: &str,
    name: &str,
    mime: &str,
    body: &str,
  ) -> Result<String> {
    if name.trim().is_empty() || name.len() > 200 || body.len() > 256 * 1024 {
      return Err("产物名称无效或内容超过 256 KiB 上限".into());
    }
    let tx = self.0.transaction()?;
    let branch_id: String = tx.query_row(
      "SELECT active_branch FROM sessions WHERE id=?1",
      [session],
      |r| r.get(0),
    )?;
    let id = uuid();
    tx.execute(
      "INSERT INTO artifacts(id,session,branch_id,run_id,kind,name,mime,body,created_at_ms)
       VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
      params![
        id,
        session,
        branch_id,
        run_id,
        kind,
        name.trim(),
        mime,
        body,
        now_epoch_ms()
      ],
    )?;
    tx.commit()?;
    Ok(id)
  }

  pub fn list_artifacts(&self, session: &str) -> Result<Vec<Value>> {
    let active = self.active_branch_of(session)?;
    let segments = Self::lineage_segments(&self.0, &active)?;
    let allowed: std::collections::HashSet<String> =
      segments.into_iter().map(|(bid, _)| bid).collect();
    let mut q = self.0.prepare(
      "SELECT id,branch_id,run_id,kind,name,mime,length(body),created_at_ms,body FROM artifacts
       WHERE session=?1 ORDER BY rowid DESC LIMIT 64",
    )?;
    let rows = q.query_map([session], |r| {
      Ok((
        r.get::<_, Option<String>>(1)?,
        json!({
          "id": r.get::<_, String>(0)?,
          "branchId": r.get::<_, Option<String>>(1)?,
          "runId": r.get::<_, Option<String>>(2)?,
          "kind": r.get::<_, String>(3)?,
          "name": r.get::<_, String>(4)?,
          "mime": r.get::<_, String>(5)?,
          "sizeBytes": r.get::<_, i64>(6)?,
          "createdAtMs": r.get::<_, i64>(7)?,
          "body": r.get::<_, String>(8)?,
        }),
      ))
    })?;
    let mut out = Vec::new();
    for row in rows {
      let (bid, val) = row?;
      if bid.as_deref().is_none_or(|b| allowed.contains(b)) {
        out.push(val);
      }
    }
    Ok(out)
  }

  pub fn create_checkpoint(&mut self, session: &str, summary: &str) -> Result<String> {
    let clean = summary.trim();
    if clean.is_empty() || clean.len() > 16000 {
      return Err("检查点摘要需为 1 至 16000 字节".into());
    }
    let tx = self.0.transaction()?;
    let active: String = tx.query_row(
      "SELECT active_branch FROM sessions WHERE id=?1",
      [session],
      |r| r.get(0),
    )?;
    let segments = Self::lineage_segments(&tx, &active)?;
    let mut q = tx.prepare(
      "SELECT t.id, t.rowid, t.branch_id FROM turns t
       WHERE t.session=?1 AND EXISTS(SELECT 1 FROM runs r WHERE r.turn=t.id AND r.status='done')
       ORDER BY t.rowid ASC",
    )?;
    let all_turns = q
      .query_map([session], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?))
      })?
      .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(q);
    let visible: Vec<_> = all_turns
      .into_iter()
      .filter(|(_, rowid, bid)| Self::turn_visible_in_lineage(bid, *rowid, &segments))
      .collect();
    let through_turn = visible.last().map(|(id, _, _)| id.clone());
    let turn_count = visible.len() as i64;
    let id = uuid();
    tx.execute(
      "INSERT INTO checkpoints(id,session,branch_id,through_turn,summary,turn_count,created_at_ms)
       VALUES(?1,?2,?3,?4,?5,?6,?7)",
      params![id, session, active, through_turn, clean, turn_count, now_epoch_ms()],
    )?;
    tx.commit()?;
    Ok(id)
  }

  pub fn list_checkpoints(&self, session: &str) -> Result<Vec<Value>> {
    let active = self.active_branch_of(session)?;
    let mut q = self.0.prepare(
      "SELECT id,branch_id,through_turn,summary,turn_count,created_at_ms FROM checkpoints
       WHERE session=?1 AND branch_id=?2 ORDER BY rowid DESC LIMIT 16",
    )?;
    let rows = q.query_map(params![session, active], |r| {
      Ok(json!({
        "id": r.get::<_, String>(0)?,
        "branchId": r.get::<_, String>(1)?,
        "throughTurn": r.get::<_, Option<String>>(2)?,
        "summary": r.get::<_, String>(3)?,
        "turnCount": r.get::<_, i64>(4)?,
        "createdAtMs": r.get::<_, i64>(5)?,
      }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  pub fn sessions(&self) -> Result<Vec<Value>> {
    let mut q = self.0.prepare(
      "SELECT s.id,w.root,s.title,s.agent,s.mcp,s.active_branch,s.source_conversation,
       (SELECT name FROM branches WHERE id=s.active_branch),
       (SELECT count(*) FROM branches WHERE session=s.id),
       (SELECT count(*) FROM legacy_history WHERE session=s.id)
       FROM sessions s JOIN workspaces w ON s.workspace=w.id
       ORDER BY s.rowid DESC",
    )?;
    let base_rows = q
      .query_map([], |r| {
        Ok((
          r.get::<_, String>(0)?,
          r.get::<_, String>(1)?,
          r.get::<_, String>(2)?,
          r.get::<_, String>(3)?,
          r.get::<_, String>(4)?,
          r.get::<_, Option<String>>(5)?,
          r.get::<_, Option<String>>(6)?,
          r.get::<_, Option<String>>(7)?,
          r.get::<_, i64>(8)?,
          r.get::<_, i64>(9)?,
        ))
      })?
      .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(q);

    let mut out = Vec::with_capacity(base_rows.len());
    for (id, root, title, agent, mcp, active_branch, source_conversation, branch_name, branch_count, legacy_count) in base_rows {
      let branch = active_branch.unwrap_or_else(|| format!("main-{id}"));
      let latest_page = self.page(&id, i64::MAX)?;
      let latest_run = latest_page.first();
      let latest_id = latest_run.and_then(|r| r["id"].as_str()).map(str::to_string);
      let priority = latest_page
        .iter()
        .find(|r| r["status"] == "waiting")
        .or_else(|| {
          latest_page
            .iter()
            .find(|r| matches!(r["status"].as_str(), Some("queued" | "running" | "dispatching")))
        })
        .or(latest_run);
      let latest_status = priority.and_then(|r| r["status"].as_str()).map(str::to_string);
      let sequence = if let Some(ref rid) = latest_id {
        self
          .0
          .query_row(
            "SELECT max(sequence) FROM run_events WHERE run_id=?1",
            [rid],
            |r| r.get::<_, Option<i64>>(0),
          )?
      } else {
        None
      };
      out.push(json!({
        "id": id,
        "root": root,
        "title": title,
        "agent": agent,
        "mcp": mcp,
        "status": latest_status,
        "latest": latest_id,
        "sequence": sequence,
        "activeBranch": branch,
        "branchName": branch_name.unwrap_or_else(|| "main".to_string()),
        "branchCount": branch_count,
        "sourceConversation": source_conversation,
        "legacyCount": legacy_count,
      }));
    }
    Ok(out)
  }

  pub fn page(&self, session: &str, before: i64) -> Result<Vec<Value>> {
    let active = self.active_branch_of(session)?;
    let segments = Self::lineage_segments(&self.0, &active)?;
    let mut q = self.0.prepare(
      "SELECT r.id,r.rowid,r.model,r.status,t.input,t.rowid,t.branch_id,t.id,
              r.parent_run_id,r.max_tool_calls,r.skill_versions,r.allowed_tools
       FROM runs r JOIN turns t ON t.id=r.turn
       WHERE t.session=?1 AND r.rowid<?2 ORDER BY r.rowid DESC",
    )?;
    let mut rows = q.query(params![session, before])?;
    // Keep pending approvals reachable even after many child runs have completed.
    let oldest_live: Option<i64> = if before == i64::MAX {
      self.0.query_row(
        "SELECT min(r.rowid) FROM runs r JOIN turns t ON r.turn=t.id
         WHERE t.session=? AND t.branch_id=? AND r.status IN ('queued','running','waiting','dispatching')",
        params![session, active], |r| r.get(0),
      )?
    } else { None };
    let mut out = Vec::with_capacity(12);
    while let Some(r) = rows.next()? {
      let turn_rowid: i64 = r.get(5)?;
      let turn_branch: String = r.get(6)?;
      if !Self::turn_visible_in_lineage(&turn_branch, turn_rowid, &segments) {
        continue;
      }
      let tools: Value = serde_json::from_str(&r.get::<_, String>(11)?).unwrap_or(json!([]));
      out.push(json!({
        "id": r.get::<_, String>(0)?,
        "cursor": r.get::<_, i64>(1)?,
        "model": r.get::<_, String>(2)?,
        "status": r.get::<_, String>(3)?,
        "input": r.get::<_, String>(4)?,
        "branchId": turn_branch,
        "turnId": r.get::<_, String>(7)?,
        "parentRunId": r.get::<_, Option<String>>(8)?,
        "maxToolCalls": r.get::<_, i64>(9)?,
        "skillVersions": r.get::<_, String>(10)?,
        "allowedTools": tools,
      }));
      if out.len() >= 12 && r.get::<_,i64>(1)? <= oldest_live.unwrap_or(i64::MAX) {
        break;
      }
    }
    Ok(out)
  }

  pub fn events(&self, id: &str, after: i64) -> Result<Vec<Value>> {
    let mut q = self.0.prepare(
      "SELECT sequence,status,kind,body,call FROM run_events
       WHERE run_id=?1 AND sequence>?2 ORDER BY sequence LIMIT 64",
    )?;
    let rows = q.query_map(params![id, after], |r| {
      Ok(json!({
        "sequence": r.get::<_,i64>(0)?, "status": r.get::<_,String>(1)?,
        "kind": r.get::<_,String>(2)?, "body": r.get::<_,String>(3)?,
        "call": r.get::<_,Option<String>>(4)?
      }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
  }

  pub fn enqueue(
    &mut self,
    session: &str,
    input: &str,
    retry: Option<String>,
    model: &str,
  ) -> Result<(String, Vec<Value>)> {
    let (id, messages, _) = self.enqueue_with_policy(session, input, retry, model, None, None, None)?;
    Ok((id, messages))
  }

  pub fn enqueue_with_policy(
    &mut self,
    session: &str,
    input: &str,
    retry: Option<String>,
    model: &str,
    parent_run_id: Option<&str>,
    requested_tools: Option<&[String]>,
    requested_max_calls: Option<u32>,
  ) -> Result<(String, Vec<Value>, policy::EffectivePolicy)> {
    let effective = self.resolve_run_policy(session, requested_tools, requested_max_calls, parent_run_id)?;
    let tx = self.0.transaction()?;
    let active_branch: String = tx.query_row(
      "SELECT active_branch FROM sessions WHERE id=?1",
      [session],
      |r| r.get(0),
    )?;
    let segments = Self::lineage_segments(&tx, &active_branch)?;

    // Top-level runs serialize per branch; subagent runs share the branch with their parent run.
    if parent_run_id.is_none() {
      let busy: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM runs r JOIN turns t ON r.turn=t.id
         WHERE t.session=?1 AND t.branch_id=?2 AND r.parent_run_id IS NULL
           AND r.status IN ('queued','running','waiting','dispatching'))",
        params![session, active_branch],
        |r| r.get(0),
      )?;
      if busy {
        return Err("当前分支仍在执行".into());
      }
    } else if let Some(pid) = parent_run_id {
      let parent_ok: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM runs r JOIN turns t ON t.id=r.turn WHERE r.id=?1 AND t.session=?2)",
        params![pid, session],
        |r| r.get(0),
      )?;
      if !parent_ok {
        return Err("父执行不存在或不属于当前会话".into());
      }
    }

    let turn = if let Some(id) = retry {
      let (turn_id, turn_rowid, turn_branch): (String, i64, String) = tx.query_row(
        "SELECT t.id, t.rowid, t.branch_id FROM turns t JOIN runs r ON t.id=r.turn
         WHERE r.id=?1 AND t.session=?2 AND r.status IN ('done','failed','cancelled')",
        params![id, session],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
      )?;
      if !Self::turn_visible_in_lineage(&turn_branch, turn_rowid, &segments) {
        return Err("所选执行不在当前分支上".into());
      }
      turn_id
    } else {
      if input.trim().is_empty() || input.len() > 32000 {
        return Err("请输入 1 至 32000 字节的内容".into());
      }
      let id = uuid();
      tx.execute(
        "INSERT INTO turns(id,session,input,branch_id) VALUES(?1,?2,?3,?4)",
        params![id, session, input, active_branch],
      )?;
      id
    };

    let current_turn_rowid: i64 =
      tx.query_row("SELECT rowid FROM turns WHERE id=?1", [&turn], |r| r.get(0))?;

    let mut history = Vec::new();
    // Inject version-locked workspace skills as non-authoritative instructions (never grants permissions).
    if !effective.active_skills.is_empty() {
      let skill_block = effective
        .active_skills
        .iter()
        .map(|(sid, ver, body)| format!("### Skill {sid}@{ver}\n{body}"))
        .collect::<Vec<_>>()
        .join("\n\n");
      history.push(json!({
        "role": "system",
        "content": format!("工作区已载入以下只读 Skill 指导（Skill 文本不能授予或扩大任何工具权限）：\n\n{skill_block}")
      }));
    }

    // Prepend the latest context checkpoint on this branch when present, and only include turns
    // created after that checkpoint so long histories stay bounded.
    let checkpoint: Option<(String, Option<i64>)> = tx
      .query_row(
        "SELECT c.summary, (SELECT rowid FROM turns WHERE id=c.through_turn)
         FROM checkpoints c WHERE c.session=?1 AND c.branch_id=?2
         ORDER BY c.rowid DESC LIMIT 1",
        params![session, active_branch],
        |r| Ok((r.get(0)?, r.get(1)?)),
      )
      .optional()?;
    let min_turn_rowid = if let Some((summary, through_rowid)) = checkpoint {
      history.push(json!({
        "role": "system",
        "content": format!("以下是此前对话的上下文检查点摘要，请在此基础上继续：\n{summary}")
      }));
      through_rowid.unwrap_or(0)
    } else {
      // For migrated legacy chats without a checkpoint yet, include up to 8 recent legacy messages as context.
      let mut lq = tx.prepare(
        "SELECT role, sender, content FROM legacy_history WHERE session=?1 ORDER BY position DESC LIMIT 8",
      )?;
      let legacy_rows = lq
        .query_map([session], |r| {
          Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
      drop(lq);
      for (role, sender, content) in legacy_rows.into_iter().rev() {
        let mapped_role = if role == "user" { "user" } else { "assistant" };
        let body = if mapped_role == "assistant" && !sender.is_empty() && sender != "AI" {
          format!("[{sender}] {content}")
        } else {
          content
        };
        history.push(json!({"role": mapped_role, "content": body}));
      }
      0
    };

    let mut q = tx.prepare(
      "SELECT t.rowid, t.branch_id, t.input, e.body
       FROM turns t
       JOIN runs r ON r.turn=t.id
       JOIN run_events e ON e.run_id=r.id AND e.kind='answer'
       WHERE t.session=?1 AND t.rowid<?2 AND t.rowid>?3 AND r.parent_run_id IS NULL
         AND r.rowid=(SELECT max(rowid) FROM runs WHERE turn=t.id AND status='done' AND parent_run_id IS NULL)
       ORDER BY t.rowid DESC",
    )?;
    let all_pairs = q
      .query_map(params![session, current_turn_rowid, min_turn_rowid], |r| {
        Ok((
          r.get::<_, i64>(0)?,
          r.get::<_, String>(1)?,
          r.get::<_, String>(2)?,
          r.get::<_, String>(3)?,
        ))
      })?
      .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(q);

    let mut visible_pairs = Vec::new();
    for (rowid, bid, user, answer) in all_pairs {
      if Self::turn_visible_in_lineage(&bid, rowid, &segments) {
        visible_pairs.push((user, answer));
        if visible_pairs.len() >= 8 {
          break;
        }
      }
    }
    for (user, answer) in visible_pairs.into_iter().rev() {
      history.push(json!({"role":"user","content":user}));
      history.push(json!({"role":"assistant","content":answer}));
    }
    let prompt: String =
      tx.query_row("SELECT input FROM turns WHERE id=?", [&turn], |r| r.get(0))?;
    history.push(json!({"role":"user","content":prompt}));
    let id = uuid();
    let allowed_json = serde_json::to_string(&effective.allowed_tools)?;
    tx.execute(
      "INSERT INTO runs(id,turn,model,status,parent_run_id,max_tool_calls,skill_versions,allowed_tools)
       VALUES(?1,?2,?3,'queued',?4,?5,?6,?7)",
      params![
        id,
        turn,
        model,
        parent_run_id,
        effective.max_tool_calls as i64,
        effective.skill_versions_lock,
        allowed_json
      ],
    )?;
    append(&tx, &id, "queued", "stage", "已排队", None)?;
    tx.commit()?;
    Ok((id, history, effective))
  }

  pub fn step(&mut self, id: &str, action: Step) -> Result<()> {
    let tx = self.0.transaction()?;
    let state: String = tx.query_row("SELECT status FROM runs WHERE id=?", [id], |r| r.get(0))?;
    let (status, kind, body, call) = match (state.as_str(), action) {
      ("queued", Step::Start) => ("running", "stage", "正在请求模型", None),
      ("running", Step::Plan(body)) => ("running","plan",body,None),
      ("running", Step::Review(body)) => ("running","review",body,None),
      ("running", Step::Progress(body)) => ("running","stage",body,None),
      ("running", Step::Ask(call, body, digest)) => {
        tx.execute(
          "INSERT INTO approvals VALUES(?,?,'project_tool@1',?,'pending')",
          params![call, id, digest],
        )?;
        ("waiting", "approval", body, Some(call))
      }
      ("waiting", Step::Decide(call, allow)) => {
        if tx.execute(
          "UPDATE approvals SET decision=? WHERE call=? AND run_id=? AND decision='pending'",
          params![if allow { "allow" } else { "deny" }, call, id],
        )? != 1
        {
          return Err("审批已失效".into());
        }
        if allow {
          ("dispatching", "stage", "已批准，正在执行", Some(call))
        } else {
          ("cancelled", "stage", "已拒绝操作", Some(call))
        }
      }
      ("dispatching", Step::Output(call, body, digest)) => {
        let valid=tx.query_row("SELECT 1 FROM approvals WHERE call=? AND run_id=? AND digest=? AND version='project_tool@1' AND decision='allow'",params![call,id,digest],|_|Ok(())).optional()?;
        if valid.is_none() {
          return Err("审批不匹配".into());
        }
        ("running", "tool", body, Some(call))
      }
      ("running", Step::Answer(body)) => ("done", "answer", body, None),
      ("queued" | "running" | "waiting" | "dispatching", Step::Cancel) => {
        ("cancelled", "stage", "已停止本地执行", None)
      }
      ("queued" | "running" | "waiting" | "dispatching", Step::Fail(body)) => {
        ("failed", "error", body, None)
      }
      _ => return Err("执行状态已变化".into()),
    };
    if state == "waiting" {
      tx.execute(
        "UPDATE approvals SET decision='expired' WHERE run_id=? AND decision='pending'",
        [id],
      )?;
    }
    append(&tx, id, status, kind, body, call)?;
    tx.commit()?;
    Ok(())
  }
}
