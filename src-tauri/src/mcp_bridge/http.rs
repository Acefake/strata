//! Share sockets across runs, never logical MCP sessions or authorization headers.
use super::{extract_jsonrpc_result, parse_sse_or_json_rpc, McpServerConfig};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{
  atomic::{AtomicU64, Ordering},
  Arc, LazyLock,
};
use std::time::Duration;
use tokio::sync::Mutex;

static NEXT_ID: AtomicU64 = AtomicU64::new(2);
static CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
  crate::platform::new_reqwest_client_builder()
    .connect_timeout(Duration::from_secs(8))
    .pool_idle_timeout(Duration::from_secs(60))
    .pool_max_idle_per_host(16)
    .build()
    .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))
});

#[derive(Hash, PartialEq, Eq)]
struct Endpoint {
  server: String,
  url: String,
  token: String,
}

// A successful handshake may omit the ID. Arc identity distinguishes generations
// even for stateless servers and servers that reissue the same ID.
type Generation = Arc<Option<String>>;

#[derive(Default)]
struct Slot(Mutex<Option<Generation>>);

impl Slot {
  async fn session(
    &self,
    stale: Option<&Generation>,
    initialize: impl std::future::Future<Output = Result<Option<String>, String>>,
  ) -> Result<Generation, String> {
    let mut current = self.0.lock().await;
    if let Some(active) = current.as_ref() {
      if !stale.is_some_and(|old| Arc::ptr_eq(active, old)) {
        return Ok(active.clone());
      }
    }
    // Failure or cancellation leaves the slot available for a later attempt.
    *current = None;
    let active = Arc::new(initialize.await?);
    *current = Some(active.clone());
    Ok(active)
  }
}

#[derive(Default)]
pub(super) struct Sessions(Mutex<HashMap<Endpoint, Arc<Slot>>>);

impl Sessions {
  pub(super) async fn rpc(
    &self,
    cfg: &McpServerConfig,
    method: &str,
    params: Value,
    timeout: Duration,
  ) -> Result<Value, String> {
    tokio::time::timeout(timeout, self.request(cfg, method, params, timeout))
      .await
      .map_err(|_| format!("MCP HTTP {method} 超时"))?
  }

  async fn request(
    &self,
    cfg: &McpServerConfig,
    method: &str,
    params: Value,
    timeout: Duration,
  ) -> Result<Value, String> {
    let url = cfg.url.trim();
    if url.is_empty() {
      return Err("HTTP MCP URL 不能为空".to_string());
    }
    let client = CLIENT.as_ref().map_err(Clone::clone)?;
    let key = Endpoint {
      server: cfg.id.clone(),
      url: url.to_owned(),
      token: cfg.bearer_token.trim().to_owned(),
    };
    let slot = self.0.lock().await.entry(key).or_default().clone();
    let initialize = || http_initialize_session(client, timeout, cfg, url);
    let params = &params;
    let send = |session: Generation| async move {
      http_send_rpc(client, timeout, cfg, url, session.as_deref(), method, params).await
    };
    let session = slot.session(None, initialize()).await?;
    match send(session.clone()).await {
      Ok(result) => Ok(result),
      Err((404, msg)) if session.is_some() => {
        // A call may already have taken effect. Only replay read-only discovery.
        if method != "tools/list" {
          let mut current = slot.0.lock().await;
          if current.as_ref().is_some_and(|s| Arc::ptr_eq(s, &session)) {
            *current = None;
          }
          return Err(msg);
        }
        let refreshed = slot.session(Some(&session), initialize()).await?;
        send(refreshed).await.map_err(|(_, msg)| msg)
      }
      Err((_, msg)) => Err(msg),
    }
  }
}

async fn http_initialize_session(
  client: &reqwest::Client,
  timeout: Duration,
  cfg: &McpServerConfig,
  url: &str,
) -> Result<Option<String>, String> {
  let build_req = |rpc_body: Value, session_id: Option<&str>| {
    let mut req = client
      .post(url)
      .timeout(timeout)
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
  build_req(
    json!({
      "jsonrpc": "2.0",
      "method": "notifications/initialized",
      "params": {}
    }),
    session_id.as_deref(),
  )
  .send()
  .await
  .and_then(reqwest::Response::error_for_status)
  .map_err(|e| format!("MCP HTTP initialized 通知失败: {e}"))?;
  Ok(session_id)
}

async fn http_send_rpc(
  client: &reqwest::Client,
  timeout: Duration,
  cfg: &McpServerConfig,
  url: &str,
  session_id: Option<&str>,
  method: &str,
  params: &Value,
) -> Result<Value, (u16, String)> {
  let mut req = client
    .post(url)
    .timeout(timeout)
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
  let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
  let resp = req
    .json(&json!({
      "jsonrpc": "2.0",
      "id": id,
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
  let parsed = parse_sse_or_json_rpc(&text, id).map_err(|e| (0u16, e))?;
  extract_jsonrpc_result(parsed).map_err(|e| (0u16, e))
}

#[cfg(test)]
mod tests {
  use super::*;
  use futures_util::future::join_all;

  #[tokio::test]
  async fn thousand_waiters_share_one_handshake_per_generation() {
    let slot = Slot::default();
    let calls = AtomicU64::new(0);
    let init = || async {
      calls.fetch_add(1, Ordering::Relaxed);
      tokio::task::yield_now().await;
      Ok(None)
    };
    let first = join_all((0..1000).map(|_| slot.session(None, init()))).await;
    assert_eq!(calls.load(Ordering::Relaxed), 1);
    let second = join_all(
      first
        .iter()
        .map(|result| slot.session(Some(result.as_ref().unwrap()), init())),
    )
    .await;
    assert_eq!(calls.load(Ordering::Relaxed), 2);
    let active = second[0].as_ref().unwrap();
    assert!(second.iter().all(|s| Arc::ptr_eq(active, s.as_ref().unwrap())));
    assert!(!Arc::ptr_eq(active, first[0].as_ref().unwrap()));
  }

  #[tokio::test]
  async fn failed_or_cancelled_handshake_can_recover() {
    let slot = Slot::default();
    assert!(slot.session(None, async { Err("offline".into()) }).await.is_err());
    {
      let pending = slot.session(None, std::future::pending());
      tokio::pin!(pending);
      assert!(futures_util::poll!(pending).is_pending());
    }
    let recovered = slot
      .session(None, async { Ok(Some("ok".to_string())) })
      .await
      .unwrap();
    assert_eq!(recovered.as_deref(), Some("ok"));
  }
}

#[cfg(all(test, desktop))]
mod loopback;
