use super::*;
use crate::mcp_bridge::{read_http_body, read_http_head};
use tokio::{io::AsyncWriteExt, net::TcpListener, sync::Barrier};

async fn exercise(count: usize) {
  let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
  let url = format!("http://{}/mcp", listener.local_addr().unwrap());
  let gate = Arc::new(Barrier::new(count));
  let handshakes = Arc::new(AtomicU64::new(0));
  let counter = handshakes.clone();
  let server = tokio::spawn(async move {
    while let Ok((mut stream, _)) = listener.accept().await {
      let gate = gate.clone();
      let counter = counter.clone();
      tokio::spawn(async move {
        while let Ok((_, headers, prefix)) = read_http_head(&mut stream).await {
          let body = read_http_body(&mut stream, &headers, prefix).await.unwrap();
          let rpc: Value = serde_json::from_slice(&body).unwrap();
          let mut session = String::new();
          let token = headers["authorization"].strip_prefix("Bearer ").unwrap();
          match rpc["method"].as_str().unwrap() {
            "initialize" => {
              counter.fetch_add(1, Ordering::Relaxed);
              session = format!("Mcp-Session-Id: sid-{token}\r\n");
            }
            "notifications/initialized" => {}
            "tools/call" => {
              assert_eq!(headers["mcp-session-id"], format!("sid-{token}"));
              // No response until every independent run has a call in flight.
              gate.wait().await;
            }
            _ => panic!("unexpected method"),
          }
          let reply = json!({"jsonrpc":"2.0","id":rpc["id"],"result":token}).to_string();
          let wire = format!(
            "HTTP/1.1 200 OK\r\n{session}Content-Length: {}\r\n\r\n{reply}",
            reply.len()
          );
          stream.write_all(wire.as_bytes()).await.unwrap();
        }
      });
    }
  });
  let runs = (0..count).map(|i| {
    let url = url.clone();
    async move {
      tokio::time::sleep(Duration::from_millis(i as u64)).await;
      let token = format!("run-{i}");
      let cfg: McpServerConfig = serde_json::from_value(json!({
        "id":"test", "name":"test", "transport":"http", "url":url, "bearerToken":token
      }))
      .unwrap();
      let result = Sessions::default()
        .rpc(
          &cfg,
          "tools/call",
          json!({"name":"echo","arguments":{}}),
          Duration::from_secs(15),
        )
        .await
        .unwrap();
      assert_eq!(result, token);
    }
  });
  futures_util::future::join_all(runs).await;
  server.abort();
  assert_eq!(handshakes.load(Ordering::Relaxed), count as u64);
}

#[tokio::test]
async fn concurrent_runs_isolate_sessions() {
  exercise(4).await;
}

#[tokio::test]
#[ignore = "requires over 2000 local file descriptors"]
async fn thousand_http_runs() {
  exercise(1000).await;
}

#[tokio::test]
async fn only_replays_discovery_after_session_expiry() {
  let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
  let cfg: McpServerConfig = serde_json::from_value(json!({
    "id":"test", "name":"test", "transport":"http", "url":format!("http://{}", listener.local_addr().unwrap())
  })).unwrap();
  let server = tokio::spawn(async move {
    for (method, status) in [
      ("initialize", 200), ("notifications/initialized", 202), ("tools/call", 400),
      ("tools/call", 404), ("initialize", 200), ("notifications/initialized", 202),
      ("tools/list", 404), ("initialize", 200), ("notifications/initialized", 202), ("tools/list", 200),
    ] {
      let (mut stream, _) = listener.accept().await.unwrap();
      let (_, headers, prefix) = read_http_head(&mut stream).await.unwrap();
      let body = read_http_body(&mut stream, &headers, prefix).await.unwrap();
      let rpc: Value = serde_json::from_slice(&body).unwrap();
      assert_eq!(rpc["method"], method);
      let reply = json!({"jsonrpc":"2.0","id":rpc["id"],"result":{}}).to_string();
      let wire = format!("HTTP/1.1 {status} Test\r\nConnection: close\r\nMcp-Session-Id: sid\r\nContent-Length: {}\r\n\r\n{reply}", reply.len());
      stream.write_all(wire.as_bytes()).await.unwrap();
    }
  });
  let sessions = Sessions::default();
  let rpc = |method| sessions.rpc(&cfg, method, json!({}), Duration::from_secs(3));
  assert!(rpc("tools/call").await.unwrap_err().contains("400"));
  assert!(rpc("tools/call").await.unwrap_err().contains("404"));
  rpc("tools/list").await.unwrap();
  server.await.unwrap();
}
