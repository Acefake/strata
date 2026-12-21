use super::*;

#[test]
fn approval_is_single_use_and_cancel_rejects_late_output() -> Result<()> {
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create("/test", "agent", "", "demo")?;
  let (run, _) = db.enqueue(&session, "hello", None, "model")?;
  assert_eq!(db.events(&run, 0)?[0]["status"], "queued");
  assert!(db.enqueue(&session, "other", None, "model").is_err());
  db.step(&run, Step::Start)?;
  db.step(&run, Step::Ask("call", "path", "digest"))?;
  assert!(db.step(&run, Step::Decide("wrong", true)).is_err());
  db.step(&run, Step::Decide("call", true))?;
  assert!(db.step(&run, Step::Decide("call", true)).is_err());
  assert!(db.step(&run, Step::Output("call", "file", "changed")).is_err());
  db.step(&run, Step::Cancel)?;
  assert!(db.step(&run, Step::Output("call", "file", "digest")).is_err());
  assert!(db.step(&run, Step::Answer("late")).is_err());
  let events = db.events(&run, 2)?;
  assert_eq!(events.len(), 3);
  assert_eq!(events[0]["sequence"], 3);
  assert_eq!(events[2]["status"], "cancelled");
  let summary = &db.sessions()?[0];
  assert_eq!(summary["latest"], run);
  assert_eq!(summary["sequence"], 5);
  let (retry, _) = db.enqueue(&session, "", Some(run), "model")?;
  db.step(&retry, Step::Start)?;
  db.step(&retry, Step::Ask("second", "path", "digest"))?;
  db.step(&retry, Step::Decide("second", false))?;
  assert!(db.step(&retry, Step::Decide("second", true)).is_err());
  assert_eq!(db.events(&retry, 3)?[0]["status"], "cancelled");
  Ok(())
}

#[test]
fn restart_does_not_replay_dispatch_or_lose_prior_answer() -> Result<()> {
  let path = std::env::temp_dir().join(uuid());
  let mut db = Store::open(&path)?;
  let session = db.create("/project", "agent", "", "demo")?;
  let (first, _) = db.enqueue(&session, "input", None, "model")?;
  db.step(&first, Step::Start)?;
  db.step(&first, Step::Answer("private answer"))?;
  let (second, history) = db.enqueue(&session, "", Some(first.clone()), "model")?;
  assert_eq!(history.len(), 1);
  db.step(&second, Step::Start)?;
  db.step(&second, Step::Ask("call", "path", "hash"))?;
  db.step(&second, Step::Decide("call", true))?;

  let pending = db.create("/other", "agent", "", "other")?;
  let (third, _) = db.enqueue(&pending, "next", None, "model")?;
  drop(db);
  let mut other = Store::open(&path)?;
  assert_eq!(other.events(&first, 2)?[0]["body"], "private answer");
  assert_eq!(other.events(&second, 4)?[0]["status"], "unknown");
  assert_eq!(other.events(&third, 1)?[0]["status"], "failed");
  assert!(other.enqueue(&session, "", Some(second), "model").is_err());
  assert!(!json!(other.sessions()?).to_string().contains("private answer"));
  let page = other.page(&session, i64::MAX)?;
  assert_eq!(page.len(), 2);
  assert_eq!(
    other.page(&session, page[0]["cursor"].as_i64().unwrap())?[0]["id"],
    first
  );
  drop(other);
  std::fs::remove_file(path)?;
  Ok(())
}

#[test]
fn directory_boundary() -> Result<()> {
  let root = std::env::temp_dir().join(uuid());
  std::fs::create_dir(&root)?;
  let root = root.canonicalize()?;
  std::fs::write(root.join("ok"), "text")?;
  assert!(executor::checked(&root, "ok").is_ok());
  assert!(executor::checked(&root, "../outside").is_err());
  assert!(executor::checked(&root, "/etc/passwd").is_err());
  #[cfg(unix)]
  {
    std::os::unix::fs::symlink("/etc/passwd", root.join("outside"))?;
    assert!(executor::checked(&root, "outside").is_err());
  }
  std::fs::remove_dir_all(root)?;
  Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn approved_mcp_result_reaches_model_without_persisting_private_fields() -> Result<()> {
  exercise_read(false).await?;
  exercise_read(true).await
}

#[cfg(unix)]
async fn exercise_read(use_mcp: bool) -> Result<()> {
  use std::io::{BufRead, BufReader, Read, Write};
  let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
  let url = format!("http://{}/v1", listener.local_addr()?);
  let mock = std::thread::spawn(move || {
    for round in 0..2 {
      let (mut stream, _) = listener.accept().unwrap();
      let mut reader = BufReader::new(&stream);
      let mut size = 0;
      loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        if line == "\r\n" {
          break;
        }
        if let Some(s) = line.to_lowercase().strip_prefix("content-length:") {
          size = s.trim().parse().unwrap()
        }
      }
      let mut bytes = vec![0; size];
      reader.read_exact(&mut bytes).unwrap();
      let input: Value = serde_json::from_slice(&bytes).unwrap();
      let message = if round == 0 {
        assert_eq!(input["tools"][0]["function"]["name"], "read_text_file");
        json!({"reasoning_content":"private_marker","tool_calls":[{"id":"remote-id","type":"function","function":{"name":"read_text_file","arguments":"{\"path\":\"demo.txt\"}"}}]})
      } else {
        assert!(!input.to_string().contains("private_marker"));
        assert_eq!(input["messages"][2]["tool_call_id"], "remote-id");
        assert!(input["messages"][2]["content"]
          .as_str()
          .unwrap()
          .contains("demo-result"));
        json!({"content":"final answer"})
      };
      let response = json!({"choices":[{"message":message}]}).to_string();
      write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",response.len(),response).unwrap();
    }
  });
  let root = std::env::temp_dir().join(uuid());
  std::fs::create_dir(&root)?;
  let root = root.canonicalize()?;
  std::fs::write(root.join("demo.txt"), "demo-result")?;
  let agent: crate::storage::ExternalAgentRecord = serde_json::from_value(json!({
    "kind":"openai_api","name":"test","id":"demo","model":"test","apiKey":"secret_marker","baseUrl":url
  }))?;
  let script = r#"
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*) result='{"protocolVersion":"2024-11-05","capabilities":{}}' ;;
    *'"method":"tools/list"'*) result='{"tools":[{"name":"read_text_file","inputSchema":{"type":"object"}}]}' ;;
    *'"method":"tools/call"'*) result='{"content":[{"type":"text","text":"demo-result"}]}' ;;
    *) continue ;;
  esac
  printf '{"jsonrpc":"2.0","id":%s,"result":%s}\n' "$id" "$result"
done
"#;
  let server: crate::storage::McpServerConfig =
    serde_json::from_value(json!({"id":"files","name":"Files","command":"sh","args":["-c",script]}))?;
  let manager = Arc::new(SessionManager::new(root.clone()));
  {
    let mut state = manager.inner.lock().await;
    state.store.external_agents.push(agent.clone());
    state.store.settings.mcp_servers.push(server.clone());
  }
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create("test", "demo", "files", "demo")?;
  let (id, messages) = db.enqueue(&session, "read", None, "test")?;
  let db = Mutex::new(db);
  let (tx, rx) = watch::channel(Signal::Start);
  let job = executor::Job {
    options: Default::default(),
    id: id.clone(),
    session: session.clone(),
    root: root.clone(),
    agent: manager
      .workspace_sources()
      .await
      .0
      .into_iter()
      .find(|a| a.id == "demo")
      .unwrap(),
    server: use_mcp.then_some(server),
    messages,
    allowed_tools: vec!["read_text_file".to_string()],
    max_tool_calls: 4,
  };
  tokio::time::timeout(
    std::time::Duration::from_secs(12),
    job.execute(
      None,
      manager,
      rx,
      |step| {
        let mut db = db.lock().unwrap();
        if let Step::Ask(call, _, _) = step {
          assert_ne!(call, "remote-id");
          db.step(&id, step)?;
          db.step(&id, Step::Decide(call, true))?;
          tx.send_replace(Signal::Allow(call.to_string()));
          Ok(())
        } else {
          db.step(&id, step)
        }
      },
      || Ok(()),
    ),
  )
  .await??;
  mock.join().unwrap();
  let events = db.lock().unwrap().events(&id, 0)?;
  assert_eq!(events.last().unwrap()["body"], "final answer");
  assert_eq!(events.iter().filter(|e| e["kind"] == "tool").count(), 1);
  assert!(!json!(events).to_string().contains("_marker"));
  std::fs::remove_dir_all(root)?;
  Ok(())
}

#[test]
fn branches_isolate_future_history_and_reject_uncommitted_forks() -> Result<()> {
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create("/repo", "agent", "", "branch-demo")?;
  let (r1, _) = db.enqueue(&session, "step 1", None, "m")?;
  db.step(&r1, Step::Start)?;
  db.step(&r1, Step::Answer("ans 1"))?;

  let (r2, _) = db.enqueue(&session, "step 2", None, "m")?;
  db.step(&r2, Step::Start)?;
  db.step(&r2, Step::Ask("c1", "read file", "dig"))?;
  // Forking from a waiting/pending run must fail so pending approvals are never inherited.
  assert!(db.create_branch(&session, Some(&r2), "bad-fork").is_err());

  // Forking from the committed r1 succeeds and isolates from r2.
  let exp_branch = db.create_branch(&session, Some(&r1), "experiment")?;
  let page_exp = db.page(&session, i64::MAX)?;
  assert_eq!(page_exp.len(), 1);
  assert_eq!(page_exp[0]["id"], r1);

  let (r3, hist_exp) = db.enqueue(&session, "step 2 alt", None, "m")?;
  assert_eq!(hist_exp.len(), 3); // step 1, ans 1, step 2 alt (no r2)
  db.step(&r3, Step::Start)?;
  db.step(&r3, Step::Answer("ans alt"))?;

  let branches = db.branches(&session)?;
  assert_eq!(branches.len(), 2);
  let main_branch = branches[0]["id"].as_str().unwrap().to_string();
  db.switch_branch(&session, &main_branch)?;
  let page_main = db.page(&session, i64::MAX)?;
  assert_eq!(page_main.len(), 2);
  assert_eq!(page_main[0]["id"], r2);
  assert_eq!(page_main[1]["id"], r1);

  // Switch back to experiment and verify artifacts + checkpoints are scoped to active branch.
  db.switch_branch(&session, &exp_branch)?;
  let art_id = db.save_artifact(
    &session,
    Some(&r3),
    "report",
    "summary.md",
    "text/markdown",
    "# Alt",
  )?;
  assert!(!art_id.is_empty());
  assert_eq!(db.list_artifacts(&session)?.len(), 1);

  let cp_id = db.create_checkpoint(&session, "已总结前两轮结论")?;
  assert!(!cp_id.is_empty());
  let (_r4, hist_after_cp) = db.enqueue(&session, "continue", None, "m")?;
  assert_eq!(hist_after_cp[0]["role"], "system");
  assert!(hist_after_cp[0]["content"]
    .as_str()
    .unwrap()
    .contains("已总结前两轮结论"));
  assert_eq!(hist_after_cp.len(), 2); // system checkpoint + current user prompt

  // Main branch must not see experiment's artifacts or checkpoints.
  db.switch_branch(&session, &main_branch)?;
  assert!(db.list_artifacts(&session)?.is_empty());
  assert!(db.list_checkpoints(&session)?.is_empty());
  Ok(())
}

#[test]
fn import_legacy_preserves_original_identity_and_timestamps_without_fabricating_runs() -> Result<()> {
  let mut db = Store::open(":memory:".as_ref())?;
  let rows = vec![
    (
      "user".to_string(),
      "我".to_string(),
      1_700_000_001,
      "第一句".to_string(),
    ),
    (
      "assistant".to_string(),
      "Claude".to_string(),
      1_700_000_002,
      "旧回复".to_string(),
    ),
  ];
  let sid = db.import_legacy("/repo", "agent", "", "旧群聊", "group:legacy-1", &rows)?;
  // Idempotent re-import returns the same session.
  let sid2 = db.import_legacy("/repo", "agent", "", "旧群聊", "group:legacy-1", &rows)?;
  assert_eq!(sid, sid2);
  // No fabricated runs exist yet.
  assert!(db.page(&sid, i64::MAX)?.is_empty());
  // Original sender identity and timestamps are preserved.
  let history = db.legacy_history(&sid, 50)?;
  assert_eq!(history.len(), 2);
  assert_eq!(history[1]["sender"], "Claude");
  assert_eq!(history[1]["createdAtMs"], 1_700_000_002);
  // New follow-up includes legacy history as context.
  let (_run, messages) = db.enqueue(&sid, "接着分析", None, "m")?;
  assert_eq!(messages.len(), 3);
  assert!(messages[1]["content"]
    .as_str()
    .unwrap()
    .contains("[Claude] 旧回复"));
  Ok(())
}

#[test]
fn workspace_skills_and_mcp_credentials_are_isolated_across_projects() -> Result<()> {
  let mut db = Store::open(":memory:".as_ref())?;
  let s_alpha = db.create("/project-alpha", "agent", "mcp-a", "Alpha")?;
  let s_beta = db.create("/project-beta", "agent", "mcp-b", "Beta")?;

  // Project Alpha pins skill v1 + cred-alpha; Project Beta pins skill v2 + cred-beta.
  db.upsert_workspace_skill(&s_alpha, "lint", "1.0.0", "Lint v1", "Use v1 rules", true)?;
  db.upsert_workspace_skill(&s_beta, "lint", "2.0.0", "Lint v2", "Use v2 rules", true)?;
  db.upsert_workspace_mcp(
    &s_alpha,
    "mcp-a",
    "cred:alpha-token-ref",
    &["read_text_file".into()],
    true,
  )?;
  db.upsert_workspace_mcp(
    &s_beta,
    "mcp-b",
    "cred:beta-token-ref",
    &["read_text_file".into()],
    true,
  )?;

  let cfg_alpha = db.workspace_config(&s_alpha)?;
  let cfg_beta = db.workspace_config(&s_beta)?;
  assert!(cfg_alpha.to_string().contains("cred:alpha-token-ref"));
  assert!(!cfg_alpha.to_string().contains("cred:beta-token-ref"));
  assert!(!cfg_beta.to_string().contains("cred:alpha-token-ref"));

  let pol_alpha = db.resolve_run_policy(&s_alpha, None, None, None)?;
  let pol_beta = db.resolve_run_policy(&s_beta, None, None, None)?;
  assert_eq!(pol_alpha.skill_versions_lock, "lint@1.0.0");
  assert_eq!(pol_beta.skill_versions_lock, "lint@2.0.0");
  assert_eq!(pol_alpha.credential_ref.as_deref(), Some("cred:alpha-token-ref"));
  assert_eq!(pol_beta.credential_ref.as_deref(), Some("cred:beta-token-ref"));

  // Enabling two versions of the same skill in one project surfaces a conflict and blocks execution.
  db.upsert_workspace_skill(&s_alpha, "lint", "1.1.0", "Lint v1.1", "New rules", true)?;
  let cfg_conflict = db.workspace_config(&s_alpha)?;
  assert_eq!(cfg_conflict["conflicts"].as_array().unwrap().len(), 1);
  assert!(db.resolve_run_policy(&s_alpha, None, None, None).is_err());

  // Disable old version -> conflict resolves; old version remains in table for history.
  db.upsert_workspace_skill(&s_alpha, "lint", "1.0.0", "Lint v1", "Use v1 rules", false)?;
  let pol_alpha2 = db.resolve_run_policy(&s_alpha, None, None, None)?;
  assert_eq!(pol_alpha2.skill_versions_lock, "lint@1.1.0");

  // Revoking Alpha permissions blocks Alpha immediately without affecting Beta.
  let (r_alpha, _, _) = db.enqueue_with_policy(&s_alpha, "check", None, "m", None, None, None)?;
  let active = db.revoke_workspace_permissions(&s_alpha, None)?;
  assert_eq!(active, vec![r_alpha]);
  assert!(db.resolve_run_policy(&s_alpha, None, None, None).is_err());
  assert!(db.resolve_run_policy(&s_beta, None, None, None).is_ok());
  Ok(())
}

#[test]
fn plugins_and_subagents_enforce_capability_intersection_and_preserve_history() -> Result<()> {
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create("/repo-plugins", "agent", "", "Plugin & Subagent")?;

  // Reject plugin requesting uncontrolled capability or newer protocol version.
  let bad_manifest = policy::PluginManifest {
    id: "evil".into(),
    name: "Evil".into(),
    version: "1.0.0".into(),
    min_protocol_version: 1,
    capabilities: vec!["shell_exec".into()],
    skills: vec![],
    mcp_server_ids: vec![],
    default_agent_id: None,
  };
  assert!(db.install_plugin(&session, &bad_manifest).is_err());

  // Install declarative plugin contributing a read-only skill.
  let good_manifest = policy::PluginManifest {
    id: "reviewer".into(),
    name: "Code Reviewer".into(),
    version: "1.0.0".into(),
    min_protocol_version: 1,
    capabilities: vec!["skills".into()],
    skills: vec![policy::PluginSkillContribution {
      skill_id: "checklist".into(),
      version: "1.0.0".into(),
      title: "Review Checklist".into(),
      instructions: "Check invariants and edge cases.".into(),
    }],
    mcp_server_ids: vec![],
    default_agent_id: None,
  };
  db.install_plugin(&session, &good_manifest)?;

  // Parent run has budget=2 and read_text_file.
  let (parent_id, parent_msgs, parent_policy) = db.enqueue_with_policy(
    &session,
    "audit src/",
    None,
    "m",
    None,
    Some(&["read_text_file".into()]),
    Some(2),
  )?;
  assert_eq!(parent_policy.max_tool_calls, 2);
  assert!(parent_msgs[0]["content"]
    .as_str()
    .unwrap()
    .contains("plugin:reviewer:checklist@1.0.0"));
  db.step(&parent_id, Step::Start)?;

  // Subagent requests budget=4 and an extra tool, but intersection caps it at parent's budget=2 and allowed set.
  let (child_id, _, child_policy) = db.enqueue_with_policy(
    &session,
    "inspect file A",
    None,
    "m",
    Some(&parent_id),
    Some(&["read_text_file".into(), "write_file".into()]),
    Some(4),
  )?;
  assert_eq!(child_policy.max_tool_calls, 2);
  assert_eq!(child_policy.allowed_tools, vec!["read_text_file"]);
  assert_eq!(db.child_runs(&parent_id)?.len(), 1);
  assert_eq!(db.child_runs(&parent_id)?[0]["id"], child_id);

  // Subagent with empty tool intersection runs purely text-only.
  let (_text_child, _, text_policy) = db.enqueue_with_policy(
    &session,
    "summarize",
    None,
    "m",
    Some(&parent_id),
    Some(&[]),
    Some(1),
  )?;
  assert!(text_policy.allowed_tools.is_empty());
  assert_eq!(text_policy.max_tool_calls, 1);

  db.step(&parent_id, Step::Answer("audit complete"))?;

  // Uninstalling the plugin disables its skills but preserves past runs and history intact.
  db.uninstall_plugin(&session, "reviewer")?;
  assert!(db.workspace_config(&session)?["plugins"]
    .as_array()
    .unwrap()
    .is_empty());
  let events = db.events(&parent_id, 0)?;
  assert_eq!(events.last().unwrap()["body"], "audit complete");
  let next_pol = db.resolve_run_policy(&session, None, None, None)?;
  assert!(next_pol.active_skills.is_empty());
  Ok(())
}

#[test]
fn bounded_project_operations() -> Result<()> {
  let dir = tempfile::tempdir()?;
  let root = dir.path().canonicalize()?;
  let path = root.join("demo.txt");
  std::fs::write(&path, "alpha\nbeta")?;
  std::fs::write(root.join(".env"), "alpha SECRET")?;
  assert!(project::resolve(&root, "../", "list_directory").is_err());
  assert!(project::resolve(&root, ".env", "edit_file").is_err());
  assert_eq!(project::scan(&root, &root, Some("alpha"))?, "demo.txt:1: alpha\n");
  let args = json!({"old":"beta","new":"gamma"});
  let edit = project::Change::plan(&path, &args, false)?;
  assert!(edit.preview.contains("- beta"));
  std::fs::write(&path, "concurrent beta")?;
  assert!(edit.apply(&path).is_err());
  project::Change::plan(&path, &args, false)?.apply(&path)?;
  assert_eq!(std::fs::read_to_string(&path)?, "concurrent gamma");
  assert!(project::Change::plan(&path, &json!({"content":"replace"}), true)?
    .apply(&path)
    .is_err());
  Ok(())
}

#[tokio::test]
async fn workspace_login_sources_follow_auth_and_brain_order() -> Result<()> {
  use crate::storage::{AuthState, BrainStrategy};
  let root = std::env::temp_dir().join(uuid());
  std::fs::create_dir(&root)?;
  let manager = SessionManager::new(root.clone());
  let mut keys = vec![];
  {
    let mut state = manager.inner.lock().await;
    for pid in ["muse", "hark", "cue", "xiaodou", "dot", "gemini"] {
      let id = uuid();
      state.store.accounts.push(serde_json::from_value(json!({
        "providerId":pid, "uuid":id, "alias":pid, "authState":"authenticated", "createdAtMs":1
      }))?);
      keys.push(format!("{pid}:{id}"));
    }
    let cu = &mut state.store.settings.computer_use;
    cu.local_brain_agent_keys = keys[..2].to_vec();
    cu.local_brain_strategy = Some(BrainStrategy::RoundRobin);
  }
  let (sources, _) = manager.workspace_sources().await;
  assert_eq!(sources.len(), 7);
  for (s, key) in sources.iter().zip(&keys) {
    assert_eq!(&s.id, key);
    assert_eq!(s.targets.len(), 1);
  }
  let brain = sources.iter().find(|s| s.id == "brain").unwrap();
  assert_eq!(manager.workspace_run_targets(brain)[0].label(), "muse (muse)");
  assert_eq!(manager.workspace_run_targets(brain)[0].label(), "hark (hark)");
  manager.inner.lock().await.store.accounts[0].auth_state = AuthState::LoggedOut;
  let (after, _) = manager.workspace_sources().await;
  assert!(!after.iter().any(|a| a.id == keys[0]));
  assert!(!after.contains(brain));
  assert!(after.contains(&sources[1]));
  drop(manager);
  std::fs::remove_dir_all(root)?;
  Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn workspace_cli_fallback_approves_and_pins_the_file_recipient() -> Result<()> {
  let root = std::env::temp_dir().join(uuid());
  std::fs::create_dir(&root)?;
  let root = root.canonicalize()?;
  std::fs::write(root.join("demo.txt"), "approved-data")?;
  let manager = Arc::new(SessionManager::new(root.clone()));
  {
    let mut state = manager.inner.lock().await;
    for (id, script) in [
      ("first", "exit 1"),
      (
        "second",
        r#"input=$(cat)
case "$input" in
  *approved-data*) echo verified ;;
  *) echo '{"workspace_tool":"read_text_file","path":"demo.txt"}' ;;
esac"#,
      ),
    ] {
      state.store.external_agents.push(serde_json::from_value(json!({
        "kind":"local_cli","id":id,"name":id,"command":"/bin/sh","args":["-c",script]
      }))?);
      state
        .store
        .settings
        .computer_use
        .local_brain_agent_keys
        .push(format!("cli:{id}"));
    }
  }
  let (agents, _) = manager.workspace_sources().await;
  assert!(agents.iter().any(|a| a.id == "cli:second"));
  let job = executor::Job {
    options: Default::default(),
    id: uuid(),
    session: uuid(),
    root: root.clone(),
    agent: agents.into_iter().find(|a| a.id == "brain").unwrap(),
    server: None,
    messages: vec![json!({"role":"user","content":"read demo.txt"})],
    allowed_tools: vec!["read_text_file".into()],
    max_tool_calls: 1,
  };
  let (tx, rx) = watch::channel(Signal::Start);
  let events = Mutex::new(vec![]);
  job
    .execute(
      None,
      manager,
      rx,
      |step| {
        match step {
          Step::Ask(call, detail, _) => {
            assert!(detail.contains("second (CLI)"));
            tx.send_replace(Signal::Allow(call.to_string()));
            events.lock().unwrap().push("ask");
          }
          Step::Output(_, "approved-data", _) => events.lock().unwrap().push("output"),
          Step::Answer("verified") => events.lock().unwrap().push("answer"),
          _ => {}
        }
        Ok(())
      },
      || Ok(()),
    )
    .await?;
  assert_eq!(*events.lock().unwrap(), ["ask", "output", "answer"]);
  std::fs::remove_dir_all(root)?;
  Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn project_review_requires_approval_before_each_step() -> Result<()> {
  let dir = tempfile::tempdir()?;
  let root = dir.path().canonicalize()?;
  let file = root.join("demo.txt");
  std::fs::write(&file, "before")?;
  let manager = Arc::new(SessionManager::new(root.clone()));
  let script = r#"input=$(cat)
case "$input" in
  *已写入文件*) echo '# Review complete' ;;
  *'"content":"before"'*) echo '{"workspace_tool":"edit_file","path":"demo.txt","old":"before","new":"after"}' ;;
  *'demo.txt:1: before'*) echo '{"workspace_tool":"read_text_file","path":"demo.txt"}' ;;
  *'demo.txt'*) echo '{"workspace_tool":"search_files","path":".","query":"before"}' ;;
  *) echo '{"workspace_tool":"list_directory","path":"."}' ;;
esac"#;
  manager
    .inner
    .lock()
    .await
    .store
    .external_agents
    .push(serde_json::from_value(json!({
      "kind":"local_cli","id":"review","name":"Review","command":"/bin/sh","args":["-c",script]
    }))?);
  let agent = manager
    .workspace_sources()
    .await
    .0
    .into_iter()
    .find(|a| a.id == "cli:review")
    .unwrap();
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create(root.to_str().unwrap(), &agent.id, "", "Review")?;
  let mut requested: Vec<_> = project::READ.iter().map(|s| s.to_string()).collect();
  assert!(!db
    .resolve_run_policy(&session, Some(&requested), None, None)?
    .allowed_tools
    .contains(&"edit_file".into()));
  requested.push("edit_file".into());
  let (id, messages, policy) =
    db.enqueue_with_policy(&session, "review", None, "cli", None, Some(&requested), None)?;
  let job = executor::Job {
    options: Default::default(),
    id: id.clone(),
    session,
    root,
    agent,
    server: None,
    messages,
    allowed_tools: policy.allowed_tools,
    max_tool_calls: policy.max_tool_calls,
  };
  let (tx, rx) = watch::channel(Signal::Start);
  let db = Mutex::new(db);
  job
    .execute(
      None,
      manager,
      rx,
      |step| {
        let mut db = db.lock().unwrap();
        if let Step::Ask(call, detail, _) = step {
          assert_eq!(std::fs::read_to_string(&file)?, "before");
          if detail.contains("edit_file") {
            assert!(detail.contains("- before\n+ after"))
          }
          db.step(&id, step)?;
          db.step(&id, Step::Decide(call, true))?;
          tx.send_replace(Signal::Allow(call.to_string()));
          Ok(())
        } else {
          db.step(&id, step)
        }
      },
      || Ok(()),
    )
    .await?;
  let events = db.lock().unwrap().events(&id, 0)?;
  assert_eq!(events.iter().filter(|r| r["kind"] == "approval").count(), 4);
  assert_eq!(events.last().unwrap()["body"], "# Review complete");
  assert_eq!(std::fs::read_to_string(file)?, "after");
  Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn team_plan_mcp_and_terminal_return_to_lead() -> Result<()> {
  let dir = tempfile::tempdir()?;
  let root = dir.path().canonicalize()?;
  let mgr = Arc::new(SessionManager::new(root.clone()));
  let server: crate::storage::McpServerConfig = serde_json::from_value(json!({
   "id":"demo","name":"Demo","command":"/bin/sh","args":["-c",r#"
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*) result='{"protocolVersion":"2024-11-05","capabilities":{}}' ;;
    *'"method":"tools/list"'*) result='{"tools":[{"name":"lookup","inputSchema":{"type":"object"}},{"name":"hidden","inputSchema":{"type":"object"}}]}' ;;
    *'"method":"tools/call"'* ) result='{"content":[{"type":"text","text":"lookup-result"}]}' ;;
    *) continue ;;
  esac
  printf '{"jsonrpc":"2.0","id":%s,"result":%s}\n' "$id" "$result"
done"#]}))?;
  let lead = r#"input=$(cat)
case "$input" in
 *mcp__demo__hidden*) exit 1 ;;
 *只输出计划*) echo 'plan-marker' ;;
 *lookup-result*) echo 'aggregated' ;;
 *'exit status: 0'*) echo '{"workspace_tool":"mcp__demo__lookup","term":"a"}' ;;
 *plan-marker*review-alpha*review-beta*) echo '{"workspace_tool":"run_command","program":"/bin/echo","args":["command-output"]}' ;;
 *) echo unexpected ;;
esac"#;
  {
    let mut state = mgr.inner.lock().await;
    for (name, script) in [
      ("lead", lead),
      (
        "alpha",
        "if grep -q old-private-history; then exit 1; fi; echo review-alpha",
      ),
      ("beta", "cat >/dev/null; echo review-beta"),
    ] {
      state.store.external_agents.push(serde_json::from_value(
        json!({"kind":"local_cli","id":name,"name":name,"command":"/bin/sh","args":["-c",script]}),
      )?);
    }
    state.store.settings.mcp_servers.push(server.clone());
  }
  let options = actions::Options {
    plan: true,
    browser: true,
    terminal: true,
    reviewers: vec!["cli:alpha".into(), "cli:beta".into()],
    remote: vec!["lookup".into()],
  };
  let agent = mgr
    .workspace_sources()
    .await
    .0
    .into_iter()
    .find(|a| a.id == "cli:lead")
    .unwrap();
  let mut db = Store::open(":memory:".as_ref())?;
  let session = db.create(root.to_str().unwrap(), &agent.id, "demo", "review")?;
  let tools = options.tools(root.to_str().unwrap(), "demo", false)?;
  let (id, mut messages, policy) =
    db.enqueue_with_policy(&session, "task", None, "cli", None, Some(&tools), None)?;
  messages.insert(0, json!({"role":"assistant","content":"old-private-history"}));
  let job = executor::Job {
    id: id.clone(),
    session,
    root,
    agent,
    server: Some(server),
    messages,
    allowed_tools: policy.allowed_tools,
    max_tool_calls: policy.max_tool_calls,
    options,
  };
  let db = Mutex::new(db);
  let (tx, rx) = watch::channel(Signal::Start);
  job
    .execute(
      None,
      mgr,
      rx,
      |step| {
        if let Step::Preview(_) = step {
          return Ok(());
        }
        let mut db = db.lock().unwrap();
        if let Step::Ask(call, detail, _) = step {
          assert!(detail.contains("/bin/echo") || detail.contains("lookup"));
          db.step(&id, step)?;
          db.step(&id, Step::Decide(call, true))?;
          tx.send_replace(Signal::Allow(call.into()));
          Ok(())
        } else {
          db.step(&id, step)
        }
      },
      || Ok(()),
    )
    .await?;
  let events = db.lock().unwrap().events(&id, 0)?;
  assert_eq!(events.last().unwrap()["body"], "aggregated");
  for (kind, n) in [("plan", 1), ("review", 2), ("approval", 2), ("tool", 2)] {
    assert_eq!(events.iter().filter(|e| e["kind"] == kind).count(), n)
  }
  Ok(())
}
