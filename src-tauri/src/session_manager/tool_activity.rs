use super::{now_ms, AppHandle, Arc, MessageWrites, SessionManager};
use crate::storage::{GroupReplyStatus, ReplyActivityKind, ToolActivity};
use serde_json::Value;
use tokio::sync::mpsc;

tokio::task_local! {
  static EVENTS: EventSink;
}

struct EventSink {
  tx: mpsc::Sender<ToolActivity>,
  thinking: std::cell::Cell<bool>,
  summary: std::cell::RefCell<String>,
}

impl From<mpsc::Sender<ToolActivity>> for EventSink {
  fn from(tx: mpsc::Sender<ToolActivity>) -> Self {
    Self { tx, thinking: Default::default(), summary: Default::default() }
  }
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
    let _ = events.tx.try_send(ToolActivity {
      run_id: None,
      kind: None,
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
    || data.get("is_error") == Some(&Value::Bool(true))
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

fn process_row(kind: ReplyActivityKind, start: u64, result: String) -> ToolActivity {
  ToolActivity {
    run_id: None,
    kind: Some(kind),
    id: String::new(),
    name: String::new(),
    executing: false,
    status: "done".into(),
    parameters: String::new(),
    result,
    started_at_ms: start,
    ended_at_ms: Some(now_ms()),
  }
}

fn phase(kind: ReplyActivityKind, text: &str) {
  let _ = EVENTS.try_with(|events| {
    // Coalesce repeated status frames before they can crowd out tool results.
    if kind == ReplyActivityKind::Thinking && events.thinking.replace(true) {
      return;
    }
    if events.tx.capacity() < events.tx.max_capacity() / 2 {
      return;
    }
    let result: String = text.trim().chars().filter(|c| !c.is_control() || *c == '\n').take(1200).collect();
    if kind == ReplyActivityKind::Summary {
      if result.is_empty() || *events.summary.borrow() == result {
        return;
      }
      events.summary.replace(result.clone());
    }
    let _ = events.tx.try_send(process_row(kind, now_ms(), result));
  });
}

// Only explicitly public summaries are displayable. Never read raw reasoning text.
fn public_activity(value: &Value) -> bool {
  if matches!(field(value, &["role"]), Some("user" | "tool" | "function"))
    || value.get("user_type").and_then(Value::as_i64) == Some(1) {
    return false;
  }
  match field(value, &["type", "block_type"]) {
    Some("thinking" | "reasoning") => phase(ReplyActivityKind::Thinking, ""),
    Some("reasoning_summary" | "thinking_summary") => {
      if let Some(text) = field(value, &["text"]) {
        phase(ReplyActivityKind::Summary, text);
      }
    }
    Some(kind @ ("tool_use" | "tool_call" | "tool_result")) => native(kind, value),
    _ => return activity_container(value),
  }
  false
}

fn activity_container(value: &Value) -> bool {
  let mut tool_block = false;
  for kind in ["tool_call", "tool_use", "tool_result"] {
    if let Some(tool) = value.get(kind).filter(|v| v.is_object()) {
      native(kind, tool);
      tool_block = true;
    }
  }
  if tool_block {
    return false;
  }
  if let Some(text) = field(value, &["reasoning_summary", "thinking_summary"]) {
    phase(ReplyActivityKind::Summary, text);
  }
  if let Some(calls) = value.get("tool_calls").and_then(Value::as_array) {
    for call in calls {
      native("tool_call", call);
    }
  }
  true
}

pub(crate) fn muse(event: &str, payload: &Value) {
  match event {
    "agent.status" => {
      if matches!(field(payload, &["activity_code", "status", "state", "phase", "activity"]), Some("thinking" | "reasoning")) {
        phase(ReplyActivityKind::Thinking, "");
      }
    }
    "message.assistant" | "delta.message_done" => {
      if !public_activity(payload) { return; }
      for block in payload.get("content").and_then(Value::as_array).into_iter().flatten() {
        public_activity(block);
      }
    }
    "reasoning.summary" | "thinking.summary" => {
      if let Some(text) = field(payload, &["summary", "text"]) {
        phase(ReplyActivityKind::Summary, text);
      }
    }
    _ => {}
  }
}

pub(crate) fn xiaodou(event: &str, raw: &str) {
  if !matches!(
    event,
    "SSE_LOADING_STATE"
      | "SSE_THINKING_SUMMARY"
      | "SSE_REASONING_SUMMARY"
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
  if matches!(event, "SSE_THINKING_SUMMARY" | "SSE_REASONING_SUMMARY") {
    if let Some(text) = field(v.get("data").unwrap_or(&v), &["summary", "text"]) {
      phase(ReplyActivityKind::Summary, text);
    }
    return;
  }
  if event.starts_with("SSE_TOOL_") {
    native(event, v.get("data").unwrap_or(&v));
    return;
  }
  if event == "SSE_LOADING_STATE" {
    let state = v.get("loading_state").or_else(|| v.get("data")).unwrap_or(&v);
    if matches!(field(state, &["type", "status", "state", "phase"]), Some("thinking" | "reasoning")) {
      phase(ReplyActivityKind::Thinking, "");
    }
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
    if !public_activity(entry) { continue; }
    let blocks = entry
      .get("content_block")
      .and_then(Value::as_array)
      .into_iter()
      .flatten();
    if let Some(content) = entry.get("content").filter(|v| v.is_object()) {
      public_activity(content);
    }
    for block in blocks {
      if !public_activity(block) { continue; }
      if let Some(content) = block.get("content").filter(|v| v.is_object()) {
        public_activity(content);
      }
    }
  }
}

// A stop invalidates the turn version, so no later tool result can close these rows.
pub(super) fn stop_pending(rows: &mut [ToolActivity], stopped_at: u64) {
  close_pending(rows, stopped_at, "rejected", "已手动停止接力");
}

pub(super) fn prepare_retry(rows: &mut Vec<ToolActivity>, now: u64) {
  close_pending(rows, now, "failed", "上次执行未返回结果");
  let Some(last) = rows.last() else { return };
  // Interrupted turns can lack a terminal event. Mark the boundary without inventing a duration.
  if !rows.iter().any(|row| row.run_id == last.run_id && row.kind == Some(ReplyActivityKind::Turn)) {
    let mut boundary = process_row(ReplyActivityKind::Turn, last.started_at_ms, String::new());
    boundary.run_id = last.run_id.clone();
    boundary.ended_at_ms = None;
    rows.push(boundary);
  }
}

fn close_pending(rows: &mut [ToolActivity], stopped_at: u64, status: &str, reason: &str) {
  for row in rows {
    if row.kind.is_none() && row.ended_at_ms.is_none() && matches!(row.status.as_str(), "waiting" | "running") {
      row.executing = false;
      row.status = status.into();
      row.result = reason.into();
      row.ended_at_ms = Some(stopped_at);
    }
  }
}

fn merge(rows: &mut Vec<ToolActivity>, mut next: ToolActivity) -> Option<&ToolActivity> {
  // This is a bounded preview on the legacy message, not an execution log.
  const MAX_RUNS: usize = 3;
  if !rows.iter().any(|row| row.run_id == next.run_id) {
    let mut recent = Vec::new();
    for row in rows.iter().rev() {
      if !recent.contains(&row.run_id) {
        recent.push(row.run_id.clone());
        if recent.len() == MAX_RUNS - 1 { break; }
      }
    }
    rows.retain(|row| recent.contains(&row.run_id));
  }
  if next.kind.is_some() {
    if let Some(i) = rows.iter().position(|r| r.run_id == next.run_id && r.kind == next.kind) {
      let old = &mut rows[i];
      if old.result == next.result {
        return None;
      }
      old.result = next.result;
      return Some(old);
    }
    rows.push(next);
    return rows.last();
  }
  let terminal = matches!(next.status.as_str(), "done" | "failed" | "rejected");
  let existing = rows.iter().rposition(|r| {
    if r.kind.is_some() || r.run_id != next.run_id { return false; }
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
    if rows.iter().filter(|r| r.kind.is_none() && r.run_id == next.run_id).count() >= 100 {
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
      let start = now_ms();
      let run_id = uuid::Uuid::new_v4().to_string();
      let (tx, mut rx) = mpsc::channel(128);
      // Drain independently: a tool can yield with a manager lock held.
      let consume = async {
        // Drain ready events without delaying approvals or waiting for a timer.
        let mut batch = Vec::new();
        while rx.recv_many(&mut batch, 32).await > 0 {
          mgr.record_activity(&app, group.as_deref(), version, &id, &run_id, batch.drain(..)).await;
        }
      };
      let (output, ()) = tokio::join!(async move { EVENTS.scope(tx.into(), turn).await }, consume);
      let timing = process_row(ReplyActivityKind::Turn, start, String::new());
      mgr.record_activity(&app, group.as_deref(), version, &id, &run_id, [timing]).await;
      output
    }
  }

  async fn record_activity(
    &self,
    app: &AppHandle,
    group: Option<&str>,
    version: Option<u64>,
    id: &str,
    run_id: &str,
    events: impl IntoIterator<Item = ToolActivity>,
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
      let mut changed = false;
      for mut event in events {
        if event.kind == Some(ReplyActivityKind::Turn)
          && !matches!(msg.status, GroupReplyStatus::Done | GroupReplyStatus::Error) {
          continue;
        }
        event.run_id = Some(run_id.to_owned());
        let Some(row) = merge(&mut msg.tool_activity, event) else { continue };
        changed = true;
        if row.kind.is_none() {
          crate::runtime_status::tool(if group.is_some() { "group" } else { "direct" }, &row.name, &row.status);
        }
      }
      if !changed { return; }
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
  fn retries_get_their_own_budget_and_evict_whole_runs() {
    let mut rows = Vec::new();
    for run in ["a", "b", "c", "d"] {
      let mut event = process_row(ReplyActivityKind::Turn, 1, String::new());
      event.run_id = Some(run.into());
      merge(&mut rows, event.clone()).unwrap();
      event.kind = None;
      for i in 0..101 {
        event.id = i.to_string();
        assert_eq!(merge(&mut rows, event.clone()).is_some(), i < 100);
      }
    }
    assert_eq!(rows.len(), 303);
    assert_eq!(rows[0].run_id.as_deref(), Some("b"));
    assert_eq!(rows.last().unwrap().run_id.as_deref(), Some("d"));
  }

  #[test]
  fn reused_call_ids_and_summaries_are_scoped_to_a_run() {
    let mut rows = Vec::new();
    for run in ["first", "second"] {
      let mut summary = process_row(ReplyActivityKind::Summary, 1, run.into());
      summary.run_id = Some(run.into());
      merge(&mut rows, summary.clone()).unwrap();
      for status in ["running", "done"] {
        let event = ToolActivity {
          kind: None, id: "call_0".into(), name: "search".into(), status: status.into(),
          ended_at_ms: None, ..summary.clone()
        };
        merge(&mut rows, event).unwrap();
      }
    }
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0].result, "first");
    assert_eq!(rows[2].result, "second");
    assert_eq!(rows[1].status, "done");
    assert_eq!(rows[3].status, "done");
    let mut legacy = serde_json::to_value(&rows[0]).unwrap();
    legacy.as_object_mut().unwrap().remove("runId");
    assert_eq!(serde_json::from_value::<ToolActivity>(legacy).unwrap().run_id, None);
  }

  #[test]
  fn retry_closes_interrupted_activity_once_without_fabricating_turn_duration() {
    let mut rows = Vec::new();
    prepare_retry(&mut rows, 10);
    assert!(rows.is_empty());
    for status in ["running", "waiting"] {
      rows.push(ToolActivity {
        run_id: Some("old".into()), kind: None, status: status.into(), executing: true,
        ended_at_ms: None, ..process_row(ReplyActivityKind::Thinking, 5, String::new())
      });
    }
    prepare_retry(&mut rows, 10);
    prepare_retry(&mut rows, 20);
    assert_eq!(rows.len(), 3);
    assert!(rows[..2].iter().all(|r| !r.executing && r.status == "failed" && r.ended_at_ms == Some(10)));
    assert_eq!(rows[2].kind, Some(ReplyActivityKind::Turn));
    assert_eq!(rows[2].run_id.as_deref(), Some("old"));
    assert_eq!(rows[2].ended_at_ms, None);
  }

  #[test]
  fn stop_closes_active_tools_and_preserves_completed_rows() {
    let mut rows = vec![process_row(ReplyActivityKind::Turn, 5, String::new())];
    let completed = rows[0].clone();
    for status in ["waiting", "running", "done"] {
      rows.push(ToolActivity {
        kind: None, status: status.into(), executing: status == "running",
        ended_at_ms: (status == "done").then_some(8), ..completed.clone()
      });
    }
    stop_pending(&mut rows, 10);
    assert_eq!(rows[0], completed);
    assert!(rows[1..3].iter().all(|row| !row.executing && row.status == "rejected" && row.ended_at_ms == Some(10)));
    assert_eq!(rows[3].ended_at_ms, Some(8));
    assert_eq!(rows[3].status, "done");
  }

  #[tokio::test]
  async fn explicit_process_blocks_are_distinct_from_calls_and_private_text() {
    let (tx, mut rx) = mpsc::channel(12);
    EVENTS.scope(tx.into(), async {
      xiaodou("SSE_LOADING_STATE", r#"{"state":"thinking","text":"private"}"#);
      xiaodou("SSE_REPLY_UPDATE", r#"{"patch_op":[{"patch_value":{"content_block":[{"content":{"tool_calls":[{"id":"s","function":{"name":"search"}}]}}]}}]}"#);
      muse("message.assistant", &json!({"content":[
        {"type":"thinking","text":"private"},
        {"type":"reasoning_summary","text":"public"},
        {"type":"tool_result","tool_use_id":"s","output":"secret"}
      ]}));
    }).await;
    let mut rows = vec![];
    while let Ok(e) = rx.try_recv() { let _ = merge(&mut rows, e); }
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].kind, Some(ReplyActivityKind::Thinking));
    assert_eq!(rows[1].name, "search");
    assert_eq!(rows[1].status, "done");
    assert_eq!(rows[2].result, "public");
    let stored = serde_json::to_string(&rows).unwrap();
    assert!(!stored.contains("private") && !stored.contains("secret"));
    assert_eq!(serde_json::from_str::<Vec<ToolActivity>>(&stored).unwrap(), rows);
  }

  #[tokio::test]
  async fn repeated_thinking_and_untrusted_results_never_replace_tool_events() {
    let (tx, mut rx) = mpsc::channel(8);
    EVENTS.scope(tx.into(), async {
      for _ in 0..150 {
        xiaodou("SSE_LOADING_STATE", r#"{"state":"thinking"}"#);
      }
      xiaodou("SSE_TOOL_RESULT", r#"{"tool_call_id":"s","content":{"reasoning_summary":"secret","tool_calls":[{"id":"fake","name":"fake"}]}}"#);
      xiaodou("FULL_MSG_NOTIFY", r#"{"content_block":[{"type":"tool_result","tool_use_id":"t","content":{"thinking_summary":"secret"}},{"type":"thinking","content":{"reasoning_summary":"secret"}}]}"#);
      muse("message.assistant", &json!({"content":[{"type":"tool_result","tool_use_id":"e","is_error":true,"reasoning_summary":"secret"}]}));
    }).await;
    let mut rows = vec![];
    while let Ok(e) = rx.try_recv() { rows.push(e); }
    assert_eq!(rows.len(), 4);
    assert_eq!(rows.last().unwrap().status, "failed");
    assert!(!serde_json::to_string(&rows).unwrap().contains("secret"));
  }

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
      .scope(tx.into(), async {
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
      EVENTS.scope(tx.into(),async{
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
      .scope(tx.into(), async {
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
