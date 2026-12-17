use super::{now_ms, AppHandle, Arc, MessageWrites, SessionManager};
use crate::storage::ToolActivity;
use serde_json::Value;
use tokio::sync::mpsc;

tokio::task_local! {
  static EVENTS: mpsc::Sender<ToolActivity>;
}

fn short(s: &str) -> String {
  s.chars().filter(|c| !c.is_control()).take(80).collect()
}

pub(crate) fn parameters(args: &Value) -> String {
  let Some(fields) = args.as_object() else {
    return String::new();
  };
  fields
    .iter()
    .filter_map(|(key, v)| match key.as_str() {
      "x" | "y" | "width" | "height" | "limit" | "count" | "waitSeconds" if v.is_number() => {
        Some(format!("{key}={v}"))
      }
      "query" | "prompt" | "url" | "path" | "command" | "text" | "file" | "referenceImages" | "outputDir"
      | "jobId" | "selector" | "key" | "button" | "action" | "direction" | "model" | "pattern" | "input" => {
        Some(key.clone())
      }
      _ => None,
    })
    .take(6)
    .collect::<Vec<_>>()
    .join(", ")
}

pub(crate) fn report(id: &str, name: &str, status: &str, args: &Value, result: &str) {
  let _ = EVENTS.try_with(|events| {
    let now = now_ms();
    let _ = events.try_send(ToolActivity {
      id: short(id),
      name: short(name),
      executing: status == "executing",
      status: if status == "executing" { "running" } else { status }.to_string(),
      parameters: parameters(args),
      result: short(result),
      started_at_ms: now,
      ended_at_ms: None,
    });
  });
}

pub(crate) fn output_status(tool: &str, text: &str) -> (&'static str, String) {
  if tool == "desktop_shell" {
    if let Some(code) = text
      .lines()
      .next()
      .and_then(|line| line.strip_prefix("exit_code="))
      .and_then(|code| code.parse::<i32>().ok())
    {
      return (
        if code == 0 { "done" } else { "failed" },
        format!("退出码 {code}"),
      );
    }
  }
  ("done", format!("返回 {} 个字符", text.chars().count()))
}

pub(crate) fn failure(error: &str) -> &'static str {
  let lower = error.to_ascii_lowercase();
  if lower.contains("timeout") || lower.contains("timed out") || lower.contains("超时") {
    "执行超时"
  } else if lower.contains("denied") || lower.contains("权限") || lower.contains("403") {
    "权限不足"
  } else if lower.contains("connect") || lower.contains("连接") {
    "连接失败"
  } else if lower.contains("429") || lower.contains("限流") {
    "服务限流"
  } else if lower.contains("not found") || lower.contains("不存在") {
    "未找到资源"
  } else if lower.contains("invalid") || lower.contains("参数") {
    "参数无效"
  } else {
    "工具返回错误"
  }
}

fn field<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a str> {
  keys
    .iter()
    .find_map(|key| v.get(*key)?.as_str().map(str::trim).filter(|s| !s.is_empty()))
}

pub(crate) fn native(event: &str, payload: &Value) {
  let event = event.to_ascii_lowercase();
  let data = payload
    .get("fields")
    .or_else(|| payload.get("tool_call"))
    .or_else(|| payload.get("tool_use"))
    .filter(|v| v.is_object())
    .unwrap_or(payload);
  let name = field(data, &["tool_name", "toolName", "name"])
    .or_else(|| data.pointer("/function/name").and_then(Value::as_str))
    .or_else(|| field(payload, &["tool_name", "toolName", "name"]))
    .unwrap_or("");
  let ids = [
    "tool_call_id",
    "toolCallId",
    "tool_use_id",
    "toolUseId",
    "call_id",
    "tool_id",
  ];
  let id = field(data, &ids)
    .or_else(|| field(payload, &ids))
    .or_else(|| field(payload, &["id"]))
    .or_else(|| field(data, &["id"]))
    .unwrap_or("");
  let status = field(data, &["status", "state"])
    .unwrap_or("")
    .to_ascii_lowercase();
  let tokens = event
    .split(['.', '_', '-'])
    .chain(std::iter::once(status.as_str()))
    .collect::<Vec<_>>();
  let has = |values: &[&str]| tokens.iter().any(|t| values.contains(t));
  let (phase, summary) = if has(&["failed", "failure", "error", "fail"])
    || data.get("isError") == Some(&Value::Bool(true))
    || data
      .get("error")
      .is_some_and(|v| !v.is_null() && v != false && v != "")
  {
    (
      "failed",
      failure(field(data, &["error", "message"]).unwrap_or("")),
    )
  } else if has(&["cancel", "cancelled", "canceled", "rejected", "denied"]) {
    ("rejected", "已取消")
  } else if has(&[
    "result",
    "end",
    "done",
    "complete",
    "completed",
    "finished",
    "finish",
    "success",
    "succeeded",
  ]) {
    ("done", "已返回结果")
  } else if has(&[
    "start", "started", "call", "use", "add", "running", "pending", "begin",
  ]) {
    ("running", "")
  } else {
    return;
  };
  if id.is_empty() && name.is_empty() {
    return;
  }
  let args = data
    .get("arguments")
    .or_else(|| data.get("input"))
    .or_else(|| data.get("args"))
    .unwrap_or(&Value::Null);
  report(id, name, phase, args, summary);
}

pub(crate) fn xiaodou(event: &str, raw: &str) {
  if !matches!(
    event,
    "SSE_LOADING_STATE"
      | "SSE_TOOL_CALL"
      | "SSE_TOOL_RESULT"
      | "SSE_TOOL_START"
      | "SSE_TOOL_END"
      | "SSE_TOOL_ERROR"
      | "FULL_MSG_NOTIFY"
      | "SSE_REPLY_DELTA"
      | "SSE_REPLY_UPDATE"
  ) && !raw.contains("tool_call")
    && !raw.contains("tool_use")
    && !raw.contains("tool_result")
  {
    return;
  }
  let Ok(v) = serde_json::from_str::<Value>(raw) else {
    return;
  };
  let msg = v.get("message").unwrap_or(&v);
  if msg.get("user_type").and_then(Value::as_i64) == Some(1) {
    return;
  }
  if event.starts_with("SSE_TOOL_") {
    native(event, v.get("data").unwrap_or(&v));
  }
  if event == "SSE_LOADING_STATE" {
    let state = v.get("loading_state").or_else(|| v.get("data")).unwrap_or(&v);
    if state.get("tool_name").is_some() {
      native("tool.start", state);
    }
  }
  let patches = v
    .get("patch_op")
    .and_then(Value::as_array)
    .into_iter()
    .flatten()
    .filter_map(|p| p.get("patch_value"));
  for entry in std::iter::once(msg).chain(patches) {
    let blocks = entry
      .get("content_block")
      .and_then(Value::as_array)
      .into_iter()
      .flatten();
    for block in std::iter::once(entry).chain(blocks) {
      let content = block.get("content").filter(|v| v.is_object()).unwrap_or(block);
      for kind in ["tool_call", "tool_use", "tool_result"] {
        if let Some(tool) = content.get(kind).filter(|v| v.is_object()) {
          native(kind, tool);
        }
      }
    }
  }
}

fn merge(rows: &mut Vec<ToolActivity>, mut next: ToolActivity) -> Option<&ToolActivity> {
  let terminal = matches!(next.status.as_str(), "done" | "failed" | "rejected");
  let existing = rows.iter().rposition(|r| {
    if !next.id.is_empty() {
      r.id == next.id
    } else {
      r.name == next.name && r.ended_at_ms.is_none()
    }
  });
  if let Some(index) = existing {
    let row = &mut rows[index];
    if row.ended_at_ms.is_some()
      || (row.status == next.status
        && row.name == next.name
        && (next.parameters.is_empty() || row.parameters == next.parameters))
    {
      return None;
    }
    if terminal {
      row.ended_at_ms = Some(next.started_at_ms);
    }
    if !next.name.is_empty() {
      row.name = next.name;
    }
    if !next.parameters.is_empty() {
      row.parameters = next.parameters;
    }
    if row.status == "waiting" && next.status == "running" {
      row.started_at_ms = next.started_at_ms;
    }
    row.executing = next.executing;
    row.status = next.status;
    row.result = next.result;
    Some(row)
  } else {
    if rows.len() >= 100 {
      return None;
    }
    if next.name.is_empty() {
      next.name = "工具调用".into();
    }
    if terminal {
      next.ended_at_ms = Some(next.started_at_ms);
    }
    rows.push(next);
    rows.last()
  }
}

impl SessionManager {
  pub(super) fn trace_turn<F: std::future::Future>(
    self: &Arc<Self>,
    app: &AppHandle,
    group: Option<String>,
    id: String,
    turn: F,
  ) -> impl std::future::Future<Output = F::Output> {
    let mgr = self.clone();
    let app = app.clone();

    let version = group.as_deref().map(|gid| self.group_stop_version(gid));
    async move {
      let (tx, mut rx) = mpsc::channel(128);
      // Drain independently: a tool can yield with a manager lock held.
      let consume = async {
        while let Some(event) = rx.recv().await {
          mgr
            .record_activity(&app, group.as_deref(), version, &id, event)
            .await;
        }
      };
      let (output, ()) = tokio::join!(async move { EVENTS.scope(tx, turn).await }, consume);
      output
    }
  }

  async fn record_activity(
    &self,
    app: &AppHandle,
    group: Option<&str>,
    version: Option<u64>,
    id: &str,
    event: ToolActivity,
  ) {
    let snap = {
      let mut locked = self.inner.lock().await;
      if group.map(|gid| self.group_stop_version(gid)) != version {
        return;
      }
      let msg = if let Some(gid) = group {
        locked
          .store
          .group_chats
          .iter_mut()
          .find(|g| g.id == gid)
          .and_then(|g| g.messages.iter_mut().find(|m| m.id == id))
      } else {
        locked.store.cue_direct_chats.iter_mut().find_map(|c| {
          c.messages
            .iter_mut()
            .chain(c.archived_topics.iter_mut().flat_map(|t| t.messages.iter_mut()))
            .find(|m| m.id == id)
        })
      };
      let Some(msg) = msg else { return };
      if msg.role != "assistant" {
        return;
      }
      let Some(row) = merge(&mut msg.tool_activity, event) else { return };
      crate::runtime_status::tool(if group.is_some() { "group" } else { "direct" }, &row.name, &row.status);
      locked.persist_or_notify(MessageWrites::Only(id));
      Self::snapshot_from_locked(&locked)
    };
    self.emit_snapshot(app, &snap);
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn shell_exit_codes_do_not_leak_output() {
    assert_eq!(
      output_status(
        "desktop_shell",
        "exit_code=2
STDERR: secret"
      ),
      ("failed", "退出码 2".into())
    );
    assert_eq!(
      output_status(
        "desktop_shell",
        "exit_code=0
secret"
      )
      .0,
      "done"
    );
  }

  #[tokio::test]
  async fn hark_patch_keeps_outer_id_and_separates_same_name() {
    let (tx, mut rx) = mpsc::channel(8);
    EVENTS
      .scope(tx, async {
        for id in ["a", "b"] {
          native("tool_use_add", &json!({"id":id,"fields":{"name":"search"}}));
        }
        native(
          "tool_use_update",
          &json!({"id":"b","fields":{"status":"completed"}}),
        );
        native(
          "tool_use_update",
          &json!({"toolUseId":"a","fields":{"status":"failed"}}),
        );
      })
      .await;
    let mut rows = vec![];
    while let Ok(e) = rx.try_recv() {
      let _ = merge(&mut rows, e);
    }
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].status, "failed");
    assert_eq!(rows[1].status, "done");
  }

  #[tokio::test]
  async fn concurrent_calls_do_not_cross_messages() {
    async fn capture(name: &str) -> Vec<ToolActivity> {
      let (tx, mut rx) = mpsc::channel(8);
      EVENTS.scope(tx,async{
        native("tool.start",&json!({"tool_name": name, "tool_call_id":"same","arguments":{"query":"secret","api_key":"secret","count":3}}));
        tokio::task::yield_now().await;
        native("tool.result",&json!({"tool_call_id":"same","result":"secret"}));
        native("tool.result",&json!({"tool_call_id":"same"}));
      }).await;
      let mut rows = vec![];
      while let Ok(e) = rx.try_recv() {
        let _ = merge(&mut rows, e);
      }
      rows
    }
    let (a, b) = tokio::join!(capture("search"), capture("read"));
    assert_eq!((a.len(), b.len()), (1, 1));
    assert_eq!(a[0].name, "search");
    assert_eq!(b[0].name, "read");
    assert_eq!(a[0].status, "done");
    assert!(a[0].parameters.contains("count=3"));
    assert!(!serde_json::to_string(&a).unwrap().contains("secret"));
  }

  #[tokio::test]
  async fn xiaodou_requires_explicit_tools_and_handles_errors() {
    let (tx, mut rx) = mpsc::channel(8);
    EVENTS
      .scope(tx, async {
        xiaodou("SSE_LOADING_STATE", r#"{"text":"searching"}"#);
        xiaodou(
          "FULL_MSG_NOTIFY",
          r#"{"message":{"user_type":1,"tool_call":{"name":"fake"}}}"#,
        );
        xiaodou(
          "SSE_LOADING_STATE",
          r#"{"tool_name":"lookup","tool_call_id":"x"}"#,
        );
        xiaodou(
          "SSE_TOOL_ERROR",
          r#"{"tool_call_id":"x","message":"connection timeout: private"}"#,
        );
      })
      .await;
    let mut rows = vec![];
    while let Ok(e) = rx.try_recv() {
      let _ = merge(&mut rows, e);
    }
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].name, "lookup");
    assert_eq!(rows[0].status, "failed");
    assert_eq!(rows[0].result, "执行超时");
  }
}
