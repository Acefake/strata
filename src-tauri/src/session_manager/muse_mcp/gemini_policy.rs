use super::gemini::Kind;
use super::*;
use rusqlite::{params, Connection, TransactionBehavior};

#[derive(Default, Deserialize, Serialize, PartialEq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Policy {
  pub group_id: Option<String>,
  pub shared_context: String,
  pub daily_limits: HashMap<String, Limits>,
}

#[derive(Default, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Limits {
  image: Option<u32>,
  video: Option<u32>,
}

impl Policy {
  pub async fn members(&self, mgr: &SessionManager) -> Result<Option<Vec<AccountKey>>> {
    let Some(id) = &self.group_id else { return Ok(None) };
    let locked = mgr.inner.lock().await;
    let group = locked
      .store
      .group_chats
      .iter()
      .find(|g| &g.id == id)
      .ok_or("knowledge_group_missing")?;
    Ok(Some(group.members.clone()))
  }

  pub fn load(dir: &Path) -> Result<Self> {
    match fs::read(dir.join("gemini-policy.json")) {
      Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "invalid_gemini_policy"),
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
      Err(_) => Err("gemini_policy_unreadable"),
    }
  }

  pub fn prompt(&self, store: &crate::storage::AccountsStoreFile, prompt: String) -> Result<String> {
    if prompt.trim().is_empty() {
      return Err("invalid_arguments");
    }
    let mut parts = vec![self.shared_context.trim().to_owned()];
    if let Some(id) = &self.group_id {
      let group = store
        .group_chats
        .iter()
        .find(|g| &g.id == id)
        .ok_or("knowledge_group_missing")?;
      parts.push(group.shared_context.trim().to_owned());
      for skill in group
        .shared_skills
        .iter()
        .filter(|s| s.enabled && !s.content.trim().is_empty())
      {
        parts.push(format!("{}\n{}", skill.name, skill.content));
      }
    }
    parts.retain(|s| !s.is_empty());
    if parts.is_empty() {
      return Ok(prompt);
    }
    Ok(format!(
      "共享参考资料：\n{}\n\n本次生成要求：\n{}",
      parts.join("\n\n"),
      prompt
    ))
  }

  pub fn limit(&self, id: &str, kind: Kind) -> Option<u32> {
    let limits = self.daily_limits.get(id)?;
    match kind {
      Kind::Image => limits.image,
      Kind::Video => limits.video,
    }
  }
}

// Counts local submissions only. A reservation survives process loss or ambiguous replies.
#[derive(Default)]
pub(super) struct Usage {
  pub used: HashMap<(String, String), u32>,
  pub day: u64,
}

fn label(kind: Kind) -> &'static str {
  match kind {
    Kind::Image => "image",
    Kind::Video => "video",
  }
}

fn db(dir: &Path) -> rusqlite::Result<Connection> {
  let conn = Connection::open(dir.join("gemini-usage.sqlite3"))?;
  conn.execute_batch(
    "CREATE TABLE IF NOT EXISTS usage(day INTEGER, account TEXT, kind TEXT, used INTEGER NOT NULL,
    PRIMARY KEY(day,account,kind))",
  )?;
  Ok(conn)
}

impl Usage {
  pub fn load(dir: &Path) -> rusqlite::Result<Self> {
    let day = now_ms() / 86_400_000;
    let conn = db(dir)?;
    let mut query = conn.prepare("SELECT account,kind,used FROM usage WHERE day=?")?;
    let used = query
      .query_map([day], |r| Ok(((r.get(0)?, r.get(1)?), r.get(2)?)))?
      .collect::<rusqlite::Result<_>>()?;
    Ok(Self { used, day })
  }

  pub fn count(&self, id: &str, kind: Kind) -> u32 {
    self.used.get(&(id.into(), label(kind).into())).copied().unwrap_or(0)
  }

  pub fn report(&self, policy: &Policy, id: &str, kind: Kind) -> Value {
    let used = self.count(id, kind);
    let limit = policy.limit(id, kind);
    json!({"used":used,"limit":limit,"remaining":limit.map(|n| n.saturating_sub(used))})
  }

  pub fn reserve(dir: &Path, id: &str, kind: Kind, limit: Option<u32>) -> rusqlite::Result<Option<u64>> {
    let mut conn = db(dir)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let day = now_ms() / 86_400_000;
    tx.execute("DELETE FROM usage WHERE day < ?", [day.saturating_sub(1)])?;
    tx.execute(
      "INSERT OR IGNORE INTO usage VALUES (?,?,?,0)",
      params![day, id, label(kind)],
    )?;
    let changed = tx.execute(
      "UPDATE usage SET used=used+1 WHERE day=? AND account=? AND kind=? AND used < ?",
      params![day, id, label(kind), limit.unwrap_or(u32::MAX)],
    )?;
    tx.commit()?;
    Ok((changed == 1).then_some(day))
  }

  pub fn release(dir: &Path, id: &str, kind: Kind, day: u64) -> rusqlite::Result<()> {
    db(dir)?.execute(
      "UPDATE usage SET used=used-1 WHERE day=? AND account=? AND kind=? AND used>0",
      params![day, id, label(kind)],
    )?;
    Ok(())
  }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
  previous: Policy,
  next: Policy,
}

pub(crate) async fn settings(mgr: &SessionManager, update: Option<Value>) -> Result<Value> {
  let mut data = local_settings(mgr, update).await?;
  if let Some(service) = mgr.local_mcp.gemini_service() {
    service.settings_quotas(mgr, &mut data).await;
  }
  Ok(data)
}

async fn local_settings(mgr: &SessionManager, update: Option<Value>) -> Result<Value> {
  let locked = mgr.inner.lock().await;
  let dir = &locked.app_data_dir;
  let store = &locked.store;
  let mut policy = Policy::load(dir)?;
  let usage = Usage::load(dir).map_err(|_| "quota_storage_failed")?;
  let mut keys = Vec::new();
  let mut accounts = Vec::new();
  for a in &store.accounts {
    let key = AccountKey {
      provider_id: a.provider_id.clone(),
      uuid: a.uuid.clone(),
    };
    if !super::gemini::matches_account(store, &key) {
      continue;
    }
    accounts.push(json!({"id":key.uuid,"name":a.alias,"auth":a.auth_state,
      "image":usage.count(&key.uuid,Kind::Image),"video":usage.count(&key.uuid,Kind::Video)}));
    keys.push(key);
  }
  let groups = store
    .group_chats
    .iter()
    .map(|g| {
      let members = keys
        .iter()
        .filter(|k| g.members.contains(k))
        .map(|k| &k.uuid)
        .collect::<Vec<_>>();
      json!({"id":g.id,"name":g.name,"members":members,
      "skills":g.shared_skills.iter().filter(|s|s.enabled && !s.content.trim().is_empty()).count()})
    })
    .collect::<Vec<_>>();
  if let Some(value) = update {
    let Update { previous, mut next } = serde_json::from_value(value).map_err(|_| "invalid_gemini_policy")?;
    if previous != policy {
      return Err("policy_changed");
    }
    if next.group_id.as_ref().is_some_and(|id| {
      !store
        .group_chats
        .iter()
        .any(|g| &g.id == id && keys.iter().any(|k| g.members.contains(k)))
    }) {
      return Err("no_knowledge_member");
    }
    if next.prompt(store, "x".into())?.chars().count() > 32000 {
      return Err("knowledge_too_long");
    }
    for key in &keys {
      if let Some(limits) = next.daily_limits.remove(&key.uuid) {
        policy.daily_limits.insert(key.uuid.clone(), limits);
      }
    }
    policy.group_id = next.group_id;
    policy.shared_context = next.shared_context;
    let path = dir.join("gemini-policy.json");
    write_config(&path, &policy, !path.exists()).map_err(|_| "policy_write_failed")?;
  }
  Ok(json!({"policy":policy,"accounts":accounts,"groups":groups,"resetAt":(usage.day+1)*86400000}))
}

#[cfg(test)]
mod settings_tests {
  use super::*;
  #[tokio::test]
  async fn settings_roundtrip_and_conflict() {
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let mgr = SessionManager::new(dir.clone());
    let old = settings(&mgr, None).await.unwrap();
    let update = json!({"previous":old["policy"],"next":{"sharedContext":"abc"}});
    let saved = settings(&mgr, Some(update.clone())).await.unwrap();
    assert_eq!(saved["policy"]["sharedContext"], "abc");
    assert_eq!(settings(&mgr, None).await.unwrap(), saved);
    assert_eq!(settings(&mgr, Some(update)).await.unwrap_err(), "policy_changed");
    let invalid = json!({"previous":saved["policy"],"next":{"groupId":"missing"}});
    assert_eq!(settings(&mgr, Some(invalid)).await.unwrap_err(), "no_knowledge_member");
    drop(mgr);
    fs::remove_dir_all(dir).unwrap();
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn shared_knowledge_only_includes_enabled_material() {
    let mut store = crate::storage::AccountsStoreFile::default();
    let policy = Policy {
      group_id: Some("g".into()),
      shared_context: "base".into(),
      ..Default::default()
    };
    assert_eq!(
      policy.prompt(&store, "test".into()).unwrap_err(),
      "knowledge_group_missing"
    );
    store.group_chats.push(serde_json::from_value(json!({"id":"g","name":"group","sharedContext":"context",
      "sharedSkills":[{"id":"1","name":"skill","content":"included"},{"id":"2","name":"off","content":"hidden","enabled":false}]})).unwrap());
    let prompt = policy.prompt(&store, "test".into()).unwrap();
    assert!(["base", "context", "included", "test"]
      .iter()
      .all(|s| prompt.contains(s)));
    assert!(!prompt.contains("hidden"));
    assert_eq!(Policy::default().prompt(&store, "test".into()).unwrap(), "test");
  }

  #[test]
  fn reservations_are_durable_and_separate() {
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let day = Usage::reserve(&dir, "a", Kind::Image, Some(1)).unwrap().unwrap();
    assert!(Usage::reserve(&dir, "a", Kind::Image, Some(1)).unwrap().is_none());
    assert!(Usage::reserve(&dir, "a", Kind::Video, Some(1)).unwrap().is_some());
    Usage::release(&dir, "a", Kind::Image, day).unwrap();
    let u = Usage::load(&dir).unwrap();
    assert_eq!(u.count("a", Kind::Image), 0);
    assert_eq!(u.count("a", Kind::Video), 1);
    fs::remove_dir_all(dir).unwrap();
  }
}
