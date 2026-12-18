use crate::session_manager::muse_mcp;
use crate::browser_bridge::{constant_time_eq, generate_bridge_token};
use crate::desktop_tools::{classify_tool_risk, desktop_tool_schemas, execute_desktop_tool, DesktopToolRisk};
use crate::session_manager::SessionManager;
use crate::storage::{
  default_local_mcp_port, ComputerUseApprovalMode, LocalMcpServerConfig, LocalMcpStatus,
  McpDiscoveredToolInfo, McpServerConfig, McpTransportKind,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

const MCP_DISCOVER_TIMEOUT: Duration = Duration::from_secs(25);
#[cfg(desktop)]
const MCP_HTTP_DISCOVER_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(desktop)]
const MCP_CALL_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub struct DiscoveredMcpBinding {
  pub server: McpServerConfig,
  pub remote_name: String,
}

pub fn sanitize_mcp_input_schema(raw: Value) -> Value {
  let mut obj = match raw {
    Value::Object(map) => map,
    _ => serde_json::Map::new(),
  };
  obj.remove("$schema");
  if !obj.get("type").and_then(|v| v.as_str()).is_some_and(|s| !s.trim().is_empty()) {
    obj.insert("type".to_string(), json!("object"));
  }
  if !obj.get("properties").is_some_and(|v| v.is_object()) {
    obj.insert("properties".to_string(), json!({}));
  }
  Value::Object(obj)
}

fn sanitize_ident_segment(raw: &str) -> String {
  let mut out = String::with_capacity(raw.len());
  for ch in raw.chars() {
    if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
      out.push(ch);
    } else {
      out.push('_');
    }
  }
  let trimmed = out.trim_matches('_');
  if trimmed.is_empty() {
    "item".to_string()
  } else {
    trimmed.to_string()
  }
}

pub fn build_namespaced_tool_name(
  server_id: &str,
  tool_name: &str,
  used: &mut HashMap<String, DiscoveredMcpBinding>,
) -> String {
  let sid: String = sanitize_ident_segment(server_id).chars().take(18).collect();
  let tname: String = sanitize_ident_segment(tool_name).chars().take(34).collect();
  let base = format!("mcp__{sid}__{tname}");
  if !used.contains_key(&base) {
    return base;
  }
  for idx in 2..=99 {
    let cand = format!("{base}_{idx}");
    if cand.len() <= 64 && !used.contains_key(&cand) {
      return cand;
    }
  }
  format!("mcp_{}", used.len() + 1)
}

fn parse_sse_or_json_rpc(raw_body: &str, expected_id: u64) -> Result<Value, String> {
  let trimmed = raw_body.trim();
  if trimmed.is_empty() {
    return Err("MCP HTTP 响应为空".to_string());
  }
  if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
    return Ok(val);
  }
  let mut candidate: Option<Value> = None;
  for line in trimmed.lines() {
    let l = line.trim();
    if let Some(data) = l.strip_prefix("data:") {
      let json_str = data.trim();
      if json_str.is_empty() || json_str == "[DONE]" {
        continue;
      }
      if let Ok(val) = serde_json::from_str::<Value>(json_str) {
        if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
          return Ok(val);
        }
        candidate = Some(val);
      }
    }
  }
  candidate.ok_or_else(|| "无法解析 MCP HTTP 响应 JSON".to_string())
}

fn extract_jsonrpc_result(resp: Value) -> Result<Value, String> {
  if let Some(err) = resp.get("error") {
    let msg = err
      .get("message")
      .and_then(|v| v.as_str())
      .unwrap_or("MCP server error");
    let code = err.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    return Err(format!("MCP 错误 ({code}): {msg}"));
  }
  Ok(resp.get("result").cloned().unwrap_or(Value::Null))
}

fn format_mcp_call_result_text(result: &Value) -> String {
  if let Some(arr) = result.get("content").and_then(|v| v.as_array()) {
    let parts: Vec<String> = arr
      .iter()
      .filter_map(|item| {
        let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("text");
        if kind == "text" {
          item.get("text").and_then(|v| v.as_str()).map(ToString::to_string)
        } else {
          Some(item.to_string())
        }
      })
      .collect();
    if !parts.is_empty() {
      let joined = parts.join("\n");
      if result.get("isError").and_then(|v| v.as_bool()) == Some(true) {
        return format!("ERROR: {joined}");
      }
      return joined;
    }
  }
  serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string())
}

struct StdioMcpSession {
  child: std::process::Child,
  stdin: Option<std::process::ChildStdin>,
  line_rx: std::sync::mpsc::Receiver<Result<String, String>>,
  next_id: u64,
  cancelled: Arc<AtomicBool>,
}

impl StdioMcpSession {
  fn write_msg(stdin: &mut std::process::ChildStdin, val: &Value) -> Result<(), String> {
    let s = serde_json::to_string(val).map_err(|e| e.to_string())?;
    stdin.write_all(s.as_bytes()).map_err(|e| e.to_string())?;
    stdin.write_all(b"\n").map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())
  }

  fn wait_for_id(
    line_rx: &std::sync::mpsc::Receiver<Result<String, String>>,
    cancelled: &AtomicBool,
    target_id: u64,
    method: &str,
    timeout: Duration,
  ) -> Result<Value, String> {
    let deadline = std::time::Instant::now() + timeout;
    loop {
      if cancelled.load(Ordering::Relaxed) {
        return Err("MCP 操作已取消".to_string());
      }
      let now = std::time::Instant::now();
      if now >= deadline {
        return Err(format!("等待 MCP 响应超时（method={method}）"));
      }
      let slice = deadline
        .saturating_duration_since(now)
        .min(Duration::from_millis(200));
      match line_rx.recv_timeout(slice) {
        Ok(Ok(line)) => {
          let t = line.trim();
          if t.is_empty() {
            continue;
          }
          if let Ok(val) = serde_json::from_str::<Value>(t) {
            if val.get("id").and_then(|v| v.as_u64()) == Some(target_id) {
              return Ok(val);
            }
          }
        }
        Ok(Err(e)) => return Err(format!("读取 MCP 输出失败: {e}")),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
          return Err(format!("MCP 进程已退出（method={method}）"));
        }
      }
    }
  }

  fn open(
    cfg: &McpServerConfig,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
  ) -> Result<Self, String> {
    let cmd = cfg.command.trim();
    if cmd.is_empty() {
      return Err("Stdio MCP 命令不能为空".to_string());
    }
    let mut command = Command::new(cmd);
    command
      .args(&cfg.args)
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::null());
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      command.creation_flags(0x08000000);
    }
    let mut child = command
      .spawn()
      .map_err(|e| format!("启动 MCP 进程「{cmd}」失败: {e}"))?;

    let mut stdin = child
      .stdin
      .take()
      .ok_or_else(|| "无法打开 MCP 标准输入".to_string())?;
    let stdout = child
      .stdout
      .take()
      .ok_or_else(|| "无法打开 MCP 标准输出".to_string())?;

    let (line_tx, line_rx) = std::sync::mpsc::channel::<Result<String, String>>();
    std::thread::spawn(move || {
      let mut reader = BufReader::new(stdout);
      let mut line = String::new();
      loop {
        line.clear();
        match reader.read_line(&mut line) {
          Ok(0) => break,
          Ok(_) => {
            if line_tx.send(Ok(line.clone())).is_err() {
              break;
            }
          }
          Err(e) => {
            let _ = line_tx.send(Err(e.to_string()));
            break;
          }
        }
      }
    });

    let init_req = json!({
      "jsonrpc": "2.0",
      "id": 1,
      "method": "initialize",
      "params": {
        "protocolVersion": "2024-11-05",
        "capabilities": {},
        "clientInfo": { "name": "diehao", "version": env!("CARGO_PKG_VERSION") }
      }
    });
    let notify_init = json!({
      "jsonrpc": "2.0",
      "method": "notifications/initialized"
    });

    let init_res = (|| {
      Self::write_msg(&mut stdin, &init_req)
        .map_err(|e| format!("写入 MCP initialize 失败: {e}"))?;
      let init_resp = Self::wait_for_id(&line_rx, &cancelled, 1, "initialize", timeout)?;
      let _ = extract_jsonrpc_result(init_resp)?;
      Self::write_msg(&mut stdin, &notify_init)
        .map_err(|e| format!("发送 MCP initialized 失败: {e}"))?;
      Ok::<(), String>(())
    })();

    if let Err(err) = init_res {
      drop(stdin);
      let _ = child.kill();
      let _ = child.wait();
      return Err(err);
    }

    Ok(Self {
      child,
      stdin: Some(stdin),
      line_rx,
      next_id: 2,
      cancelled,
    })
  }

  fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
    let req_id = self.next_id;
    self.next_id = self.next_id.saturating_add(1);
    let req = json!({
      "jsonrpc": "2.0",
      "id": req_id,
      "method": method,
      "params": params,
    });
    let stdin = self
      .stdin
      .as_mut()
      .ok_or_else(|| "MCP 标准输入已关闭".to_string())?;
    Self::write_msg(stdin, &req).map_err(|e| format!("发送 MCP {method} 失败: {e}"))?;
    let resp = Self::wait_for_id(&self.line_rx, &self.cancelled, req_id, method, timeout)?;
    extract_jsonrpc_result(resp)
  }
}

impl Drop for StdioMcpSession {
  fn drop(&mut self) {
    self.cancelled.store(true, Ordering::Relaxed);
    drop(self.stdin.take());
    let _ = self.child.kill();
    let _ = self.child.wait();
  }
}

fn stdio_jsonrpc_exchange(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  let cancelled = Arc::new(AtomicBool::new(false));
  let mut session = StdioMcpSession::open(cfg, timeout, cancelled)?;
  session.request(method, params, timeout)
}

async fn http_initialize_session(
  client: &reqwest::Client,
  cfg: &McpServerConfig,
  url: &str,
) -> Result<Option<String>, String> {
  let build_req = |rpc_body: Value, session_id: Option<&str>| {
    let mut req = client
      .post(url)
      .header(reqwest::header::CONTENT_TYPE, "application/json")
      .header(reqwest::header::ACCEPT, "application/json, text/event-stream");
    if !cfg.bearer_token.trim().is_empty() {
      req = req.bearer_auth(cfg.bearer_token.trim());
    }
    if let Some(sid) = session_id {
      if !sid.is_empty() {
        req = req.header("Mcp-Session-Id", sid);
      }
    }
    req.json(&rpc_body)
  };

  let init_resp = build_req(
    json!({
      "jsonrpc": "2.0",
      "id": 1,
      "method": "initialize",
      "params": {
        "protocolVersion": "2024-11-05",
        "capabilities": {},
        "clientInfo": { "name": "diehao", "version": env!("CARGO_PKG_VERSION") }
      }
    }),
    None,
  )
  .send()
  .await
  .map_err(|e| format!("初始化 MCP HTTP 会话失败: {e}"))?;
  let init_status = init_resp.status();
  let session_id = init_resp
    .headers()
    .get("mcp-session-id")
    .and_then(|v| v.to_str().ok())
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());
  if !init_status.is_success() {
    let err_body = init_resp.text().await.unwrap_or_default();
    return Err(format!("MCP HTTP initialize {init_status}: {err_body}"));
  }
  let _ = build_req(
    json!({
      "jsonrpc": "2.0",
      "method": "notifications/initialized",
      "params": {}
    }),
    session_id.as_deref(),
  )
  .send()
  .await;
  Ok(session_id)
}

async fn http_send_rpc(
  client: &reqwest::Client,
  cfg: &McpServerConfig,
  url: &str,
  session_id: Option<&str>,
  method: &str,
  params: Value,
) -> Result<Value, (u16, String)> {
  let mut req = client
    .post(url)
    .header(reqwest::header::CONTENT_TYPE, "application/json")
    .header(reqwest::header::ACCEPT, "application/json, text/event-stream");
  if !cfg.bearer_token.trim().is_empty() {
    req = req.bearer_auth(cfg.bearer_token.trim());
  }
  if let Some(sid) = session_id {
    if !sid.is_empty() {
      req = req.header("Mcp-Session-Id", sid);
    }
  }
  let resp = req
    .json(&json!({
      "jsonrpc": "2.0",
      "id": 2,
      "method": method,
      "params": params
    }))
    .send()
    .await
    .map_err(|e| (0u16, format!("请求 MCP HTTP 服务失败: {e}")))?;

  let status = resp.status();
  let text = resp
    .text()
    .await
    .map_err(|e| (0u16, format!("读取 MCP HTTP 响应失败: {e}")))?;
  if !status.is_success() {
    return Err((status.as_u16(), format!("MCP HTTP {status}: {text}")));
  }
  let parsed = parse_sse_or_json_rpc(&text, 2).map_err(|e| (0u16, e))?;
  extract_jsonrpc_result(parsed).map_err(|e| (0u16, e))
}

async fn http_jsonrpc_exchange(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  let url = cfg.url.trim();
  if url.is_empty() {
    return Err("HTTP MCP URL 不能为空".to_string());
  }
  let client = crate::platform::new_reqwest_client_builder()
    .connect_timeout(Duration::from_secs(8))
    .timeout(timeout)
    .build()
    .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;

  let session_id = http_initialize_session(&client, cfg, url).await?;
  http_send_rpc(&client, cfg, url, session_id.as_deref(), method, params)
    .await
    .map_err(|(_, msg)| msg)
}

async fn mcp_jsonrpc_call(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  match cfg.transport {
    McpTransportKind::Stdio => {
      let cfg_owned = cfg.clone();
      let m_owned = method.to_string();
      tokio::task::spawn_blocking(move || {
        stdio_jsonrpc_exchange(&cfg_owned, &m_owned, params, timeout)
      })
      .await
      .map_err(|e| format!("Stdio MCP 执行异常: {e}"))?
    }
    McpTransportKind::Http => http_jsonrpc_exchange(cfg, method, params, timeout).await,
  }
}

fn extract_raw_tools(result: &Value) -> Vec<(String, String, Value)> {
  result
    .get("tools")
    .and_then(|v| v.as_array())
    .cloned()
    .unwrap_or_default()
    .into_iter()
    .filter_map(|t| {
      let name = t.get("name").and_then(|v| v.as_str())?.trim().to_string();
      if name.is_empty() {
        return None;
      }
      let desc = t
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
      let schema = sanitize_mcp_input_schema(
        t.get("inputSchema")
          .cloned()
          .unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
      );
      Some((name, desc, schema))
    })
    .collect()
}

pub async fn list_server_tools(cfg: &McpServerConfig) -> Result<Vec<McpDiscoveredToolInfo>, String> {
  let result = mcp_jsonrpc_call(cfg, "tools/list", json!({}), MCP_DISCOVER_TIMEOUT).await?;
  Ok(
    extract_raw_tools(&result)
      .into_iter()
      .map(|(name, description, _)| McpDiscoveredToolInfo { name, description })
      .collect(),
  )
}

#[cfg(desktop)]
pub struct McpClientPool {
  stdio_sessions: tokio::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<StdioMcpSession>>>>,
  stdio_cancel_flags: StdMutex<Vec<Arc<AtomicBool>>>,
  http_sessions: tokio::sync::Mutex<HashMap<String, String>>,
}

#[cfg(desktop)]
impl Drop for McpClientPool {
  fn drop(&mut self) {
    if let Ok(flags) = self.stdio_cancel_flags.lock() {
      for flag in flags.iter() {
        flag.store(true, Ordering::Relaxed);
      }
    }
  }
}

#[cfg(desktop)]
impl McpClientPool {
  pub fn new() -> Self {
    Self {
      stdio_sessions: tokio::sync::Mutex::new(HashMap::new()),
      stdio_cancel_flags: StdMutex::new(Vec::new()),
      http_sessions: tokio::sync::Mutex::new(HashMap::new()),
    }
  }

  fn track_cancel_flag(&self, flag: Arc<AtomicBool>) {
    if let Ok(mut flags) = self.stdio_cancel_flags.lock() {
      flags.push(flag);
    }
  }

  async fn open_and_store_stdio_session(
    &self,
    cfg: &McpServerConfig,
  ) -> Result<Arc<tokio::sync::Mutex<StdioMcpSession>>, String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    self.track_cancel_flag(Arc::clone(&cancel_flag));
    let cfg_owned = cfg.clone();
    let session = tokio::task::spawn_blocking(move || {
      StdioMcpSession::open(&cfg_owned, MCP_DISCOVER_TIMEOUT, cancel_flag)
    })
    .await
    .map_err(|e| format!("启动 MCP「{}」异常: {e}", cfg.name))??;
    let arc = Arc::new(tokio::sync::Mutex::new(session));
    self
      .stdio_sessions
      .lock()
      .await
      .insert(cfg.id.clone(), Arc::clone(&arc));
    Ok(arc)
  }

  async fn discover_single_server(
    &self,
    srv: &McpServerConfig,
  ) -> Result<Vec<(String, String, Value)>, String> {
    match srv.transport {
      McpTransportKind::Stdio => {
        let session_arc = self.open_and_store_stdio_session(srv).await?;
        let mut guard = session_arc.lock_owned().await;
        let res = tokio::task::spawn_blocking(move || {
          guard.request("tools/list", json!({}), MCP_DISCOVER_TIMEOUT)
        })
        .await
        .map_err(|e| format!("读取 MCP「{}」工具列表异常: {e}", srv.name))?;
        match res {
          Ok(val) => Ok(extract_raw_tools(&val)),
          Err(err) => {
            self.stdio_sessions.lock().await.remove(&srv.id);
            Err(err)
          }
        }
      }
      McpTransportKind::Http => {
        let url = srv.url.trim();
        if url.is_empty() {
          return Err("HTTP MCP URL 不能为空".to_string());
        }
        let client = crate::platform::new_reqwest_client_builder()
          .connect_timeout(Duration::from_secs(8))
          .timeout(MCP_HTTP_DISCOVER_TIMEOUT)
          .build()
          .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;
        let session_id = http_initialize_session(&client, srv, url).await?;
        if let Some(ref sid) = session_id {
          self.http_sessions.lock().await.insert(srv.id.clone(), sid.clone());
        }
        let val = http_send_rpc(
          &client,
          srv,
          url,
          session_id.as_deref(),
          "tools/list",
          json!({}),
        )
        .await
        .map_err(|(_, msg)| msg)?;
        Ok(extract_raw_tools(&val))
      }
    }
  }

  pub async fn discover_enabled_tools(
    &self,
    servers: &[McpServerConfig],
  ) -> (Vec<Value>, HashMap<String, DiscoveredMcpBinding>, Vec<String>) {
    let enabled: Vec<McpServerConfig> = servers.iter().filter(|s| s.enabled).cloned().collect();
    if enabled.is_empty() {
      return (Vec::new(), HashMap::new(), Vec::new());
    }
    let futs = enabled.into_iter().map(|srv| async move {
      let res = self.discover_single_server(&srv).await;
      crate::runtime_status::record("external", if res.is_ok() { "connected" } else { "connectFailed" });
      (srv, res)
    });
    let results = futures_util::future::join_all(futs).await;
    let mut schemas = Vec::new();
    let mut map: HashMap<String, DiscoveredMcpBinding> = HashMap::new();
    let mut warnings = Vec::new();
    for (srv, res) in results {
      let tools = match res {
        Ok(t) => t,
        Err(err) => {
          warnings.push(format!("{}：{}", srv.name, err));
          continue;
        }
      };
      for (remote_name, description, input_schema) in tools {
        let exposed_name = build_namespaced_tool_name(&srv.id, &remote_name, &mut map);
        let safe_desc = if description.trim().is_empty() {
          format!("[MCP:{}] {}", srv.name, remote_name)
        } else {
          format!("[MCP:{}] {}", srv.name, description.trim())
        };
        let binding = DiscoveredMcpBinding {
          server: srv.clone(),
          remote_name,
        };
        schemas.push(json!({
          "type": "function",
          "function": {
            "name": exposed_name,
            "description": safe_desc,
            "parameters": input_schema,
          }
        }));
        map.insert(exposed_name, binding);
      }
    }
    (schemas, map, warnings)
  }

  pub async fn call_tool(
    &self,
    binding: &DiscoveredMcpBinding,
    arguments: Value,
  ) -> Result<String, String> {
    let params = json!({
      "name": binding.remote_name,
      "arguments": arguments,
    });
    let result = match binding.server.transport {
      McpTransportKind::Stdio => {
        let existing = self
          .stdio_sessions
          .lock()
          .await
          .get(&binding.server.id)
          .cloned();
        let session_arc = match existing {
          Some(s) => s,
          None => self.open_and_store_stdio_session(&binding.server).await?,
        };
        let mut guard = session_arc.lock_owned().await;
        let res = tokio::task::spawn_blocking(move || {
          guard.request("tools/call", params, MCP_CALL_TIMEOUT)
        })
        .await
        .map_err(|e| format!("Stdio MCP 执行异常: {e}"))?;
        if res.is_err() {
          self.stdio_sessions.lock().await.remove(&binding.server.id);
        }
        res?
      }
      McpTransportKind::Http => {
        let url = binding.server.url.trim();
        if url.is_empty() {
          return Err("HTTP MCP URL 不能为空".to_string());
        }
        let client = crate::platform::new_reqwest_client_builder()
          .connect_timeout(Duration::from_secs(8))
          .timeout(MCP_CALL_TIMEOUT)
          .build()
          .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;
        let mut sid = self.http_sessions.lock().await.get(&binding.server.id).cloned();
        if sid.is_none() {
          sid = http_initialize_session(&client, &binding.server, url).await?;
          if let Some(ref s) = sid {
            self
              .http_sessions
              .lock()
              .await
              .insert(binding.server.id.clone(), s.clone());
          }
        }
        match http_send_rpc(
          &client,
          &binding.server,
          url,
          sid.as_deref(),
          "tools/call",
          params.clone(),
        )
        .await
        {
          Ok(val) => val,
          Err((code, msg)) if code == 400 || code == 404 => {
            let new_sid = http_initialize_session(&client, &binding.server, url).await?;
            if let Some(ref s) = new_sid {
              self
                .http_sessions
                .lock()
                .await
                .insert(binding.server.id.clone(), s.clone());
            } else {
              self.http_sessions.lock().await.remove(&binding.server.id);
            }
            http_send_rpc(
              &client,
              &binding.server,
              url,
              new_sid.as_deref(),
              "tools/call",
              params,
            )
            .await
            .map_err(|(_, e)| if e.is_empty() { msg } else { e })?
          }
          Err((_, msg)) => return Err(msg),
        }
      }
    };
    Ok(format_mcp_call_result_text(&result))
  }
}

pub fn build_openai_tool_schemas_with_mcp(
  base_schemas: &[Value],
  mcp_schemas: &[Value],
) -> Vec<Value> {
  let mut combined = Vec::with_capacity(base_schemas.len() + mcp_schemas.len());
  combined.extend_from_slice(base_schemas);
  combined.extend_from_slice(mcp_schemas);
  combined
}

pub fn desktop_tools_to_mcp_list() -> Vec<Value> {
  desktop_tool_schemas()
    .into_iter()
    .filter_map(|item| {
      let fn_obj = item.get("function")?;
      let name = fn_obj.get("name")?.as_str()?;
      let description = fn_obj.get("description").and_then(|v| v.as_str()).unwrap_or("");
      let input_schema = fn_obj
        .get("parameters")
        .cloned()
        .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
      Some(json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema,
      }))
    })
    .collect()
}

#[derive(Default)]
struct MuseState {
  cached: Option<Arc<muse_mcp::Service>>,
  enabled: bool,
  error: Option<String>,
}

impl MuseState {
  fn activate(&mut self, service: Arc<muse_mcp::Service>) -> Option<Arc<muse_mcp::Service>> {
    // Jobs and approval guards belong to the original service for the entire process.
    let cached = self.cached.get_or_insert_with(|| service.clone());
    if !cached.same_config(&service) {
      self.error = Some("Muse 配置已更改，请重启应用后使用".into());
      return None;
    }
    Some(cached.clone())
  }
}

pub struct LocalMcpServerRuntime {
  config: StdMutex<LocalMcpServerConfig>,
  running: AtomicBool,
  last_error: StdMutex<Option<String>>,
  server_stop: StdMutex<Option<watch::Sender<()>>>,
  server_handle: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
  lifecycle_lock: tokio::sync::Mutex<()>,
  muse: StdMutex<MuseState>,
  gemini: StdMutex<MuseState>,
}

impl LocalMcpServerRuntime {
  pub fn new(mut initial_cfg: LocalMcpServerConfig) -> Arc<Self> {
    if initial_cfg.port < 1024 {
      initial_cfg.port = default_local_mcp_port();
    }
    if initial_cfg.token.trim().is_empty() {
      initial_cfg.token = generate_bridge_token();
    }
    Arc::new(Self {
      config: StdMutex::new(initial_cfg),
      running: AtomicBool::new(false),
      last_error: StdMutex::new(None),
      server_stop: StdMutex::new(None),
      server_handle: tokio::sync::Mutex::new(None),
      lifecycle_lock: tokio::sync::Mutex::new(()),
      muse: StdMutex::default(),
      gemini: StdMutex::default(),
    })
  }

  pub(crate) fn gemini_service(&self) -> Option<Arc<muse_mcp::Service>> {
    let state = self.gemini.lock().ok()?;
    if state.enabled && state.error.is_none() { state.cached.clone() } else { None }
  }

  pub(crate) fn muse_requires_manual_approval(&self, id: &str) -> bool {
    self.muse.lock().map_or(true, |m| m.cached.as_ref().is_some_and(|service| service.requires_manual_approval(id)))
  }

  pub fn status(&self) -> LocalMcpStatus {
    let cfg = self.config.lock().map(|g| g.clone()).unwrap_or_default();
    let port = if cfg.port >= 1024 { cfg.port } else { default_local_mcp_port() };
    let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
    let muse = self.muse.lock().unwrap_or_else(|e| e.into_inner());
    let muse_running = muse.enabled && muse.error.is_none() && self.running.load(Ordering::SeqCst);
    let gemini = self.gemini.lock().unwrap_or_else(|e| e.into_inner());
    let gemini_running = gemini.enabled && gemini.error.is_none() && self.running.load(Ordering::SeqCst);
    LocalMcpStatus {
      supported: true,
      gemini_enabled: gemini.enabled,
      gemini_running,
      gemini_error: gemini.error.clone(),
      gemini_token: gemini.cached.as_ref().filter(|_| gemini_running).map(|svc| svc.token().to_owned()),
      muse_enabled: muse.enabled,
      muse_running,
      muse_error: muse.error.clone(),
      muse_token: muse.cached.as_ref().filter(|_| muse_running).map(|svc| svc.token().to_owned()),
      enabled: cfg.enabled,
      running: cfg.enabled && self.running.load(Ordering::SeqCst),
      port,
      token: cfg.token,
      endpoint: format!("http://127.0.0.1:{port}/mcp"),
      last_error,
    }
  }

  pub fn stop(&self) {
    if let Ok(mut stop_guard) = self.server_stop.lock() {
      if let Some(tx) = stop_guard.take() {
        let _ = tx.send(());
      }
    }
    self.running.store(false, Ordering::SeqCst);
  }

  pub async fn sync_with_config(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    app: &tauri::AppHandle,
    next_cfg: LocalMcpServerConfig,
  ) {
    let _guard = self.lifecycle_lock.lock().await;
    self.apply_config(mgr, app, next_cfg, None, None).await;
  }

  pub async fn set_muse(self: &Arc<Self>, mgr: Arc<SessionManager>, app: &tauri::AppHandle, enabled: bool) -> LocalMcpStatus {
    let _guard = self.lifecycle_lock.lock().await;
    let cfg = self.config.lock().unwrap_or_else(|e| e.into_inner()).clone();
    self.apply_config(mgr, app, cfg, Some(enabled), None).await;
    self.status()
  }

  pub async fn set_gemini(self: &Arc<Self>, mgr: Arc<SessionManager>, app: &tauri::AppHandle, enabled: bool) -> LocalMcpStatus {
    let _guard = self.lifecycle_lock.lock().await;
    let cfg = self.config.lock().unwrap_or_else(|e| e.into_inner()).clone();
    self.apply_config(mgr, app, cfg, None, Some(enabled)).await;
    self.status()
  }

  async fn apply_config(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    app: &tauri::AppHandle,
    mut next_cfg: LocalMcpServerConfig,
    toggle: Option<bool>,
    gemini_toggle: Option<bool>,
  ) {
    self.stop();
    if let Some(prev) = self.server_handle.lock().await.take() {
      let _ = tokio::time::timeout(Duration::from_millis(600), prev).await;
    }
    if next_cfg.port < 1024 {
      next_cfg.port = default_local_mcp_port();
    }
    if next_cfg.token.trim().is_empty() {
      next_cfg.token = generate_bridge_token();
    }
    if let Ok(mut g) = self.config.lock() {
      *g = next_cfg.clone();
    }
    if let Ok(mut err_g) = self.last_error.lock() {
      *err_g = None;
    }
    let loaded = muse_mcp::Service::load(&mgr, app, next_cfg.token.clone(), toggle).await;
    let muse = {
      let mut state = self.muse.lock().unwrap_or_else(|e| e.into_inner());
      state.error = loaded.as_ref().err().map(|e| e.to_string());
      state.enabled = matches!(loaded, Ok(Some(_)));
      loaded.ok().flatten().and_then(|service| state.activate(service))
    };
    let loaded = muse_mcp::Service::load_gemini(&mgr, app, next_cfg.token.clone(), gemini_toggle).await;
    let gemini = {
      let mut state = self.gemini.lock().unwrap_or_else(|e| e.into_inner());
      state.error = loaded.as_ref().err().map(|e| e.to_string());
      let mut next = loaded.ok().flatten();
      if next.as_ref().is_some_and(|g| muse.as_ref().is_some_and(|m| m.authorized(g.token()))) {
        state.error = Some("Gemini 与 Muse 必须使用不同的密钥".into());
        next = None;
      }
      if let Some(previous) = state.cached.take() {
        if next.as_ref().is_some_and(|s| previous.same_config(s)) {
          next = Some(previous);
        } else {
          previous.close_gemini();
        }
      }
      state.enabled = next.is_some();
      state.cached = next.clone();
      next
    };
    if !next_cfg.enabled && muse.is_none() && gemini.is_none() {
      return;
    }
    let bind_addr = format!("127.0.0.1:{}", next_cfg.port);
    let listener = match TcpListener::bind(&bind_addr).await {
      Ok(l) => l,
      Err(err) => {
        crate::runtime_status::record("local", "bindFailed");
        if let Ok(mut err_g) = self.last_error.lock() {
          *err_g = Some(format!("绑定本地 MCP 端口 {bind_addr} 失败: {err}"));
        }
        return;
      }
    };

    let (stop_tx, mut stop_rx) = watch::channel(());
    if let Ok(mut sg) = self.server_stop.lock() {
      *sg = Some(stop_tx);
    }
    self.running.store(true, Ordering::SeqCst);
    crate::runtime_status::record("local", "started");
    let rt = Arc::clone(self);
    let expected_token = if next_cfg.enabled { next_cfg.token } else { String::new() };
    let handle = tauri::async_runtime::spawn(async move {
      let slots = Arc::new(tokio::sync::Semaphore::new(16));
      loop {
        tokio::select! {
          _ = stop_rx.changed() => break,
          accepted = listener.accept() => {
            match accepted {
              Ok((stream, _)) => {
                let Ok(permit) = slots.clone().try_acquire_owned() else { continue };
                let mgr_conn = Arc::clone(&mgr);
                let tok = expected_token.clone();
                let service = muse.clone();
                let gemini = gemini.clone();
                let shutdown = stop_rx.clone();
                tauri::async_runtime::spawn(async move {
                  let _permit = permit;
                  let _ = handle_local_mcp_http(stream, mgr_conn, &tok, service, gemini, shutdown).await;
                });
              }
              Err(err) => {
                crate::runtime_status::record("local", "connectFailed");
                if let Ok(mut err_g) = rt.last_error.lock() {
                  *err_g = Some(format!("MCP 服务接收连接失败: {err}"));
                }
                break;
              }
            }
          }
        }
      }
      rt.running.store(false, Ordering::SeqCst);
      crate::runtime_status::record("local", "stopped");
    });
    *self.server_handle.lock().await = Some(handle);
  }
}

async fn write_http_response(
  stream: &mut TcpStream,
  status: &str,
  body: &str,
) -> Result<(), std::io::Error> {
  let bytes = body.as_bytes();
  let header = format!(
    "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
    bytes.len()
  );
  tokio::time::timeout(Duration::from_secs(10), async {
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(bytes).await?;
    stream.flush().await
  }).await?
}

async fn read_http_head(stream: &mut TcpStream) -> Result<(String, HashMap<String, String>, Vec<u8>), String> {
  let mut buf = Vec::with_capacity(4096);
  let mut tmp = [0u8; 2048];
  let header_end = loop {
    if buf.len() >= 16_384 {
      return Err("HTTP 请求头过大".to_string());
    }
    let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
      .await
      .map_err(|_| "读取 HTTP 请求超时".to_string())?
      .map_err(|e| e.to_string())?;
    if n == 0 {
      return Err("连接已关闭".to_string());
    }
    let scan_from = buf.len().saturating_sub(3);
    buf.extend_from_slice(&tmp[..n]);
    if let Some(offset) = buf[scan_from..].windows(4).position(|w| w == b"\r\n\r\n") {
      let end = scan_from + offset;
      if end + 4 > 16_384 {
        return Err("HTTP 请求头过大".into());
      }
      break end;
    }
  };

  let head_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
  let mut lines = head_str.lines();
  let req_line = lines.next().unwrap_or("").to_string();
  let mut headers = HashMap::new();
  for line in lines {
    let (k, v) = line.split_once(':').ok_or("无效的 HTTP 请求头")?;
    let key = k.to_ascii_lowercase();
    if k.is_empty() || k.trim() != k || (matches!(key.as_str(), "host" | "authorization" | "content-length" | "transfer-encoding")
      && headers.contains_key(&key)) {
      return Err("无效或重复的 HTTP 请求头".into());
    }
    headers.insert(key, v.trim().to_string());
  }
  Ok((req_line, headers, buf.split_off(header_end + 4)))
}

fn local_request(headers: &HashMap<String, String>, port: u16) -> bool {
  !headers.contains_key("origin") && headers.get("host").is_some_and(|host| {
    host == &format!("127.0.0.1:{port}") || host.eq_ignore_ascii_case(&format!("localhost:{port}"))
  })
}

async fn read_http_body(stream: &mut TcpStream, headers: &HashMap<String, String>, mut raw: Vec<u8>) -> Result<Vec<u8>, String> {
  let mut tmp = [0u8; 2048];
  if let Some(encoding) = headers.get("transfer-encoding") {
    if headers.contains_key("content-length") || !encoding.eq_ignore_ascii_case("chunked") {
      return Err("无效的 HTTP 消息长度".into());
    }
    let mut decoded = Vec::new();
    let mut pos = 0usize;
    loop {
      while raw[pos..].windows(2).position(|w| w == b"\r\n").is_none() {
        if raw.len() > 2 * 1024 * 1024 + 65_536 {
          return Err("请求体过大".to_string());
        }
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
          .await
          .map_err(|_| "读取 HTTP 请求体超时".to_string())?
          .map_err(|e| e.to_string())?;
        if n == 0 {
          return Err("分块请求体未完整结束".to_string());
        }
        raw.extend_from_slice(&tmp[..n]);
      }
      let line_rel = raw[pos..].windows(2).position(|w| w == b"\r\n").unwrap();
      let size_line = String::from_utf8_lossy(&raw[pos..pos + line_rel]);
      let size_hex = size_line.split(';').next().unwrap_or("");
      if size_hex.is_empty() || !size_hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("无效的 chunked 长度".into());
      }
      let chunk_len = usize::from_str_radix(size_hex, 16)
        .map_err(|_| "无效的 chunked 长度".to_string())?;
      pos += line_rel + 2;
      if decoded.len().saturating_add(chunk_len) > 2 * 1024 * 1024 || pos + chunk_len + 2 > 2 * 1024 * 1024 + 65_536 {
        return Err("请求体过大".to_string());
      }
      while raw.len() < pos + chunk_len + 2 {
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
          .await
          .map_err(|_| "读取 HTTP 请求体超时".to_string())?
          .map_err(|e| e.to_string())?;
        if n == 0 {
          return Err("分块请求体被提前关闭".to_string());
        }
        raw.extend_from_slice(&tmp[..n]);
      }
      if &raw[pos + chunk_len..pos + chunk_len + 2] != b"\r\n" {
        return Err("无效的分块结束符".into());
      }
      if chunk_len == 0 {
        return Ok(decoded);
      }
      decoded.extend_from_slice(&raw[pos..pos + chunk_len]);
      pos += chunk_len + 2;
    }
  }

  let length = headers.get("content-length").map(String::as_str).unwrap_or("0");
  if !length.bytes().all(|v| v.is_ascii_digit()) {
    return Err("无效的 Content-Length".into());
  }
  let len: usize = length.parse().map_err(|_| "无效的 Content-Length")?;
  if len > 2 * 1024 * 1024 {
    return Err("请求体过大".into());
  }
  let received = raw.len().min(len);
  raw.resize(len, 0);
  stream.read_exact(&mut raw[received..]).await.map_err(|_| "请求体不完整")?;
  Ok(raw)
}

async fn handle_local_mcp_http(
  mut stream: TcpStream,
  mgr: Arc<SessionManager>,
  expected_token: &str,
  muse: Option<Arc<muse_mcp::Service>>,
  gemini: Option<Arc<muse_mcp::Service>>,
  mut shutdown: watch::Receiver<()>,
) -> Result<(), String> {
  // Stop pending reads on reconfiguration without cancelling already dispatched jobs.
  let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
  let (req_line, headers, prefix) = tokio::select! {
    biased;
    _ = shutdown.changed() => return Ok(()),
    _ = tokio::time::sleep_until(deadline) => return Ok(()),
    result = read_http_head(&mut stream) => result?,
  };
  if !local_request(&headers, stream.local_addr().map_err(|e| e.to_string())?.port()) {
    return write_http_response(&mut stream, "403 Forbidden", "{}").await.map_err(|e| e.to_string());
  }
  let auth_header = headers.get("authorization").map(String::as_str).unwrap_or("");
  let presented_token = auth_header
    .strip_prefix("Bearer ")
    .or_else(|| auth_header.strip_prefix("bearer "))
    .map(str::trim)
    .unwrap_or("");
  let muse = muse.filter(|service| service.authorized(presented_token));
  let gemini = gemini.filter(|service| service.authorized(presented_token));
  let generation = muse.is_some() || gemini.is_some();
  if !generation && (expected_token.is_empty() || !constant_time_eq(presented_token, expected_token)) {
    let _ = write_http_response(&mut stream, "401 Unauthorized", r#"{"error":"unauthorized"}"#).await;
    return Ok(());
  }
  if generation && !req_line.starts_with("POST /mcp ") {
    return write_http_response(&mut stream, "405 Method Not Allowed", "{}").await.map_err(|e| e.to_string());
  }
  if req_line.starts_with("GET ") {
    let _ = write_http_response(
      &mut stream,
      "200 OK",
      &json!({ "ok": true, "server": "diehao-desktop", "protocol": "mcp-jsonrpc-2.0" }).to_string(),
    )
    .await;
    return Ok(());
  }
  let body = tokio::select! {
    biased;
    _ = shutdown.changed() => return Ok(()),
    _ = tokio::time::sleep_until(deadline) => return Ok(()),
    result = read_http_body(&mut stream, &headers, prefix) => match result {
      Ok(body) => body,
      Err(_) => return write_http_response(&mut stream, "400 Bad Request", "{}").await.map_err(|e| e.to_string()),
    },
  };
  let req: Value = match serde_json::from_slice(&body) {
    Ok(v) => v,
    Err(err) => {
      let _ = write_http_response(
        &mut stream,
        "400 Bad Request",
        &json!({ "jsonrpc": "2.0", "id": Value::Null, "error": { "code": -32700, "message": err.to_string() } }).to_string(),
      )
      .await;
      return Ok(());
    }
  };

  let id = req.get("id").cloned().unwrap_or(Value::Null);
  let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
  let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

  if method == "notifications/initialized" || id.is_null() {
    let _ = write_http_response(&mut stream, "202 Accepted", "{}").await;
    return Ok(());
  }

  let source = if gemini.is_some() { "gemini" } else if muse.is_some() { "muse" } else { "local" };
  let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
  if method == "tools/call" {
    crate::runtime_status::tool(source, tool_name, "running");
  }
  let reply = match method {
    "initialize" => json!({
      "jsonrpc": "2.0",
      "id": id,
      "result": {
        "protocolVersion": "2024-11-05",
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "diehao-desktop", "version": env!("CARGO_PKG_VERSION") }
      }
    }),
    "tools/list" if generation => json!({
      "jsonrpc": "2.0", "id": id, "result": { "tools": if gemini.is_some() { muse_mcp::gemini::tools() } else { muse_mcp::tools() } }
    }),
    "tools/call" if generation => {
      let name = params.get("name").and_then(Value::as_str).unwrap_or("");
      let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
      let response = if let Some(gemini) = gemini {
        gemini.call_gemini(mgr, name, args).await
      } else {
        muse.unwrap().call(mgr, name, args).await
      };
      let result = match response {
        Ok(value) => json!({"content":[{"type":"text","text":value.to_string()}],"structuredContent":value}),
        Err(code) => json!({"content":[{"type":"text","text":code}],"isError":true}),
      };
      json!({"jsonrpc":"2.0","id":id,"result":result})
    }
    "tools/list" => json!({
      "jsonrpc": "2.0",
      "id": id,
      "result": { "tools": desktop_tools_to_mcp_list() }
    }),
    "tools/call" => {
      let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
      let tool_args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
      let cu_settings = mgr.get_computer_use_settings().await;
      if !cu_settings.enabled {
        json!({
          "jsonrpc": "2.0",
          "id": id,
          "result": {
            "content": [{ "type": "text", "text": "叠境中尚未开启「允许 AI 助手控制当前电脑」开关。" }],
            "isError": true
          }
        })
      } else if let Some(policy_err) = match (classify_tool_risk(tool_name, &tool_args), cu_settings.approval_mode) {
        (DesktopToolRisk::ReadOnly, _) => None,
        (_, ComputerUseApprovalMode::AlwaysAsk) => Some("本地 MCP 通道处于「每次询问」安全模式，仅允许只读工具，请在叠境设置中调整权限策略后再调用。"),
        (DesktopToolRisk::HighRisk, ComputerUseApprovalMode::AutoGuiAskShell) => Some("本地 MCP 通道当前仅允许只读与常规桌面操作，高危操作（Shell/写文件）需要开启「完全自动」模式。"),
        _ => None,
      } {
        json!({
          "jsonrpc": "2.0",
          "id": id,
          "result": {
            "content": [{ "type": "text", "text": policy_err }],
            "isError": true
          }
        })
      } else {
        match execute_desktop_tool(tool_name, &tool_args, &cu_settings).await {
          Ok(out) => {
            let mut contents = vec![json!({ "type": "text", "text": out.text })];
            if let Some(b64) = out.screenshot_jpeg_b64 {
              contents.push(json!({
                "type": "image",
                "data": b64,
                "mimeType": "image/jpeg"
              }));
            }
            json!({
              "jsonrpc": "2.0",
              "id": id,
              "result": { "content": contents, "isError": false }
            })
          }
          Err(err) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
              "content": [{ "type": "text", "text": err }],
              "isError": true
            }
          }),
        }
      }
    }
    other => json!({
      "jsonrpc": "2.0",
      "id": id,
      "error": { "code": -32601, "message": format!("Method not found: {other}") }
    }),
  };

  if method == "tools/call" {
    let failed = reply.get("error").is_some() || reply["result"]["isError"] == true;
    crate::runtime_status::tool(source, tool_name, if failed { "failed" } else { "done" });
  } else if method == "initialize" {
    crate::runtime_status::record(source, "connected");
  }
  let _ = write_http_response(&mut stream, "200 OK", &reply.to_string()).await;
  Ok(())
}

#[cfg(test)]
mod tests {
  #[tokio::test]
  async fn local_http_checks_origin_host_and_framing() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
    let (mut stream, _) = listener.accept().await.unwrap();
    client.write_all(b"POST /mcp HTTP/1.1\r\nHost: localhost:19732\r\nContent-Length: 10\r\n\r\n").await.unwrap();
    let (_, mut headers, prefix) = tokio::time::timeout(Duration::from_secs(1), read_http_head(&mut stream)).await.unwrap().unwrap();
    assert!(local_request(&headers, 19732));
    assert!(!local_request(&headers, 19733));
    headers.insert("origin".into(), "null".into());
    assert!(!local_request(&headers, 19732));
    client.shutdown().await.unwrap();
    assert!(read_http_body(&mut stream, &headers, prefix).await.is_err());
    headers.insert("transfer-encoding".into(), "chunked".into());
    let body = b"2\r\n{}\r\n0\r\n\r\n";
    assert!(read_http_body(&mut stream, &headers, body.to_vec()).await.is_err());
    headers.remove("content-length");
    assert_eq!(read_http_body(&mut stream, &headers, body.to_vec()).await.unwrap(), b"{}");
    for invalid in ["0\r\n", "+0\r\n\r\n", " 0\r\n\r\n"] {
      assert!(read_http_body(&mut stream, &headers, invalid.as_bytes().to_vec()).await.is_err());
    }
  }

  use super::*;

  #[test]
  fn reconfiguration_preserves_jobs_and_approval_guard() {
    let mut state = MuseState::default();
    let service = |key| muse_mcp::Service::new_for_test(key, std::path::Path::new("."));
    let first = state.activate(service("original")).unwrap();
    assert!(Arc::ptr_eq(&first, &state.activate(service("original")).unwrap()));
    assert!(state.activate(service("changed")).is_none());
    assert!(state.error.is_some());
    assert!(Arc::ptr_eq(&first, state.cached.as_ref().unwrap()));
  }

  #[test]
  fn muse_only_listener_keeps_desktop_disabled() {
    let rt = LocalMcpServerRuntime::new(LocalMcpServerConfig::default());
    let service = muse_mcp::Service::new_for_test("muse-token", std::path::Path::new("."));
    *rt.muse.lock().unwrap() = MuseState { cached: Some(service), enabled: true, error: None };
    assert!(!rt.status().muse_running);
    rt.running.store(true, Ordering::SeqCst);
    let st = rt.status();
    assert!(st.muse_running && !st.running && !st.enabled);
    assert_eq!(st.muse_token.as_deref(), Some("muse-token"));
    rt.stop();
    assert!(rt.status().muse_token.is_none());
  }

  #[tokio::test]
  async fn shutdown_closes_idle_mcp_connections() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&root).unwrap();
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
    let (stream, _) = listener.accept().await.unwrap();
    let (stop, shutdown) = watch::channel(());
    stop.send(()).unwrap();
    let handler = handle_local_mcp_http(stream, mgr, "", None, None, shutdown);
    tokio::time::timeout(Duration::from_secs(1), handler).await.unwrap().unwrap();
    assert_eq!(client.read(&mut [0u8; 1]).await.unwrap(), 0);
    std::fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn local_http_isolates_muse_and_desktop_tokens() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&root).unwrap();
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let service = muse_mcp::Service::new_for_test("muse-token", &root);
    let gemini = muse_mcp::Service::new_for_test("gemini-token", &root);
    for (presented, desktop, method, status, expected) in [
      ("gemini-token", "", "GET", "405", None),
      ("gemini-token", "desktop", "POST", "200", Some(muse_mcp::gemini::tools())),
      ("wrong", "desktop", "POST", "401", None),
      ("desktop", "", "POST", "401", None),
      ("muse-token", "", "GET", "405", None),
      ("muse-token", "", "POST", "200", Some(muse_mcp::tools())),
      ("muse-token", "desktop", "POST", "200", Some(muse_mcp::tools())),
      ("desktop", "desktop", "POST", "200", Some(json!(desktop_tools_to_mcp_list()))),
    ] {
      let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
      let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
      let (stream, _) = listener.accept().await.unwrap();
      let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
      let host = listener.local_addr().unwrap();
      // An unauthorized client must get a response even if it never sends the body.
      let payload = if status == "401" { "" } else { body };
      let request = format!(
        "{method} /mcp HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {presented}\r\nContent-Length: {}\r\n\r\n{payload}",
        body.len()
      );
      client.write_all(request.as_bytes()).await.unwrap();
      let mut response = String::new();
      let (_stop, shutdown) = watch::channel(());
      let (handled, read) = tokio::join!(
        handle_local_mcp_http(stream, mgr.clone(), desktop, Some(service.clone()), Some(gemini.clone()), shutdown),
        client.read_to_string(&mut response)
      );
      handled.unwrap();
      read.unwrap();
      assert!(response.starts_with(&format!("HTTP/1.1 {status} ")));
      if let Some(tools) = expected {
        let reply: Value = serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(reply["result"]["tools"], tools);
      }
    }
    drop(mgr);
    std::fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn mcp_tool_namespacing_sanitizes_and_deduplicates() {
    let mut used = HashMap::new();
    let cfg = McpServerConfig {
      id: "playwright.local".to_string(),
      name: "Playwright".to_string(),
      enabled: true,
      transport: McpTransportKind::Stdio,
      command: "npx".to_string(),
      args: vec![],
      url: String::new(),
      bearer_token: String::new(),
    };
    let n1 = build_namespaced_tool_name(&cfg.id, "browser:navigate", &mut used);
    assert_eq!(n1, "mcp__playwright_local__browser_navigate");
    used.insert(
      n1.clone(),
      DiscoveredMcpBinding {
        server: cfg.clone(),
        remote_name: "browser:navigate".to_string(),
      },
    );
    let n2 = build_namespaced_tool_name(&cfg.id, "browser:navigate", &mut used);
    assert_eq!(n2, "mcp__playwright_local__browser_navigate_2");
  }

  #[test]
  fn parse_sse_or_json_rpc_handles_both_formats() {
    let direct = parse_sse_or_json_rpc(r#"{"jsonrpc":"2.0","id":2,"result":{"ok":true}}"#, 2)
      .expect("direct json should parse");
    assert_eq!(direct["result"]["ok"], true);

    let sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"ping\"}]}}\n\n";
    let parsed_sse = parse_sse_or_json_rpc(sse, 2).expect("sse json should parse");
    assert_eq!(parsed_sse["result"]["tools"][0]["name"], "ping");
  }

  #[test]
  fn desktop_tools_convert_to_mcp_schema_cleanly() {
    let list = desktop_tools_to_mcp_list();
    assert!(list.iter().any(|t| t["name"] == "desktop_browser"));
    assert!(list.iter().any(|t| t["inputSchema"]["type"] == "object"));
  }

  #[test]
  fn sanitize_mcp_input_schema_strips_dollar_schema_and_ensures_object() {
    let raw = json!({
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "properties": { "url": { "type": "string" } },
      "required": ["url"]
    });
    let clean = sanitize_mcp_input_schema(raw);
    assert!(clean.get("$schema").is_none());
    assert_eq!(clean["type"], "object");
    assert_eq!(clean["properties"]["url"]["type"], "string");

    let empty = sanitize_mcp_input_schema(Value::Null);
    assert_eq!(empty["type"], "object");
    assert!(empty["properties"].is_object());
  }

  #[cfg(all(desktop, unix))]
  #[tokio::test]
  async fn stdio_mcp_session_persists_state_across_multiple_tool_calls() {
    let script = r#"
count=0
while IFS= read -r line; do
  case "$line" in
    *'"method":"notifications/initialized"'*) continue ;;
  esac
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":"2024-11-05","capabilities":{}}}\n' "$id"
      ;;
    *'"method":"tools/list"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"tools":[{"name":"bump","description":"Increment counter","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}}}]}}\n' "$id"
      ;;
    *'"method":"tools/call"'*)
      count=$((count + 1))
      printf '{"jsonrpc":"2.0","id":%s,"result":{"content":[{"type":"text","text":"count=%s"}]}}\n' "$id" "$count"
      ;;
  esac
done
"#;
    let cfg = McpServerConfig {
      id: "counter".to_string(),
      name: "Counter".to_string(),
      enabled: true,
      transport: McpTransportKind::Stdio,
      command: "sh".to_string(),
      args: vec!["-c".to_string(), script.to_string()],
      url: String::new(),
      bearer_token: String::new(),
    };
    let pool = McpClientPool::new();
    let (schemas, bindings, warnings) = pool.discover_enabled_tools(&[cfg]).await;
    assert!(warnings.is_empty(), "unexpected warnings: {warnings:?}");
    assert_eq!(schemas.len(), 1);
    assert!(schemas[0]["function"]["parameters"].get("$schema").is_none());
    let binding = bindings.get("mcp__counter__bump").expect("bump binding");
    let first = pool.call_tool(binding, json!({})).await.expect("call 1");
    let second = pool.call_tool(binding, json!({})).await.expect("call 2");
    assert_eq!(first, "count=1");
    assert_eq!(second, "count=2");
  }
}
