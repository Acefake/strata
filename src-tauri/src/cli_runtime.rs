use crate::group_transport::build_augmented_path;
use crate::storage::ExternalAgentRecord;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Mutex};

const INIT_TIMEOUT: Duration = Duration::from_secs(20);
const RPC_TIMEOUT: Duration = Duration::from_secs(25);
const TURN_TIMEOUT: Duration = Duration::from_secs(180);
const MODEL_CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliModelInfo {
  pub id: String,
  pub display_name: String,
  pub is_default: bool,
  #[serde(default)]
  pub supported_efforts: Vec<String>,
}

fn cli_command_stem(raw: &str) -> String {
  let trimmed = raw.trim().trim_matches('"');
  let name = trimmed
    .rsplit(['/', '\\'])
    .next()
    .unwrap_or(trimmed)
    .to_ascii_lowercase();
  name
    .strip_suffix(".exe")
    .or_else(|| name.strip_suffix(".cmd"))
    .or_else(|| name.strip_suffix(".bat"))
    .unwrap_or(&name)
    .to_string()
}

pub fn is_codex_cli_command(command: &str) -> bool {
  cli_command_stem(command) == "codex"
}

pub fn is_claude_cli_command(command: &str) -> bool {
  cli_command_stem(command) == "claude"
}

pub fn should_use_codex_app_server(agent: &ExternalAgentRecord) -> bool {
  if !is_codex_cli_command(&agent.command) {
    return false;
  }
  match agent.args.first().map(|s| s.trim().to_ascii_lowercase()) {
    None => true,
    Some(first) => first == "exec" || first == "e" || first == "{prompt}",
  }
}

pub fn claude_preset_models() -> Vec<CliModelInfo> {
  vec![
    CliModelInfo {
      id: "claude-sonnet-4-6".to_string(),
      display_name: "Claude Sonnet 4.6".to_string(),
      is_default: true,
      supported_efforts: Vec::new(),
    },
    CliModelInfo {
      id: "claude-opus-4-6".to_string(),
      display_name: "Claude Opus 4.6".to_string(),
      is_default: false,
      supported_efforts: Vec::new(),
    },
    CliModelInfo {
      id: "claude-haiku-4-5".to_string(),
      display_name: "Claude Haiku 4.5".to_string(),
      is_default: false,
      supported_efforts: Vec::new(),
    },
  ]
}

pub fn parse_codex_model_list(result: &Value) -> Vec<CliModelInfo> {
  let Some(items) = result
    .get("data")
    .and_then(Value::as_array)
    .or_else(|| result.get("models").and_then(Value::as_array))
  else {
    return Vec::new();
  };
  items
    .iter()
    .filter_map(|item| {
      let id = item
        .get("model")
        .or_else(|| item.get("id"))
        .and_then(Value::as_str)?
        .trim()
        .to_string();
      if id.is_empty() {
        return None;
      }
      let display_name = item
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&id)
        .to_string();
      let is_default = item
        .get("isDefault")
        .and_then(Value::as_bool)
        .unwrap_or(false);
      let supported_efforts = item
        .get("supportedReasoningEfforts")
        .and_then(Value::as_array)
        .map(|arr| {
          arr
            .iter()
            .filter_map(|entry| {
              entry
                .as_str()
                .or_else(|| entry.get("reasoningEffort").and_then(Value::as_str))
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
            })
            .collect::<Vec<_>>()
        })
        .unwrap_or_default();
      Some(CliModelInfo {
        id,
        display_name,
        is_default,
        supported_efforts,
      })
    })
    .collect()
}

pub fn extract_agent_message_delta(method: &str, params: &Value) -> Option<String> {
  if method == "item/agentMessage/delta" {
    return params
      .get("delta")
      .and_then(Value::as_str)
      .map(ToString::to_string);
  }
  None
}

pub fn extract_completed_agent_message(method: &str, params: &Value) -> Option<String> {
  if method != "item/completed" {
    return None;
  }
  let item = params.get("item")?;
  if item.get("type").and_then(Value::as_str) != Some("agentMessage") {
    return None;
  }
  item
    .get("text")
    .and_then(Value::as_str)
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(ToString::to_string)
}

#[cfg(desktop)]
struct CodexAppServerSession {
  child: Child,
  stdin: Option<ChildStdin>,
  rx: mpsc::UnboundedReceiver<Value>,
  next_id: u64,
  threads: HashMap<String, String>,
  prewarmed_thread: Option<(String, String)>,
}

#[cfg(desktop)]
impl Drop for CodexAppServerSession {
  fn drop(&mut self) {
    drop(self.stdin.take());
    let _ = self.child.kill();
    let _ = self.child.wait();
  }
}

#[cfg(desktop)]
impl CodexAppServerSession {
  async fn spawn(command: &str, workdir: Option<&str>) -> Result<Self, String> {
    let mut cmd = Command::new(command);
    cmd.args(["app-server", "--stdio", "-c", "notify=[]"]);
    if let Some(dir) = workdir.filter(|d| !d.trim().is_empty()) {
      cmd.current_dir(dir);
    }
    if let Some(path_val) = build_augmented_path() {
      cmd.env("PATH", path_val);
    }
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::null());
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NO_WINDOW: u32 = 0x08000000;
      cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = match cmd.spawn() {
      Ok(c) => c,
      Err(_) => {
        let mut fallback = Command::new(command);
        fallback.args(["app-server", "--stdio"]);
        if let Some(dir) = workdir.filter(|d| !d.trim().is_empty()) {
          fallback.current_dir(dir);
        }
        if let Some(path_val) = build_augmented_path() {
          fallback.env("PATH", path_val);
        }
        fallback.stdin(Stdio::piped());
        fallback.stdout(Stdio::piped());
        fallback.stderr(Stdio::null());
        #[cfg(windows)]
        {
          use std::os::windows::process::CommandExt;
          const CREATE_NO_WINDOW: u32 = 0x08000000;
          fallback.creation_flags(CREATE_NO_WINDOW);
        }
        fallback
          .spawn()
          .map_err(|e| format!("启动 Codex 常驻服务「{command} app-server」失败: {e}"))?
      }
    };
    let stdin = child
      .stdin
      .take()
      .ok_or_else(|| "无法打开 Codex 标准输入".to_string())?;
    let stdout = child
      .stdout
      .take()
      .ok_or_else(|| "无法打开 Codex 标准输出".to_string())?;

    let (tx, rx) = mpsc::unbounded_channel::<Value>();
    std::thread::spawn(move || {
      let mut reader = BufReader::new(stdout);
      let mut line = String::new();
      loop {
        line.clear();
        match reader.read_line(&mut line) {
          Ok(0) | Err(_) => break,
          Ok(_) => {
            let trimmed = line.trim();
            if trimmed.is_empty() {
              continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
              if tx.send(val).is_err() {
                break;
              }
            }
          }
        }
      }
    });

    let mut session = Self {
      child,
      stdin: Some(stdin),
      rx,
      next_id: 1,
      threads: HashMap::new(),
      prewarmed_thread: None,
    };
    session
      .request(
        "initialize",
        json!({
          "clientInfo": { "name": "diehao", "version": env!("CARGO_PKG_VERSION") },
          "capabilities": { "experimentalApi": true }
        }),
        INIT_TIMEOUT,
      )
      .await?;
    let _ = session.send_raw(&json!({
      "jsonrpc": "2.0",
      "method": "initialized",
    }));
    Ok(session)
  }

  fn is_alive(&mut self) -> bool {
    matches!(self.child.try_wait(), Ok(None))
  }

  fn send_raw(&mut self, msg: &Value) -> Result<(), String> {
    let stdin = self
      .stdin
      .as_mut()
      .ok_or_else(|| "Codex 标准输入已关闭".to_string())?;
    let serialized = serde_json::to_string(msg).map_err(|e| e.to_string())?;
    stdin
      .write_all(serialized.as_bytes())
      .map_err(|e| format!("写入 Codex 请求失败: {e}"))?;
    stdin
      .write_all(b"\n")
      .map_err(|e| format!("写入 Codex 换行失败: {e}"))?;
    stdin
      .flush()
      .map_err(|e| format!("刷新 Codex 输入失败: {e}"))
  }

  async fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
    let id = self.next_id;
    self.next_id = self.next_id.saturating_add(1);
    self.send_raw(&json!({
      "jsonrpc": "2.0",
      "id": id,
      "method": method,
      "params": params,
    }))?;

    let deadline = tokio::time::Instant::now() + timeout;
    loop {
      let remain = deadline.saturating_duration_since(tokio::time::Instant::now());
      if remain.is_zero() {
        return Err(format!("Codex RPC 超时（{method}）"));
      }
      let msg = tokio::time::timeout(remain, self.rx.recv())
        .await
        .map_err(|_| format!("Codex RPC 超时（{method}）"))?
        .ok_or_else(|| format!("Codex 常驻进程已退出（{method}）"))?;

      if msg.get("id").and_then(Value::as_u64) == Some(id) {
        if let Some(err) = msg.get("error") {
          let emsg = err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Codex RPC 错误");
          return Err(format!("Codex 错误: {emsg}"));
        }
        return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
      }
    }
  }

  async fn list_models(&mut self) -> Result<Vec<CliModelInfo>, String> {
    let res = self.request("model/list", json!({}), RPC_TIMEOUT).await?;
    Ok(parse_codex_model_list(&res))
  }

  fn resolve_cwd(workdir: Option<&str>) -> String {
    workdir
      .filter(|d| !d.trim().is_empty())
      .map(ToString::to_string)
      .or_else(|| {
        std::env::current_dir()
          .ok()
          .and_then(|p| p.to_str().map(ToString::to_string))
      })
      .unwrap_or_else(|| ".".to_string())
  }

  async fn start_thread_raw(&mut self, cwd: &str) -> Result<String, String> {
    let res = self
      .request(
        "thread/start",
        json!({
          "cwd": cwd,
          "approvalPolicy": "never",
        }),
        RPC_TIMEOUT,
      )
      .await?;
    let tid = res
      .get("thread")
      .and_then(|t| t.get("id"))
      .or_else(|| res.get("threadId"))
      .and_then(Value::as_str)
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .ok_or_else(|| "Codex thread/start 未返回有效 threadId".to_string())?
      .to_string();
    Ok(tid)
  }

  async fn prewarm_thread(&mut self, workdir: Option<&str>) {
    if !self.threads.is_empty() || self.prewarmed_thread.is_some() {
      return;
    }
    let cwd = Self::resolve_cwd(workdir);
    if let Ok(tid) = self.start_thread_raw(&cwd).await {
      self.prewarmed_thread = Some((cwd, tid));
    }
  }

  async fn ensure_thread(&mut self, thread_key: &str, workdir: Option<&str>) -> Result<String, String> {
    if let Some(existing) = self.threads.get(thread_key) {
      return Ok(existing.clone());
    }
    let cwd = Self::resolve_cwd(workdir);
    if let Some((pre_cwd, pre_tid)) = self.prewarmed_thread.take() {
      if pre_cwd == cwd {
        self.threads.insert(thread_key.to_string(), pre_tid.clone());
        return Ok(pre_tid);
      }
      self.prewarmed_thread = Some((pre_cwd, pre_tid));
    }
    let tid = self.start_thread_raw(&cwd).await?;
    self.threads.insert(thread_key.to_string(), tid.clone());
    Ok(tid)
  }

  async fn run_turn<F>(
    &mut self,
    agent: &ExternalAgentRecord,
    prompt: &str,
    mut on_progress: F,
  ) -> Result<String, String>
  where
    F: FnMut(String),
  {
    let thread_key = format!("{}:{}", agent.id, agent.workdir.as_deref().unwrap_or(""));
    let thread_id = self.ensure_thread(&thread_key, agent.workdir.as_deref()).await?;

    let mut turn_params = serde_json::Map::new();
    turn_params.insert("threadId".to_string(), json!(thread_id));
    turn_params.insert("input".to_string(), json!([{ "type": "text", "text": prompt }]));
    let clean_model = agent.model.trim();
    if !clean_model.is_empty() {
      turn_params.insert("model".to_string(), json!(clean_model));
    }
    if let Some(effort) = agent
      .reasoning_effort
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty())
    {
      turn_params.insert("effort".to_string(), json!(effort));
    }

    let req_id = self.next_id;
    self.next_id = self.next_id.saturating_add(1);
    self.send_raw(&json!({
      "jsonrpc": "2.0",
      "id": req_id,
      "method": "turn/start",
      "params": Value::Object(turn_params),
    }))?;

    let mut delta_acc = String::new();
    let mut completed_fallback: Option<String> = None;
    let mut turn_id: Option<String> = None;
    let mut last_emit = Instant::now()
      .checked_sub(Duration::from_secs(1))
      .unwrap_or_else(Instant::now);
    let deadline = tokio::time::Instant::now() + TURN_TIMEOUT;

    loop {
      let remain = deadline.saturating_duration_since(tokio::time::Instant::now());
      if remain.is_zero() {
        return Err("Codex 本轮回复超时（180 秒）".to_string());
      }
      let msg = tokio::time::timeout(remain, self.rx.recv())
        .await
        .map_err(|_| "Codex 本轮回复超时（180 秒）".to_string())?
        .ok_or_else(|| "Codex 常驻进程已意外退出".to_string())?;

      if msg.get("id").and_then(Value::as_u64) == Some(req_id) {
        if let Some(err) = msg.get("error") {
          let emsg = err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Codex turn/start 失败");
          if emsg.to_ascii_lowercase().contains("thread") {
            self.threads.remove(&thread_key);
          }
          return Err(format!("Codex 错误: {emsg}"));
        }
        turn_id = msg
          .get("result")
          .and_then(|r| r.get("turn").and_then(|t| t.get("id")).or_else(|| r.get("turnId")))
          .and_then(Value::as_str)
          .map(ToString::to_string);
        continue;
      }

      let Some(method) = msg.get("method").and_then(Value::as_str) else {
        continue;
      };
      let params = msg.get("params").unwrap_or(&Value::Null);
      if let Some(ev_tid) = params.get("threadId").and_then(Value::as_str) {
        if ev_tid != thread_id {
          continue;
        }
      }

      if let Some(delta) = extract_agent_message_delta(method, params) {
        delta_acc.push_str(&delta);
        if last_emit.elapsed() >= Duration::from_millis(40) && !delta_acc.trim().is_empty() {
          last_emit = Instant::now();
          on_progress(delta_acc.trim().to_string());
        }
      } else if let Some(full_msg) = extract_completed_agent_message(method, params) {
        completed_fallback = Some(full_msg);
        let latest = if !delta_acc.trim().is_empty() {
          delta_acc.trim().to_string()
        } else {
          completed_fallback.clone().unwrap_or_default()
        };
        if !latest.is_empty() {
          last_emit = Instant::now();
          on_progress(latest);
        }
      } else if method == "turn/failed" || method == "error" {
        let emsg = params
          .get("error")
          .and_then(|e| e.get("message").or_else(|| Some(e)))
          .and_then(Value::as_str)
          .or_else(|| params.get("message").and_then(Value::as_str))
          .unwrap_or("Codex 执行失败");
        return Err(format!("Codex 错误: {emsg}"));
      } else if method == "turn/completed" {
        let ev_turn_id = params
          .get("turn")
          .and_then(|t| t.get("id"))
          .or_else(|| params.get("turnId"))
          .and_then(Value::as_str);
        if turn_id.is_none() || ev_turn_id.is_none() || turn_id.as_deref() == ev_turn_id {
          let final_text = if !delta_acc.trim().is_empty() {
            delta_acc.trim().to_string()
          } else {
            completed_fallback.unwrap_or_default()
          };
          if final_text.is_empty() {
            return Err("Codex 本轮未返回文本内容".to_string());
          }
          on_progress(final_text.clone());
          return Ok(final_text);
        }
      }
    }
  }
}

#[cfg(desktop)]
pub struct CodexAppServerPool {
  sessions: Mutex<HashMap<String, Arc<Mutex<CodexAppServerSession>>>>,
  model_cache: Mutex<HashMap<String, (Instant, Vec<CliModelInfo>)>>,
  active_threads: std::sync::Mutex<std::collections::HashSet<(String, String)>>,
}

#[cfg(desktop)]
impl CodexAppServerPool {
  fn new() -> Self {
    Self {
      sessions: Mutex::new(HashMap::new()),
      model_cache: Mutex::new(HashMap::new()),
      active_threads: std::sync::Mutex::new(std::collections::HashSet::new()),
    }
  }

  fn session_key(command: &str, workdir: Option<&str>) -> String {
    format!("{}::{}", command.trim(), workdir.unwrap_or("").trim())
  }

  fn thread_key(agent: &ExternalAgentRecord) -> String {
    format!("{}:{}", agent.id, agent.workdir.as_deref().unwrap_or(""))
  }

  pub fn has_active_thread(&self, agent: &ExternalAgentRecord) -> bool {
    let key = (
      Self::session_key(&agent.command, agent.workdir.as_deref()),
      Self::thread_key(agent),
    );
    self
      .active_threads
      .lock()
      .unwrap_or_else(|e| e.into_inner())
      .contains(&key)
  }

  fn clear_active_threads_for_session(&self, session_key: &str) {
    self
      .active_threads
      .lock()
      .unwrap_or_else(|e| e.into_inner())
      .retain(|(sk, _)| sk != session_key);
  }

  async fn get_or_spawn(
    &self,
    command: &str,
    workdir: Option<&str>,
  ) -> Result<Arc<Mutex<CodexAppServerSession>>, String> {
    let key = Self::session_key(command, workdir);
    let existing = self.sessions.lock().await.get(&key).cloned();
    if let Some(arc) = existing {
      let mut guard = arc.lock().await;
      if guard.is_alive() {
        drop(guard);
        return Ok(arc);
      }
      drop(guard);
      let removed = {
        let mut map = self.sessions.lock().await;
        if map.get(&key).is_some_and(|cur| Arc::ptr_eq(cur, &arc)) {
          map.remove(&key)
        } else {
          None
        }
      };
      if removed.is_some() {
        self.clear_active_threads_for_session(&key);
      }
      drop(removed);
    }
    let session = CodexAppServerSession::spawn(command, workdir).await?;
    let arc = Arc::new(Mutex::new(session));
    let (chosen, extra) = {
      let mut map = self.sessions.lock().await;
      if let Some(cur) = map.get(&key) {
        (Arc::clone(cur), Some(arc))
      } else {
        map.insert(key, Arc::clone(&arc));
        (arc, None)
      }
    };
    drop(extra);
    Ok(chosen)
  }

  async fn evict(
    &self,
    command: &str,
    workdir: Option<&str>,
    target: &Arc<Mutex<CodexAppServerSession>>,
  ) {
    let key = Self::session_key(command, workdir);
    let removed = {
      let mut map = self.sessions.lock().await;
      if map.get(&key).is_some_and(|cur| Arc::ptr_eq(cur, target)) {
        map.remove(&key)
      } else {
        None
      }
    };
    if removed.is_some() {
      self.clear_active_threads_for_session(&key);
    }
    drop(removed);
  }

  pub async fn list_codex_models(
    &self,
    command: &str,
    workdir: Option<&str>,
    force_refresh: bool,
  ) -> Result<Vec<CliModelInfo>, String> {
    let key = Self::session_key(command, workdir);
    if !force_refresh {
      let cache = self.model_cache.lock().await;
      if let Some((at, list)) = cache.get(&key) {
        if at.elapsed() < MODEL_CACHE_TTL {
          return Ok(list.clone());
        }
      }
    }
    let arc = self.get_or_spawn(command, workdir).await?;
    let mut guard = arc.lock().await;
    let res = guard.list_models().await;
    let alive = guard.is_alive();
    drop(guard);
    if res.is_err() || !alive {
      self.evict(command, workdir, &arc).await;
    }
    let models = res?;
    self
      .model_cache
      .lock()
      .await
      .insert(key, (Instant::now(), models.clone()));
    let arc_warm = Arc::clone(&arc);
    let workdir_warm = workdir.map(ToString::to_string);
    tokio::spawn(async move {
      let mut guard = arc_warm.lock().await;
      if guard.is_alive() {
        guard.prewarm_thread(workdir_warm.as_deref()).await;
      }
    });
    Ok(models)
  }

  pub async fn execute_turn<F>(
    &self,
    agent: &ExternalAgentRecord,
    prompt: &str,
    on_progress: F,
  ) -> Result<String, String>
  where
    F: FnMut(String),
  {
    let arc = self
      .get_or_spawn(&agent.command, agent.workdir.as_deref())
      .await?;
    let mut guard = arc.lock().await;
    let res = guard.run_turn(agent, prompt, on_progress).await;
    let alive = guard.is_alive();
    drop(guard);
    if res.is_err() || !alive {
      self.evict(&agent.command, agent.workdir.as_deref(), &arc).await;
    } else {
      let key = (
        Self::session_key(&agent.command, agent.workdir.as_deref()),
        Self::thread_key(agent),
      );
      self
        .active_threads
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(key);
    }
    res
  }
}

#[cfg(desktop)]
pub fn codex_pool() -> &'static CodexAppServerPool {
  static POOL: OnceLock<CodexAppServerPool> = OnceLock::new();
  POOL.get_or_init(CodexAppServerPool::new)
}

pub async fn list_local_cli_models(
  command: &str,
  workdir: Option<&str>,
  force_refresh: bool,
) -> Result<Vec<CliModelInfo>, String> {
  if is_claude_cli_command(command) {
    return Ok(claude_preset_models());
  }
  if is_codex_cli_command(command) {
    #[cfg(desktop)]
    {
      return codex_pool()
        .list_codex_models(command, workdir, force_refresh)
        .await;
    }
    #[cfg(not(desktop))]
    {
      let _ = (workdir, force_refresh);
      return Ok(Vec::new());
    }
  }
  Ok(Vec::new())
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::storage::ExternalAgentKind;

  #[test]
  fn detects_codex_and_claude_commands() {
    assert!(is_codex_cli_command("codex"));
    assert!(is_codex_cli_command(r"C:\Users\admin\.t3\bin\codex.exe"));
    assert!(is_codex_cli_command("CODEX.CMD"));
    assert!(!is_codex_cli_command("claude"));
    assert!(is_claude_cli_command("claude"));
    assert!(is_claude_cli_command("/usr/local/bin/claude"));
  }

  #[test]
  fn routes_standard_codex_exec_to_app_server() {
    let base = ExternalAgentRecord {
      id: "cli-1".into(),
      kind: ExternalAgentKind::LocalCli,
      name: "Codex".into(),
      base_url: String::new(),
      api_key: String::new(),
      model: String::new(),
      reasoning_effort: None,
      command: "codex".into(),
      args: vec!["exec".into(), "{prompt}".into()],
      workdir: None,
      created_at_ms: 0,
      provider_preset: String::new(),
      supports_vision: false,
      enable_computer_use: false,
      host_device_id: None,
      host_device_name: None,
    };
    assert!(should_use_codex_app_server(&base));

    let mut custom = base.clone();
    custom.args = vec!["mcp".into(), "list".into()];
    assert!(!should_use_codex_app_server(&custom));
  }

  #[test]
  fn parses_codex_model_list_and_efforts() {
    let payload = json!({
      "data": [
        {
          "id": "gpt-6.3-astra",
          "model": "gpt-6.3-astra",
          "displayName": "GPT-6.3-Astra",
          "isDefault": true,
          "supportedReasoningEfforts": [
            { "reasoningEffort": "low" },
            { "reasoningEffort": "medium" },
            { "reasoningEffort": "high" }
          ]
        },
        {
          "id": "gpt-6-luna",
          "displayName": "GPT-6-Luna",
          "supportedReasoningEfforts": ["low", "high"]
        }
      ]
    });
    let models = parse_codex_model_list(&payload);
    assert_eq!(models.len(), 2);
    assert_eq!(models[0].id, "gpt-6.3-astra");
    assert!(models[0].is_default);
    assert_eq!(models[0].supported_efforts, vec!["low", "medium", "high"]);
    assert_eq!(models[1].id, "gpt-6-luna");
    assert_eq!(models[1].supported_efforts, vec!["low", "high"]);
  }

  #[test]
  fn extracts_deltas_and_completed_messages() {
    assert_eq!(
      extract_agent_message_delta("item/agentMessage/delta", &json!({"delta": "hello"})),
      Some("hello".to_string())
    );
    assert_eq!(
      extract_completed_agent_message(
        "item/completed",
        &json!({"item": {"type": "agentMessage", "text": " done "}})
      ),
      Some("done".to_string())
    );
    assert_eq!(
      extract_completed_agent_message(
        "item/completed",
        &json!({"item": {"type": "userMessage", "text": "hi"}})
      ),
      None
    );
  }
}
