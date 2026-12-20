use super::*;
use rusqlite::{params, Connection};
use std::collections::{HashMap, VecDeque};

const MAX_PREVIEW_CHARS: usize = 120;
const DEFAULT_PAGE_LIMIT: usize = 40;
const MAX_PAGE_LIMIT: usize = 120;
const DEFAULT_PAGE_MAX_BYTES: usize = 512 * 1024;
const MAX_DELTA_LOG: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
  pub conversation_id: String,
  pub kind: String, // "group" | "direct" | "direct_topic"
  pub version: u64,
  pub title: String,
  pub last_activity_ms: u64,
  pub preview: String,
  pub total_messages: usize,
  pub live_start: usize,
  pub status: String, // "idle" | "running" | "waiting_approval" | "error"
  #[serde(skip_serializing_if = "Option::is_none")]
  pub last_message_id: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub last_sender_name: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub group_id: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub provider_id: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub account_uuid: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub topic_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummaryList {
  pub version: u64,
  pub summaries: Vec<ConversationSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SequencedMessage {
  pub sequence: usize,
  pub message: GroupChatMessage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationPage {
  pub conversation_id: String,
  pub version: u64,
  pub total_messages: usize,
  pub messages: Vec<SequencedMessage>,
  pub has_older: bool,
  pub has_newer: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub oldest_sequence: Option<usize>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub newest_sequence: Option<usize>,
  pub truncated_by_bytes: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDeltaEvent {
  pub version: u64,
  pub conversation_id: String,
  pub kind: String, // "updated" | "removed"
  #[serde(skip_serializing_if = "Option::is_none")]
  pub summary: Option<ConversationSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDeltaBatch {
  pub version: u64,
  pub reset_required: bool,
  pub events: Vec<ConversationDeltaEvent>,
}

#[derive(Default)]
pub(crate) struct ReadModelIndex {
  version: u64,
  initialized: bool,
  summaries: HashMap<String, ConversationSummary>,
  log: VecDeque<ConversationDeltaEvent>,
}

impl ReadModelIndex {
  pub(crate) fn current_version(&self) -> u64 {
    self.version
  }

  /// Reconcile in-memory conversation summaries against the current store and record compact deltas.
  /// Returns the list of affected conversation IDs (or empty when nothing changed).
  pub(crate) fn sync_from_store(
    &mut self,
    store: &AccountsStoreFile,
    history_starts: &HashMap<String, usize>,
  ) -> Vec<ConversationDeltaEvent> {
    let computed = build_summaries(store, history_starts);
    if !self.initialized {
      self.version = self.version.max(1);
      self.summaries.clear();
      for mut summary in computed {
        summary.version = self.version;
        self.summaries.insert(summary.conversation_id.clone(), summary);
      }
      self.initialized = true;
      return Vec::new();
    }

    let mut next_map: HashMap<String, ConversationSummary> =
      HashMap::with_capacity(computed.len());
    let mut changed = Vec::new();

    for mut summary in computed {
      let id = summary.conversation_id.clone();
      let differs = match self.summaries.get(&id) {
        Some(prev) => !summary_content_eq(prev, &summary),
        None => true,
      };
      if differs {
        self.version += 1;
        summary.version = self.version;
        changed.push(ConversationDeltaEvent {
          version: self.version,
          conversation_id: id.clone(),
          kind: "updated".to_string(),
          summary: Some(summary.clone()),
        });
      } else if let Some(prev) = self.summaries.get(&id) {
        summary.version = prev.version;
      }
      next_map.insert(id, summary);
    }

    for removed_id in self.summaries.keys() {
      if !next_map.contains_key(removed_id) {
        self.version += 1;
        changed.push(ConversationDeltaEvent {
          version: self.version,
          conversation_id: removed_id.clone(),
          kind: "removed".to_string(),
          summary: None,
        });
      }
    }

    self.summaries = next_map;
    for event in &changed {
      if self.log.len() >= MAX_DELTA_LOG {
        self.log.pop_front();
      }
      self.log.push_back(event.clone());
    }
    changed
  }

  pub(crate) fn list_summaries(
    &mut self,
    store: &AccountsStoreFile,
    history_starts: &HashMap<String, usize>,
  ) -> ConversationSummaryList {
    self.sync_from_store(store, history_starts);
    let ordered = build_summaries(store, history_starts)
      .into_iter()
      .map(|mut summary| {
        if let Some(cached) = self.summaries.get(&summary.conversation_id) {
          summary.version = cached.version;
        } else {
          summary.version = self.version;
        }
        summary
      })
      .collect();
    ConversationSummaryList {
      version: self.version,
      summaries: ordered,
    }
  }

  pub(crate) fn deltas_since(&self, after_version: u64) -> ConversationDeltaBatch {
    if !self.initialized || after_version >= self.version {
      return ConversationDeltaBatch {
        version: self.version,
        reset_required: false,
        events: Vec::new(),
      };
    }
    if let Some(first) = self.log.front() {
      if after_version + 1 < first.version {
        return ConversationDeltaBatch {
          version: self.version,
          reset_required: true,
          events: Vec::new(),
        };
      }
    } else if after_version < self.version {
      return ConversationDeltaBatch {
        version: self.version,
        reset_required: true,
        events: Vec::new(),
      };
    }
    let events = self
      .log
      .iter()
      .filter(|event| event.version > after_version)
      .cloned()
      .collect();
    ConversationDeltaBatch {
      version: self.version,
      reset_required: false,
      events,
    }
  }
}

fn summary_content_eq(a: &ConversationSummary, b: &ConversationSummary) -> bool {
  a.conversation_id == b.conversation_id
    && a.kind == b.kind
    && a.title == b.title
    && a.last_activity_ms == b.last_activity_ms
    && a.preview == b.preview
    && a.total_messages == b.total_messages
    && a.live_start == b.live_start
    && a.status == b.status
    && a.last_message_id == b.last_message_id
    && a.last_sender_name == b.last_sender_name
    && a.topic_id == b.topic_id
}

fn truncate_preview(raw: &str) -> String {
  let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
  let mut out = String::new();
  let mut count = 0usize;
  for ch in collapsed.chars() {
    if count >= MAX_PREVIEW_CHARS {
      out.push('…');
      break;
    }
    out.push(ch);
    count += 1;
  }
  out
}

fn derive_status(messages: &[GroupChatMessage]) -> String {
  if messages.iter().any(|m| m.status == GroupReplyStatus::WaitingApproval) {
    return "waiting_approval".to_string();
  }
  if messages.iter().any(|m| {
    matches!(
      m.status,
      GroupReplyStatus::Queued | GroupReplyStatus::Sending | GroupReplyStatus::Streaming
    )
  }) {
    return "running".to_string();
  }
  if messages.last().is_some_and(|m| m.status == GroupReplyStatus::Error) {
    return "error".to_string();
  }
  "idle".to_string()
}

fn derive_preview(messages: &[GroupChatMessage], fallback: String) -> String {
  let Some(last) = messages.last() else {
    return fallback;
  };
  let body = last.content.trim();
  if !body.is_empty() {
    let prefix = if !last.sender_name.trim().is_empty() {
      format!("{}: ", last.sender_name.trim())
    } else if last.role == "user" {
      "我: ".to_string()
    } else {
      String::new()
    };
    return truncate_preview(&format!("{prefix}{body}"));
  }
  if !last.media.is_empty() {
    return format!("[附件 {}]", last.media.len());
  }
  if let Some(err) = last.error.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
    return truncate_preview(err);
  }
  fallback
}

fn resolve_direct_title(store: &AccountsStoreFile, pid: &str, uuid: &str) -> String {
  if let Some(acc) = store
    .accounts
    .iter()
    .find(|a| a.provider_id.as_str() == pid && a.uuid == uuid)
  {
    if !acc.alias.trim().is_empty() {
      return acc.alias.clone();
    }
  }
  if let Some(ext) = store.external_agents.iter().find(|e| e.id == uuid) {
    if !ext.name.trim().is_empty() {
      return ext.name.clone();
    }
  }
  uuid.to_string()
}

fn direct_owner_key(pid: &str, uuid: &str, topic_id: Option<&str>) -> String {
  format!("direct:{pid}:{uuid}:{}", topic_id.unwrap_or_default())
}

pub(crate) fn build_summaries(
  store: &AccountsStoreFile,
  history_starts: &HashMap<String, usize>,
) -> Vec<ConversationSummary> {
  let mut list = Vec::new();
  for group in &store.group_chats {
    let id = format!("group:{}", group.id);
    let live_start = history_starts.get(&id).copied().unwrap_or(0);
    let last = group.messages.last();
    list.push(ConversationSummary {
      conversation_id: id,
      kind: "group".to_string(),
      version: 0,
      title: group.name.clone(),
      last_activity_ms: last.map(|m| m.created_at_ms).unwrap_or(group.created_at_ms),
      preview: derive_preview(&group.messages, format!("{} 位成员", group.members.len())),
      total_messages: live_start + group.messages.len(),
      live_start,
      status: derive_status(&group.messages),
      last_message_id: last.map(|m| m.id.clone()),
      last_sender_name: last.map(|m| m.sender_name.clone()),
      group_id: Some(group.id.clone()),
      provider_id: None,
      account_uuid: None,
      topic_id: None,
    });
  }

  for chat in &store.cue_direct_chats {
    let pid = chat
      .provider_id
      .as_ref()
      .map(|p| p.as_str())
      .unwrap_or("cue");
    let base_title = resolve_direct_title(store, pid, &chat.account_uuid);
    let active_id = direct_owner_key(pid, &chat.account_uuid, chat.active_topic_id.as_deref());
    let live_start = history_starts.get(&active_id).copied().unwrap_or(0);
    let last = chat.messages.last();
    let active_title = chat
      .active_topic_title
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .map(|t| format!("{base_title} · {t}"))
      .unwrap_or_else(|| base_title.clone());
    list.push(ConversationSummary {
      conversation_id: active_id,
      kind: "direct".to_string(),
      version: 0,
      title: active_title,
      last_activity_ms: last.map(|m| m.created_at_ms).unwrap_or(0),
      preview: derive_preview(&chat.messages, String::new()),
      total_messages: live_start + chat.messages.len(),
      live_start,
      status: derive_status(&chat.messages),
      last_message_id: last.map(|m| m.id.clone()),
      last_sender_name: last.map(|m| m.sender_name.clone()),
      group_id: None,
      provider_id: Some(pid.to_string()),
      account_uuid: Some(chat.account_uuid.clone()),
      topic_id: chat.active_topic_id.clone(),
    });

    for topic in &chat.archived_topics {
      let topic_owner = direct_owner_key(pid, &chat.account_uuid, Some(&topic.id));
      let topic_live_start = history_starts.get(&topic_owner).copied().unwrap_or(0);
      let topic_last = topic.messages.last();
      let title = if topic.title.trim().is_empty() {
        base_title.clone()
      } else {
        format!("{base_title} · {}", topic.title.trim())
      };
      list.push(ConversationSummary {
        conversation_id: topic_owner,
        kind: "direct_topic".to_string(),
        version: 0,
        title,
        last_activity_ms: topic_last
          .map(|m| m.created_at_ms)
          .unwrap_or(topic.updated_at_ms),
        preview: derive_preview(&topic.messages, String::new()),
        total_messages: topic_live_start + topic.messages.len(),
        live_start: topic_live_start,
        status: derive_status(&topic.messages),
        last_message_id: topic_last.map(|m| m.id.clone()),
        last_sender_name: topic_last.map(|m| m.sender_name.clone()),
        group_id: None,
        provider_id: Some(pid.to_string()),
        account_uuid: Some(chat.account_uuid.clone()),
        topic_id: Some(topic.id.clone()),
      });
    }
  }
  list
}

fn find_live_messages<'a>(
  store: &'a AccountsStoreFile,
  conversation_id: &str,
) -> Option<&'a [GroupChatMessage]> {
  if let Some(gid) = conversation_id.strip_prefix("group:") {
    return store
      .group_chats
      .iter()
      .find(|g| g.id == gid)
      .map(|g| g.messages.as_slice());
  }
  let rest = conversation_id.strip_prefix("direct:")?;
  let (pid, rest) = rest.split_once(':')?;
  let (uuid, topic_id) = rest.split_once(':')?;
  let chat = store.cue_direct_chats.iter().find(|c| {
    c.provider_id.as_ref().map(|p| p.as_str()).unwrap_or("cue") == pid && c.account_uuid == uuid
  })?;
  if chat.active_topic_id.as_deref().unwrap_or("") == topic_id {
    return Some(chat.messages.as_slice());
  }
  chat
    .archived_topics
    .iter()
    .find(|t| t.id == topic_id)
    .map(|t| t.messages.as_slice())
}

fn estimate_message_bytes(msg: &GroupChatMessage) -> usize {
  let tool_bytes: usize = msg
    .tool_activity
    .iter()
    .map(|t| t.name.len() + t.parameters.len() + t.result.len() + 64)
    .sum();
  let media_bytes: usize = msg
    .media
    .iter()
    .map(|m| {
      m.url.len()
        + m.name.as_deref().map_or(0, str::len)
        + m.text_preview.as_deref().map_or(0, str::len)
        + 64
    })
    .sum();
  msg.content.len()
    + msg.error.as_deref().map_or(0, str::len)
    + msg.sender_name.len()
    + tool_bytes
    + media_bytes
    + 128
}

fn read_cold_range(
  app_data_dir: &Path,
  conversation_id: &str,
  from_inclusive: usize,
  to_exclusive: usize,
) -> Result<Vec<SequencedMessage>, String> {
  if from_inclusive >= to_exclusive {
    return Ok(Vec::new());
  }
  let db_path = app_data_dir.join("accounts.db");
  if !db_path.exists() {
    return Ok(Vec::new());
  }
  let connection = Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    .map_err(|e| e.to_string())?;
  connection
    .busy_timeout(std::time::Duration::from_secs(5))
    .map_err(|e| e.to_string())?;
  let mut stmt = connection
    .prepare_cached(
      "SELECT m.position, m.payload, t.payload FROM messages m
       LEFT JOIN tasks t ON m.owner=t.owner AND m.id=t.id
       WHERE m.owner=?1 AND m.position>=?2 AND m.position<?3
       ORDER BY m.position ASC",
    )
    .map_err(|e| e.to_string())?;
  let rows = stmt
    .query_map(
      params![conversation_id, from_inclusive, to_exclusive],
      |row| {
        Ok((
          row.get::<_, usize>(0)?,
          row.get::<_, String>(1)?,
          row.get::<_, Option<String>>(2)?,
        ))
      },
    )
    .map_err(|e| e.to_string())?;
  let mut out = Vec::new();
  for row in rows {
    let (pos, payload, task) = row.map_err(|e| e.to_string())?;
    let mut msg: GroupChatMessage = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
    msg.task = task
      .as_deref()
      .map(serde_json::from_str)
      .transpose()
      .map_err(|e| e.to_string())?;
    out.push(SequencedMessage {
      sequence: pos,
      message: msg,
    });
  }
  Ok(out)
}

impl SessionManager {
  pub async fn chat_list_summaries(&self) -> ConversationSummaryList {
    let mut locked = self.inner.lock().await;
    let history_starts = locked.storage.history_starts();
    let store = locked.store.clone();
    locked.read_model.list_summaries(&store, &history_starts)
  }

  pub async fn chat_subscribe_deltas(&self, after_version: u64) -> ConversationDeltaBatch {
    let mut locked = self.inner.lock().await;
    let history_starts = locked.storage.history_starts();
    let store = locked.store.clone();
    locked.read_model.sync_from_store(&store, &history_starts);
    locked.read_model.deltas_since(after_version)
  }

  pub async fn chat_read_page(
    &self,
    conversation_id: String,
    before_sequence: Option<usize>,
    after_sequence: Option<usize>,
    limit: Option<usize>,
    max_bytes: Option<usize>,
  ) -> Result<ConversationPage, String> {
    if before_sequence.is_some() && after_sequence.is_some() {
      return Err("beforeSequence 与 afterSequence 不能同时指定".to_string());
    }
    let page_limit = limit.unwrap_or(DEFAULT_PAGE_LIMIT).clamp(1, MAX_PAGE_LIMIT);
    let byte_budget = max_bytes.unwrap_or(DEFAULT_PAGE_MAX_BYTES).max(1024);

    let (app_data_dir, version, live_start, live_messages) = {
      let mut locked = self.inner.lock().await;
      let history_starts = locked.storage.history_starts();
      let store_snapshot = locked.store.clone();
      locked.read_model.sync_from_store(&store_snapshot, &history_starts);
      let version = locked.read_model.current_version();
      let live_start = history_starts.get(&conversation_id).copied().unwrap_or(0);
      let live = find_live_messages(&locked.store, &conversation_id)
        .ok_or_else(|| format!("未找到会话：{conversation_id}"))?
        .to_vec();
      (locked.app_data_dir.clone(), version, live_start, live)
    };

    let total_messages = live_start + live_messages.len();
    if total_messages == 0 {
      return Ok(ConversationPage {
        conversation_id,
        version,
        total_messages: 0,
        messages: Vec::new(),
        has_older: false,
        has_newer: false,
        oldest_sequence: None,
        newest_sequence: None,
        truncated_by_bytes: false,
      });
    }

    let (range_start, range_end, forward) = if let Some(after) = after_sequence {
      let start = (after + 1).min(total_messages);
      let end = (start + page_limit).min(total_messages);
      (start, end, true)
    } else {
      let end = before_sequence.unwrap_or(total_messages).min(total_messages);
      let start = end.saturating_sub(page_limit);
      (start, end, false)
    };

    let mut candidates: Vec<SequencedMessage> = Vec::with_capacity(range_end.saturating_sub(range_start));
    if range_start < live_start {
      let cold_end = range_end.min(live_start);
      let conv_id = conversation_id.clone();
      let cold = tokio::task::spawn_blocking(move || {
        read_cold_range(&app_data_dir, &conv_id, range_start, cold_end)
      })
      .await
      .map_err(|e| format!("读取冷历史失败：{e}"))??;
      candidates.extend(cold);
    }
    if range_end > live_start {
      let hot_start = range_start.max(live_start);
      for seq in hot_start..range_end {
        if let Some(msg) = live_messages.get(seq - live_start) {
          candidates.push(SequencedMessage {
            sequence: seq,
            message: msg.clone(),
          });
        }
      }
    }

    // Apply byte budget: keep at least one message so oversized messages can still be displayed.
    let mut selected = Vec::with_capacity(candidates.len());
    let mut used_bytes = 0usize;
    let mut truncated_by_bytes = false;
    if forward {
      for item in candidates {
        let size = estimate_message_bytes(&item.message);
        if !selected.is_empty() && used_bytes + size > byte_budget {
          truncated_by_bytes = true;
          break;
        }
        used_bytes += size;
        selected.push(item);
      }
    } else {
      for item in candidates.into_iter().rev() {
        let size = estimate_message_bytes(&item.message);
        if !selected.is_empty() && used_bytes + size > byte_budget {
          truncated_by_bytes = true;
          break;
        }
        used_bytes += size;
        selected.push(item);
      }
      selected.reverse();
    }

    let oldest_sequence = selected.first().map(|m| m.sequence);
    let newest_sequence = selected.last().map(|m| m.sequence);
    let has_older = oldest_sequence.is_some_and(|s| s > 0);
    let has_newer = newest_sequence.is_some_and(|s| s + 1 < total_messages);

    Ok(ConversationPage {
      conversation_id,
      version,
      total_messages,
      messages: selected,
      has_older,
      has_newer,
      oldest_sequence,
      newest_sequence,
      truncated_by_bytes,
    })
  }

  /// Export a legacy direct chat topic or group chat as read-only historical turns for migration
  /// into an Agent Workspace session. Preserves original sender identity and timestamps without
  /// fabricating missing tool runs.
  #[cfg(desktop)]
  pub(crate) async fn legacy_conversation_for_migration(
    &self,
    conversation_id: &str,
  ) -> Result<(String, String, Vec<(String, String, u64, String)>), String> {
    let (app_data_dir, title, kind, live_start, live_messages) = {
      let locked = self.inner.lock().await;
      let history_starts = locked.storage.history_starts();
      let summary = build_summaries(&locked.store, &history_starts)
        .into_iter()
        .find(|s| s.conversation_id == conversation_id)
        .ok_or_else(|| format!("未找到要迁移的会话：{conversation_id}"))?;
      let live = find_live_messages(&locked.store, conversation_id)
        .ok_or_else(|| format!("未找到会话消息：{conversation_id}"))?
        .to_vec();
      (
        locked.app_data_dir.clone(),
        summary.title,
        summary.kind,
        summary.live_start,
        live,
      )
    };
    let mut all_msgs = Vec::with_capacity(live_start + live_messages.len());
    if live_start > 0 {
      let conv = conversation_id.to_string();
      let cold = tokio::task::spawn_blocking(move || read_cold_range(&app_data_dir, &conv, 0, live_start))
        .await
        .map_err(|e| format!("读取历史消息失败：{e}"))??;
      all_msgs.extend(cold.into_iter().map(|item| item.message));
    }
    all_msgs.extend(live_messages);

    let rows = all_msgs
      .into_iter()
      .map(|m| {
        let sender = if !m.sender_name.trim().is_empty() {
          m.sender_name
        } else if m.role == "user" {
          "我".to_string()
        } else {
          "AI".to_string()
        };
        (m.role, sender, m.created_at_ms, m.content)
      })
      .collect();
    Ok((title, kind, rows))
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn msg(id: &str, role: &str, sender: &str, content: &str, ts: u64, status: GroupReplyStatus) -> GroupChatMessage {
    GroupChatMessage {
      id: id.to_string(),
      role: role.to_string(),
      sender: None,
      sender_name: sender.to_string(),
      content: content.to_string(),
      created_at_ms: ts,
      status,
      targets: Vec::new(),
      error: None,
      stage_label: None,
      hop_depth: 0,
      auto_routed_channel: None,
      media: Vec::new(),
      pending_approval: None,
      remote_id: None,
      tool_activity: Vec::new(),
      note_actions: Vec::new(),
      reply_to_id: None,
      task: None,
    }
  }

  fn sample_group(id: &str, name: &str, messages: Vec<GroupChatMessage>) -> GroupChatRecord {
    GroupChatRecord {
      id: id.to_string(),
      name: name.to_string(),
      members: Vec::new(),
      created_at_ms: 1000,
      messages,
      shared_context: String::new(),
      shared_skills: Vec::new(),
      member_roles: Vec::new(),
      workflow_mode: GroupWorkflowMode::Parallel,
      max_relay_hops: 2,
      commander: None,
      thread_bindings: Vec::new(),
      cross_member_context: true,
      allow_relay_return: true,
      max_revisits_per_member: 3,
      task_cards: Vec::new(),
      relay_templates: Vec::new(),
      automation: Default::default(),
    }
  }

  #[test]
  fn delta_index_emits_only_changed_conversation_without_other_bodies() {
    let mut store = AccountsStoreFile::default();
    for i in 0..1000 {
      store.group_chats.push(sample_group(
        &format!("g{i}"),
        &format!("Group {i}"),
        vec![msg(&format!("m{i}"), "assistant", "Bot", &format!("secret-body-{i}"), 1000 + i as u64, GroupReplyStatus::Done)],
      ));
    }
    let starts = HashMap::new();
    let mut index = ReadModelIndex::default();
    let initial = index.list_summaries(&store, &starts);
    assert_eq!(initial.summaries.len(), 1000);
    let base_version = initial.version;

    // Update a single foreground conversation among 1000 background groups.
    store.group_chats[0].messages.push(msg(
      "m-new",
      "assistant",
      "Bot",
      "foreground reply update",
      9999,
      GroupReplyStatus::Done,
    ));
    let changed = index.sync_from_store(&store, &starts);
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].conversation_id, "group:g0");
    let batch = index.deltas_since(base_version);
    assert!(!batch.reset_required);
    assert_eq!(batch.events.len(), 1);
    let serialized = serde_json::to_string(&batch).unwrap();
    assert!(serialized.contains("foreground reply update"));
    assert!(!serialized.contains("secret-body-500"));
    assert!(!serialized.contains("secret-body-999"));
  }

  #[test]
  fn page_respects_exclusive_cursors_and_byte_budget() {
    let dir = std::env::temp_dir().join(format!("strata-rm-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let mgr = Arc::new(SessionManager::new(dir.clone()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
      {
        let mut locked = mgr.inner.lock().await;
        let big = "x".repeat(4000);
        let msgs = (0..10)
          .map(|i| msg(&format!("m{i}"), "user", "我", &format!("{i}:{big}"), 100 + i as u64, GroupReplyStatus::Done))
          .collect();
        locked.store.group_chats.push(sample_group("g1", "Big Group", msgs));
        locked.persist().unwrap();
      }
      // Byte budget of 9000 fits 2 messages (~4150 bytes each) from the tail.
      let p1 = mgr
        .chat_read_page("group:g1".into(), None, None, Some(10), Some(9000))
        .await
        .unwrap();
      assert_eq!(p1.total_messages, 10);
      assert!(p1.truncated_by_bytes);
      assert_eq!(p1.messages.len(), 2);
      assert_eq!(p1.oldest_sequence, Some(8));
      assert_eq!(p1.newest_sequence, Some(9));
      assert!(p1.has_older);
      assert!(!p1.has_newer);

      // Backward exclusive cursor before 8 reads 6..8.
      let p2 = mgr
        .chat_read_page("group:g1".into(), Some(8), None, Some(2), None)
        .await
        .unwrap();
      assert_eq!(p2.messages.iter().map(|m| m.sequence).collect::<Vec<_>>(), vec![6, 7]);
      assert!(p2.has_older);
      assert!(p2.has_newer);

      // Forward exclusive cursor after 7 reads 8..10.
      let p3 = mgr
        .chat_read_page("group:g1".into(), None, Some(7), Some(5), None)
        .await
        .unwrap();
      assert_eq!(p3.messages.iter().map(|m| m.sequence).collect::<Vec<_>>(), vec![8, 9]);
      assert!(p3.has_older);
      assert!(!p3.has_newer);
    });
    let _ = std::fs::remove_dir_all(dir);
  }

  #[test]
  fn delta_log_overflow_signals_reset_required() {
    let mut store = AccountsStoreFile::default();
    store.group_chats.push(sample_group("g1", "G", vec![]));
    let starts = HashMap::new();
    let mut index = ReadModelIndex::default();
    let v0 = index.list_summaries(&store, &starts).version;
    for i in 0..(MAX_DELTA_LOG + 20) {
      store.group_chats[0].messages.push(msg(
        &format!("m{i}"),
        "user",
        "我",
        &format!("line {i}"),
        i as u64,
        GroupReplyStatus::Done,
      ));
      index.sync_from_store(&store, &starts);
    }
    let stale = index.deltas_since(v0);
    assert!(stale.reset_required);
    assert!(stale.events.is_empty());

    let recent = index.deltas_since(index.current_version() - 2);
    assert!(!recent.reset_required);
    assert_eq!(recent.events.len(), 2);
  }
}
