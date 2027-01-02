#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn gemini_rotation_skips_cooling_accounts() {
    let now = std::time::Instant::now();
    let mut rows: Vec<Candidate> = ["used", "limited", "new"]
      .into_iter()
      .map(|id| {
        let key = AccountKey {
          provider_id: crate::providers::ProviderId::parse("custom-test").unwrap(),
          uuid: id.into(),
        };
        (
          (key, String::new(), crate::storage::AuthState::Unknown),
          Arc::new(Mutex::new(())),
        )
      })
      .collect();
    let pool = HashMap::from([
      (
        "limited".into(),
        Dispatch {
          limited_at: Some(now),
          cooldown_secs: Some(7200),
          ..Default::default()
        },
      ),
      (
        "used".into(),
        Dispatch {
          last_used: Some(now),
          ..Default::default()
        },
      ),
    ]);
    rank_accounts(&mut rows, &pool, &Policy::default(), &Usage::default(), Kind::Image);
    assert_eq!(
      rows.iter().map(|((key, ..), _)| key.uuid.as_str()).collect::<Vec<_>>(),
      ["new", "used"]
    );
  }

  #[test]
  fn gemini_budget_order_and_mode_isolation() {
    let mut rows: Vec<Candidate> = ["a", "b", "c"]
      .into_iter()
      .map(|id| {
        let key = AccountKey {
          provider_id: crate::providers::ProviderId::parse("gemini").unwrap(),
          uuid: id.into(),
        };
        (
          (key, String::new(), crate::storage::AuthState::Authenticated),
          Arc::new(Mutex::new(())),
        )
      })
      .collect();
    let policy: Policy =
      serde_json::from_value(json!({"dailyLimits":{"a":{"image":2},"b":{"image":8},"c":{"image":0}}})).unwrap();
    let mut usage = Usage::default();
    usage.used.insert(("b".into(), "image".into()), 3);
    rank_accounts(&mut rows, &HashMap::new(), &policy, &usage, Kind::Image);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].0 .0.uuid, "b");
    let mut dispatch = Dispatch::default();
    dispatch.gemini_cooldown[Kind::Image as usize] = Some(std::time::Instant::now() + Duration::from_secs(60));
    assert_eq!(dispatch.cooling_for(Kind::Video), 0);
    assert!(dispatch.cooling_for(Kind::Image) > 0);
    usage.used.insert(("b".into(), "image".into()), 7);
    rank_accounts(&mut rows, &HashMap::new(), &policy, &usage, Kind::Image);
    assert_eq!(rows[0].0 .0.uuid, "a");
  }

  #[test]
  fn quota_uses_the_binding_window_and_expires_at_reset() {
    let now = 1_700_000_000_000;
    let quota = Quota::parse(
      &json!({"windows":[
        {"type":2,"used":0.02671357,"reset":1700000010u64},
        {"type":1,"used":0,"reset":1700001000u64}
      ]}),
      now,
    )
    .unwrap();
    assert!((quota.remaining_percent - 97.328643).abs() < 0.00001);
    assert!(quota.fresh(now + 9999));
    assert!(!quota.fresh(now + 10000));
    for windows in [
      json!([]),
      json!([{"type":6,"used":0}]),
      json!([{"type":1,"used":null}]),
      json!([{"type":1,"used":1.2}]),
      json!([{"type":1,"used":0,"reset":1699999999}]),
    ] {
      assert!(Quota::parse(&json!({"windows":windows}), now).is_err());
    }
  }

  #[test]
  fn live_quota_beats_local_counts_and_exhausted_accounts_are_skipped() {
    let mut pool = HashMap::new();
    let mut rows = Vec::new();
    for (id, used) in [
      ("unknown", None),
      ("low", Some(0.9)),
      ("full", Some(1.0)),
      ("high", Some(0.2)),
    ] {
      let quota = used.map(|u| Quota::parse(&json!({"windows":[{"type":2,"used":u}]}), now_ms()).unwrap());
      pool.insert(
        id.to_string(),
        Dispatch {
          quota,
          ..Default::default()
        },
      );
      let key = AccountKey {
        provider_id: crate::providers::ProviderId::parse("gemini").unwrap(),
        uuid: id.to_string(),
      };
      rows.push((
        (key, String::new(), crate::storage::AuthState::Authenticated),
        Arc::new(Mutex::new(())),
      ));
    }
    let mut usage = Usage::default();
    usage.used.insert(("high".into(), "video".into()), 10);
    rank_accounts(&mut rows, &pool, &Policy::default(), &usage, Kind::Video);
    assert_eq!(
      rows.iter().map(|((k, ..), _)| k.uuid.as_str()).collect::<Vec<_>>(),
      ["high", "low", "unknown"]
    );
  }

  #[test]
  fn gemini_opt_in_is_persistent() {
    let home = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&home).unwrap();
    let path = home.join("gemini-mcp.json");
    assert!(desktop_config(&path, &home, "desktop", None).unwrap().is_none());
    assert!(!path.exists());
    let (config, ..) = desktop_config(&path, &home, "desktop", Some(true)).unwrap().unwrap();
    assert!(config.token.len() >= 32);
    assert!(desktop_config(&path, &home, "desktop", Some(false)).unwrap().is_none());
    assert!(desktop_config(&path, &home, "desktop", None).unwrap().is_none());
    assert_eq!(
      desktop_config(&path, &home, "desktop", Some(true))
        .unwrap()
        .unwrap()
        .0
        .token,
      config.token
    );
    fs::remove_dir_all(home).unwrap();
  }

  #[tokio::test]
  async fn gemini_closing_cancels_queue_and_rejects_cross_service_calls() {
    let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&root).unwrap();
    let svc = Service::new_for_test("gemini", &root);
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let _workers = svc.workers.try_acquire_many(4).unwrap();
    assert!(svc
      .call_gemini(mgr.clone(), "muse_generate", json!({"prompt":"x"}))
      .await
      .is_err());
    let queued = svc
      .call_gemini(mgr.clone(), "gemini_generate", json!({"kind":"image","prompt":"x"}))
      .await
      .unwrap();
    svc.close_gemini();
    let result = svc
      .result(Query {
        job_id: queued["jobId"].as_str().unwrap().into(),
        output_dir: ".".into(),
        wait_seconds: Some(3),
      })
      .await
      .unwrap();
    assert_eq!(result["error"], "service_disabled");
    assert_eq!(
      svc
        .call_gemini(mgr.clone(), "gemini_list_accounts", json!({}))
        .await
        .unwrap_err(),
      "service_disabled"
    );
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn gemini_builtin_and_legacy_accounts() {
    use crate::storage::{AccountsStoreFile, CustomProviderRecord};
    let mut store = AccountsStoreFile::default();
    let key = |id| AccountKey {
      provider_id: crate::providers::ProviderId::parse(id).unwrap(),
      uuid: Uuid::new_v4().to_string(),
    };
    assert!(matches_account(&store, &key("gemini")));
    assert!(!matches_account(&store, &key("muse")));
    let old = key("custom-legacy");
    assert!(!matches_account(&store, &old));
    store.custom_providers.push(CustomProviderRecord {
      id: old.provider_id.as_str().into(),
      name: "Old".into(),
      short_name: "Old".into(),
      entry_url: "https://gemini.google.com/".into(),
      allowed_hosts: vec![],
      created_at_ms: 0,
    });
    assert!(matches_account(&store, &old));
    store.custom_providers[0].entry_url = "https://example.org/".into();
    assert!(!matches_account(&store, &old));
  }

  #[test]
  fn gemini_modes_gate_routes_per_account() {
    let task = Modes {
      chat: true,
      task: true,
      agent: false,
      checked_at_ms: now_ms(),
    };
    assert!(task.supports("chat") && task.supports("task"));
    assert!(!task.supports("agent"));
    let agent = Modes {
      task: false,
      agent: true,
      ..task
    };
    assert!(!agent.supports("agent") && !agent.supports("task"));
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let account = |id: &str| AccountKey {
      provider_id: crate::providers::ProviderId::parse("gemini").unwrap(),
      uuid: id.into(),
    };
    let a = preference(&dir, &account("002"));
    let b = preference(&dir, &account("003"));
    write_config(&a, &"task", true).unwrap();
    assert_eq!(saved_mode(&a), "task");
    assert_eq!(saved_mode(&b), "chat");
    fs::remove_file(a).unwrap();
    fs::remove_dir(dir).unwrap();
  }

  #[test]
  fn gemini_modes_cache_roundtrip_and_validation() {
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let id = "cache-test-acct";
    let path = modes_cache_path(&dir, id);
    assert!(load_cached_modes(&path).is_none());

    let valid = Modes {
      chat: true,
      task: true,
      agent: false,
      checked_at_ms: now_ms(),
    };
    write_config(&path, &valid, true).unwrap();
    let loaded = load_cached_modes(&path).unwrap();
    assert!(loaded.chat && loaded.task && !loaded.agent);
    assert_eq!(loaded.checked_at_ms, valid.checked_at_ms);

    clear_cached_modes(&dir, id);
    assert!(!path.exists());
    assert!(load_cached_modes(&path).is_none());

    fs::write(&path, r#"{"chat":false,"task":true,"agent":false,"checkedAtMs":1}"#).unwrap();
    assert!(load_cached_modes(&path).is_none());
    fs::write(&path, r#"not-json"#).unwrap();
    assert!(load_cached_modes(&path).is_none());

    fs::remove_file(&path).unwrap();
    fs::remove_dir(&dir).unwrap();
  }

  #[test]
  fn gemini_arguments_and_origin() {
    assert!(is_gemini("https://gemini.google.com/app"));
    assert!(!is_gemini("https://gemini.google.com.example.org"));
    assert!(!is_gemini("http://gemini.google.com"));
    assert!(!is_gemini("blob:https://gemini.google.com/fake"));
    assert!(serde_json::from_value::<Request>(json!({"prompt":"p"})).is_err());
    assert!(serde_json::from_value::<Request>(json!({"prompt":"p","kind":"audio"})).is_err());
    assert!(
      serde_json::from_value::<Request>(json!({"prompt":"p","kind":"video","referenceImages":["a.png"]})).is_ok()
    );
    assert_eq!(tools()[1]["name"], "gemini_generate");
  }

  #[test]
  fn gemini_rejection_clears_submission_but_poll_errors_do_not() {
    for code in [
      "upload_failed",
      "session_changed_before_send",
      "rate_limited",
      "needs_auth",
      "verification_required",
    ] {
      assert!(clears_submission(code), "{code} should clear submission");
    }
    for code in [
      "poll_rate_limited",
      "poll_needs_auth",
      "poll_verification_required",
      "timeout_uncertain",
      "download_failed",
    ] {
      assert!(!clears_submission(code), "{code} must keep submission");
      assert!(!should_failover(true, code), "{code} must not fail over");
    }
    for code in ["rate_limited", "needs_auth", "verification_required"] {
      assert!(should_failover(false, code), "{code} should fail over once submission cleared");
      assert!(!should_failover(true, code), "submitted turn must never fail over on {code}");
    }
  }
}

use super::gemini_policy::{Policy, Usage};
use super::*;
use crate::platform;
use tauri::Webview;
use url::Url;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Kind {
  Image,
  Video,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
  idempotency_key: Option<String>,
  kind: Kind,
  prompt: String,
  #[serde(default)]
  reference_images: Vec<String>,
}

pub(crate) fn tools() -> Value {
  let mut list = super::tools();
  for (index, (name, description)) in [
    (
      "gemini_list_accounts",
      "列出 Gemini 账号、网页模式 modes（空值未知）、分类型本地预算、冷却和共享知识库适用状态。quota 为 Gemini 5 小时及每周算力剩余百分比，空值表示未知。",
    ),
    (
      "gemini_generate",
      "用 Gemini 网页账号协议生成图片或视频，消耗账号额度。返回 jobId，勿重复提交。",
    ),
    ("gemini_get_result", "通过 jobId 查询并导出本轮生成的文件。"),
  ]
  .iter()
  .enumerate()
  {
    list[index]["name"] = json!(name);
    list[index]["description"] = json!(description);
  }
  list[1]["inputSchema"]["required"] = json!(["prompt", "kind"]);
  list[1]["inputSchema"]["properties"]["kind"] = json!({"type":"string","enum":["image","video"]});
  list
}

fn clears_submission(code: &str) -> bool {
  matches!(
    code,
    "upload_failed"
      | "session_changed_before_send"
      | "rate_limited"
      | "needs_auth"
      | "verification_required"
  )
}

fn should_failover(submitted: bool, code: &str) -> bool {
  !submitted
    && matches!(
      code,
      "needs_auth"
        | "local_budget_exhausted"
        | "session_not_ready"
        | "mode_unavailable"
        | "rate_limited"
        | "account_removed"
        | "verification_required"
    )
}

fn is_gemini(raw: &str) -> bool {
  Url::parse(raw)
    .is_ok_and(|url| url.scheme() == "https" && url.origin().ascii_serialization() == "https://gemini.google.com")
}

pub(super) fn matches_account(store: &crate::storage::AccountsStoreFile, key: &AccountKey) -> bool {
  if key.provider_id.is_gemini() {
    return true;
  }
  key.provider_id.is_custom()
    && store
      .custom_providers
      .iter()
      .any(|p| p.id == key.provider_id.as_str() && is_gemini(&p.entry_url))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Window {
  remaining_percent: f64,
  reset_at_ms: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Quota {
  checked_at_ms: u64,
  five_hour: Option<Window>,
  weekly: Option<Window>,
  remaining_percent: f64,
}

impl Quota {
  fn parse(value: &Value, now: u64) -> Result<Self> {
    let mut quota = Self {
      checked_at_ms: now,
      five_hour: None,
      weekly: None,
      remaining_percent: 100.0,
    };
    for item in value["windows"].as_array().ok_or("usage_unavailable")? {
      let slot = match item["type"].as_u64() {
        Some(1) => &mut quota.five_hour,
        Some(2) => &mut quota.weekly,
        _ => continue,
      };
      let used = item["used"]
        .as_f64()
        .filter(|u| (0.0..=1.0).contains(u))
        .ok_or("invalid_usage")?;
      let reset_at_ms = item["reset"]
        .as_u64()
        .and_then(|t| t.checked_mul(1000))
        .filter(|t| *t > 0);
      if slot.is_some() || reset_at_ms.is_some_and(|t| t <= now) {
        return Err("invalid_usage");
      }
      let remaining_percent = (1.0 - used) * 100.0;
      quota.remaining_percent = quota.remaining_percent.min(remaining_percent);
      *slot = Some(Window {
        remaining_percent,
        reset_at_ms,
      });
    }
    if quota.five_hour.is_none() && quota.weekly.is_none() {
      return Err("usage_unavailable");
    }
    Ok(quota)
  }

  fn fresh(&self, now: u64) -> bool {
    now.saturating_sub(self.checked_at_ms) < 120_000
      && [&self.five_hour, &self.weekly]
        .into_iter()
        .flatten()
        .all(|w| w.reset_at_ms.is_none_or(|t| t > now))
  }
}

impl Dispatch {
  fn current_quota(&self) -> Option<&Quota> {
    self.quota.as_ref().filter(|q| q.fresh(now_ms()))
  }
}

type Candidate = ((AccountKey, String, crate::storage::AuthState), Arc<Mutex<()>>);
fn rank_accounts(
  rows: &mut Vec<Candidate>,
  pool: &HashMap<String, Dispatch>,
  policy: &Policy,
  usage: &Usage,
  kind: Kind,
) {
  rows.retain(|((key, ..), _)| {
    pool
      .get(&key.uuid)
      .is_none_or(|r| r.cooling_for(kind) == 0 && r.current_quota().is_none_or(|q| q.remaining_percent > 0.0))
  });
  rows.retain(|((key, _, auth), _)| {
    !matches!(auth, crate::storage::AuthState::LoggedOut)
      && policy
        .limit(&key.uuid, kind)
        .is_none_or(|n| usage.count(&key.uuid, kind) < n)
  });
  rows.sort_by_key(|((key, ..), _)| {
    let used = usage.count(&key.uuid, kind);
    let remaining = policy.limit(&key.uuid, kind).map(|n| n.saturating_sub(used));
    (
      std::cmp::Reverse(
        pool
          .get(&key.uuid)
          .and_then(Dispatch::current_quota)
          .map(|q| (q.remaining_percent * 1_000_000.0) as u64),
      ),
      std::cmp::Reverse(remaining),
      used,
      pool.get(&key.uuid).and_then(|r| r.last_used),
    )
  });
}

impl Service {
  pub(crate) async fn load_gemini(
    mgr: &SessionManager,
    app: &AppHandle,
    desktop_token: String,
    toggle: Option<bool>,
  ) -> Result<Option<Arc<Self>>> {
    let home = app.path().home_dir().map_err(|_| "无法定位用户目录")?;
    let path = mgr.app_data_dir().await.join("gemini-mcp.json");
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
      Ok(
        desktop_config(&path, &home, &desktop_token, toggle)
          .map_err(|_| "请检查 gemini-mcp.json、专用密钥与工坊目录权限")?
          .map(|(cfg, input, output)| Self::new(cfg, home, input, output, Some(app))),
      )
    })
    .await
    .map_err(|_| "无法初始化 Gemini MCP")?
  }

  pub(crate) fn close_gemini(&self) {
    self.closed.send_replace(true);
  }

  pub(crate) async fn call_gemini(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    name: &str,
    args: Value,
  ) -> Result<Value> {
    if *self.closed.borrow() {
      return Err("service_disabled");
    }
    match name {
      "gemini_list_accounts" if args == json!({}) => {
        let dir = mgr.app_data_dir().await;
        let policy = Policy::load(&dir)?;
        let usage = Usage::load(&dir).map_err(|_| "quota_storage_failed")?;
        let rows = self.gemini_accounts(&mgr).await;
        let eligible = policy.members(&mgr).await?;
        self.refresh_usage(&mgr, &rows).await;
        let pool = self.pool.lock().await;
        let accounts = rows
          .iter()
          .map(|((key, alias, auth), lock)| {
            let row = pool.get(&key.uuid);
            let image_wait = row.map_or(0, |r| r.cooling_for(Kind::Image));
            let video_wait = row.map_or(0, |r| r.cooling_for(Kind::Video));
            json!({
              "accountId":key.uuid, "name":alias, "authState":auth, "busy":lock.try_lock().is_err(),
              "cooldownSeconds":image_wait.max(video_wait),
              "imageCooldownSeconds":image_wait, "videoCooldownSeconds":video_wait,
              "modes":row.and_then(|r|r.modes.as_ref()).filter(|m|m.fresh() && matches!(auth,crate::storage::AuthState::Authenticated)),
              "quota":row.and_then(Dispatch::current_quota),
              "quotaError":row.and_then(|r|r.quota_error.map(|e|e.0)), "knowledgeEligible":eligible.as_ref().is_none_or(|g|g.contains(key)),
              "localBudget":{
                "image":usage.report(&policy,&key.uuid,Kind::Image),
                "video":usage.report(&policy,&key.uuid,Kind::Video)
              },
              "image":row.and_then(|r| r.image), "video":row.and_then(|r| r.video)
            })
          })
          .collect::<Vec<_>>();
        Ok(
          json!({"accounts":accounts,"knowledge":{"groupId":policy.group_id,"sharedContext":!policy.shared_context.trim().is_empty()},"budgetResetAtMs":(usage.day+1)*86400000,"inputRoot":self.input_root,"outputRoot":self.output_root}),
        )
      }
      "gemini_generate" => {
        let Request {
          idempotency_key,
          kind,
          prompt,
          reference_images,
        } = serde_json::from_value(args).map_err(|_| "invalid_arguments")?;
        let policy = Policy::load(&mgr.app_data_dir().await)?;
        let prompt = policy.prompt(&mgr.inner.lock().await.store, prompt)?;
        self
          .start(
            mgr,
            Generate {
              policy,
              idempotency_key,
              prompt,
              reference_images,
            },
            Some(kind),
          )
          .await
      }
      "gemini_get_result" => {
        self
          .result(serde_json::from_value(args).map_err(|_| "invalid_arguments")?)
          .await
      }
      _ => Err("unknown_tool_or_invalid_arguments"),
    }
  }

  pub(crate) async fn settings_quotas(&self, mgr: &SessionManager, data: &mut Value) {
    let rows = self.gemini_accounts(mgr).await;
    self.refresh_usage(mgr, &rows).await;
    let pool = self.pool.lock().await;
    if let Some(accounts) = data["accounts"].as_array_mut() {
      for account in accounts {
        let row = account["id"].as_str().and_then(|id| pool.get(id));
        account["quota"] = json!(row.and_then(Dispatch::current_quota));
      }
    }
  }

  async fn refresh_usage(&self, mgr: &SessionManager, rows: &[Candidate]) {
    let Some(app) = self.app.as_ref() else { return };
    let refresh = stream::iter(rows.iter().cloned()).for_each_concurrent(3, |((key, _, auth), turn)| async move {
      if !matches!(auth, crate::storage::AuthState::Authenticated) || *self.closed.borrow() {
        return;
      }
      let gate = self
        .pool
        .lock()
        .await
        .entry(key.uuid.clone())
        .or_default()
        .quota_lock
        .clone();
      let _gate = gate.lock().await;
      {
        let pool = self.pool.lock().await;
        if pool.get(&key.uuid).is_some_and(|r| {
          r.current_quota().is_some() || r.quota_error.is_some_and(|(_, t)| now_ms().saturating_sub(t) < 30_000)
        }) {
          return;
        }
      }
      let Ok(_turn) = turn.try_lock() else { return };
      let read = async {
        let page = Page::open(mgr, app, &key).await?;
        page.wait(json!({"op":"bootstrap"}), 20, "session_not_ready").await?;
        let (reply, modes) = tokio::join!(page.wait(json!({"op":"usage"}), 12, "usage_timeout"), page.modes());
        if let Ok(ref m) = modes {
          let dir = mgr.app_data_dir().await;
          store_cached_modes(mgr, &dir, &key.uuid, m).await;
        }
        Quota::parse(&reply?, now_ms())
      };
      let result = tokio::time::timeout(Duration::from_secs(35), read)
        .await
        .unwrap_or(Err("usage_timeout"));
      let mut pool = self.pool.lock().await;
      let row = pool.entry(key.uuid).or_default();
      match result {
        Ok(quota) => {
          row.quota = Some(quota);
          row.quota_error = None;
        }
        Err(code) => {
          row.quota = None;
          row.quota_error = Some((code, now_ms()));
        }
      }
    });
    let mut closed = self.closed.subscribe();
    tokio::select! {
      _ = closed.wait_for(|v|*v) => (),
      _ = tokio::time::timeout(Duration::from_secs(38),refresh) => (),
    }
  }

  async fn gemini_accounts(&self, mgr: &SessionManager) -> Vec<Candidate> {
    let mut locked = mgr.inner.lock().await;
    let accounts = locked
      .store
      .accounts
      .iter()
      .filter_map(|a| {
        let key = AccountKey {
          provider_id: a.provider_id.clone(),
          uuid: a.uuid.clone(),
        };
        matches_account(&locked.store, &key).then(|| (key, a.alias.clone(), a.auth_state.clone()))
      })
      .collect::<Vec<_>>();
    accounts
      .into_iter()
      .map(|row| {
        let lock = locked.group_member_locks.entry(row.0.clone()).or_default().clone();
        (row, lock)
      })
      .collect()
  }

  pub(super) async fn generate_gemini(
    &self,
    mgr: &SessionManager,
    job: &Job,
    prompt: &str,
    kind: Kind,
    files: &[DirectUploadAttachment],
    policy: &Policy,
  ) -> Result<Arc<Media>> {
    let dir = mgr.app_data_dir().await;
    let _worker = self.workers.acquire().await.map_err(|_| "closed")?;
    let mut rows = self.gemini_accounts(mgr).await;
    if let Some(members) = policy.members(mgr).await? {
      rows.retain(|((key, ..), _)| members.contains(key));
      if rows.is_empty() {
        return Err("no_knowledge_member");
      }
    }
    self.refresh_usage(mgr, &rows).await;
    let mut reason = "no_available_account";
    while !rows.is_empty() {
      {
        let usage = Usage::load(&dir).map_err(|_| "quota_storage_failed")?;
        if rows.iter().all(|((key, ..), _)| {
          policy
            .limit(&key.uuid, kind)
            .is_some_and(|n| usage.count(&key.uuid, kind) >= n)
        }) {
          return Err("local_budget_exhausted");
        }
        let pool = self.pool.lock().await;
        rank_accounts(&mut rows, &pool, policy, &usage, kind);
      }
      if rows.is_empty() {
        break;
      }
      let (index, _turn, _) = acquire_turn(&rows).await;
      let ((key, ..), _) = rows.remove(index);
      {
        let mut pool = self.pool.lock().await;
        let row = pool.entry(key.uuid.clone()).or_default();
        if row.cooling_for(kind) > 0 || row.current_quota().is_some_and(|q| q.remaining_percent <= 0.0) {
          continue;
        }
        row.last_used = Some(std::time::Instant::now());
      }
      job.state.send_replace(State::Running(Some(key.uuid.clone())));

      let mut cooldown = 60;
      let result = async {
        let page = Page::open(mgr, self.app.as_ref().ok_or("no_app")?, &key).await?;
        if policy.members(mgr).await?.is_some_and(|g| !g.contains(&key)) {
          return Err("knowledge_membership_changed");
        }
        let day = Usage::reserve(&dir, &key.uuid, kind, policy.limit(&key.uuid, kind))
          .map_err(|_| "quota_storage_failed")?
          .ok_or("local_budget_exhausted")?;
        // Once a submission starts the previous balance is no longer authoritative.
        self.pool.lock().await.entry(key.uuid.clone()).or_default().quota = None;
        let result = page.run(self, &key, prompt, kind, files, &job.submitted).await;
        if !job.submitted.load(Ordering::Acquire) || matches!(result, Err("rate_limited")) {
          Usage::release(&dir, &key.uuid, kind, day).map_err(|_| "quota_storage_failed")?;
        }
        cooldown = page.cooldown.load(std::sync::atomic::Ordering::Relaxed).max(60);
        result
      }
      .await;
      let Err(code) = result else { return result };
      reason = code;
      let mut pool = self.pool.lock().await;
      let row = pool.entry(key.uuid).or_default();
      if matches!(code, "rate_limited" | "poll_rate_limited") {
        row.gemini_cooldown[kind as usize] = Some(std::time::Instant::now() + Duration::from_secs(cooldown));
      }
      if code == "mode_unavailable" {
        row.set_mode(kind, false);
      }
      // An evaluation timeout can occur after dispatch. Never fail over once dispatch began.
      if !should_failover(job.submitted.load(Ordering::Acquire), code) {
        return Err(code);
      }
    }
    Err(reason)
  }
}

impl Dispatch {
  fn cooling_for(&self, kind: Kind) -> u64 {
    self.cooling().max(
      self.gemini_cooldown[kind as usize]
        .and_then(|end| end.checked_duration_since(std::time::Instant::now()))
        .map_or(0, |d| d.as_secs().max(1)),
    )
  }

  fn set_mode(&mut self, kind: Kind, enabled: bool) {
    match kind {
      Kind::Image => self.image = Some(enabled),
      Kind::Video => self.video = Some(enabled),
    }
  }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Modes {
  chat: bool,
  task: bool,
  agent: bool,
  checked_at_ms: u64,
}

impl Modes {
  fn fresh(&self) -> bool {
    now_ms().saturating_sub(self.checked_at_ms) < 300_000
  }

  fn supports(&self, mode: &str) -> bool {
    mode == "chat" || (mode == "task" && self.task)
  }
}

pub(crate) async fn drawer_quota(mgr: &SessionManager, app: &AppHandle, uuid: String) -> Result<Value> {
  let key = AccountKey {
    provider_id: crate::providers::ProviderId::parse("gemini").ok_or("invalid_provider")?,
    uuid,
  };
  let turn = {
    let mut locked = mgr.inner.lock().await;
    if !locked.store.accounts.iter().any(|a| a.provider_id == key.provider_id && a.uuid == key.uuid
      && matches!(a.auth_state, crate::storage::AuthState::Authenticated)) {
      return Err("inactive_account");
    }
    locked.group_member_locks.entry(key.clone()).or_default().clone()
  };
  if let Some(service) = mgr.local_mcp.gemini_service() {
    let rows = [((key.clone(), String::new(), crate::storage::AuthState::Authenticated), turn)];
    service.refresh_usage(mgr, &rows).await;
    let pool = service.pool.lock().await;
    return Ok(json!(pool.get(&key.uuid).and_then(Dispatch::current_quota)));
  }
  // Account details are also available when the local MCP server is disabled.
  let _turn = turn.try_lock().map_err(|_| "account_busy")?;
  tokio::time::timeout(Duration::from_secs(35), async {
    let page = Page::open(mgr, app, &key).await?;
    page.wait(json!({"op":"bootstrap"}), 20, "session_not_ready").await?;
    let reply = page.wait(json!({"op":"usage"}), 12, "usage_timeout").await?;
    Ok(json!(Quota::parse(&reply, now_ms())?))
  }).await.map_err(|_| "usage_timeout")?
}

static MODES_CACHE: std::sync::OnceLock<std::sync::Mutex<HashMap<String, Modes>>> =
  std::sync::OnceLock::new();
static MODES_PROBE_LOCKS: std::sync::OnceLock<std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>> =
  std::sync::OnceLock::new();

fn modes_cache_map() -> &'static std::sync::Mutex<HashMap<String, Modes>> {
  MODES_CACHE.get_or_init(Default::default)
}

fn modes_probe_lock(uuid: &str) -> Arc<Mutex<()>> {
  let mut map = MODES_PROBE_LOCKS
    .get_or_init(Default::default)
    .lock()
    .unwrap();
  map.entry(uuid.to_string()).or_default().clone()
}

fn modes_cache_path(dir: &Path, uuid: &str) -> PathBuf {
  dir.join(format!("gemini-modes-cache-{uuid}.json"))
}

fn load_cached_modes(path: &Path) -> Option<Modes> {
  fs::read(path)
    .ok()
    .and_then(|bytes| serde_json::from_slice::<Modes>(&bytes).ok())
    .filter(|modes| modes.chat)
}

async fn read_cached_modes(mgr: &SessionManager, dir: &Path, uuid: &str) -> Option<Modes> {
  if let Some(modes) = modes_cache_map().lock().ok().and_then(|m| m.get(uuid).cloned()) {
    return Some(modes);
  }
  if let Some(service) = mgr.local_mcp.gemini_service() {
    let from_pool = service.pool.lock().await.get(uuid).and_then(|d| d.modes.clone());
    if let Some(modes) = from_pool {
      if let Ok(mut map) = modes_cache_map().lock() {
        map.insert(uuid.to_string(), modes.clone());
      }
      return Some(modes);
    }
  }
  if let Some(modes) = load_cached_modes(&modes_cache_path(dir, uuid)) {
    if let Ok(mut map) = modes_cache_map().lock() {
      map.insert(uuid.to_string(), modes.clone());
    }
    return Some(modes);
  }
  None
}

async fn store_cached_modes(mgr: &SessionManager, dir: &Path, uuid: &str, modes: &Modes) {
  if let Ok(mut map) = modes_cache_map().lock() {
    map.insert(uuid.to_string(), modes.clone());
  }
  if let Some(service) = mgr.local_mcp.gemini_service() {
    service
      .pool
      .lock()
      .await
      .entry(uuid.to_string())
      .or_default()
      .modes = Some(modes.clone());
  }
  let path = modes_cache_path(dir, uuid);
  let _ = write_config(&path, modes, !path.exists());
}

pub(crate) fn clear_cached_modes(dir: &Path, uuid: &str) {
  if let Ok(mut map) = modes_cache_map().lock() {
    map.remove(uuid);
  }
  let _ = fs::remove_file(modes_cache_path(dir, uuid));
}

pub(crate) async fn clear_cached_modes_for_manager(mgr: &SessionManager, dir: &Path, uuid: &str) {
  clear_cached_modes(dir, uuid);
  if let Some(service) = mgr.local_mcp.gemini_service() {
    if let Some(entry) = service.pool.lock().await.get_mut(uuid) {
      entry.modes = None;
    }
  }
}

fn is_view_stale(active_view: Option<(&std::sync::atomic::AtomicU64, u64)>) -> bool {
  active_view.is_some_and(|(atom, id)| atom.load(Ordering::SeqCst) != id)
}

async fn probe_modes(
  mgr: &SessionManager,
  app: &AppHandle,
  key: &AccountKey,
  active_view: Option<(&std::sync::atomic::AtomicU64, u64)>,
) -> Result<Modes> {
  if is_view_stale(active_view) {
    return Err("inactive_account");
  }
  let page = Page::open(mgr, app, key).await?;
  page
    .wait_with_progress(json!({"op":"bootstrap"}), 20, "session_not_ready", None, active_view)
    .await?;
  if is_view_stale(active_view) {
    return Err("inactive_account");
  }
  let data = page
    .wait_with_progress(json!({"op":"modes"}), 10, "modes_timeout", None, active_view)
    .await?;
  Ok(Modes {
    chat: true,
    task: data["task"].as_bool().ok_or("protocol_changed")?,
    agent: data["agent"].as_bool().ok_or("protocol_changed")?,
    checked_at_ms: now_ms(),
  })
}

fn preference(dir: &Path, key: &AccountKey) -> PathBuf {
  dir.join(format!("gemini-protocol-mode-{}.json", key.uuid))
}

fn saved_mode(path: &Path) -> String {
  fs::read(path)
    .ok()
    .and_then(|b| serde_json::from_slice::<String>(&b).ok())
    .filter(|s| s == "task")
    .unwrap_or_else(|| "chat".into())
}

fn resolve_and_persist_mode(
  mgr: &SessionManager,
  key: &AccountKey,
  pref_path: &Path,
  saved: &str,
  modes: &Modes,
  select: Option<&str>,
  cached: bool,
) -> Result<Value> {
  let preferred = select.unwrap_or_else(|| if modes.supports(saved) { saved } else { "chat" });
  if !modes.supports(preferred) {
    return Err("unsupported_mode");
  }
  if preferred != saved {
    let pending = mgr.direct_inflight_cancels.lock().map_err(|_| "account_busy")?;
    if pending
      .keys()
      .any(|(provider, id, _)| provider == &key.provider_id && id == &key.uuid)
    {
      return Err("account_busy");
    }
    write_config(pref_path, &preferred, !pref_path.exists())?;
  }
  Ok(json!({"modes":modes,"preferred":preferred,"cached":cached}))
}

pub(crate) async fn account_modes(
  mgr: &SessionManager,
  app: &AppHandle,
  uuid: String,
  select: Option<String>,
  allow_probe: bool,
  force_refresh: bool,
) -> Result<Value> {
  let key = AccountKey {
    provider_id: crate::providers::ProviderId::parse("gemini").ok_or("invalid_provider")?,
    uuid,
  };
  // Protocol-only accounts need no visible or parked webview.
  let active = || async {
    let locked = mgr.inner.lock().await;
    let slot = locked
      .active_slot
      .as_ref()
      .filter(|s| s.account_key == key && locked.active_group_id.is_none())
      .ok_or("inactive_account")?;
    if !locked
      .store
      .accounts
      .iter()
      .any(|a| a.provider_id == key.provider_id && a.uuid == key.uuid && SessionManager::uses_native_direct_stage(a))
    {
      return Err("inactive_account");
    }
    Ok((
      slot.view_instance_id,
      locked.app_data_dir.clone(),
      preference(&locked.app_data_dir, &key),
    ))
  };
  let (instance, dir, pref_path) = active().await?;
  let saved = saved_mode(&pref_path);
  if !force_refresh {
    if let Some(modes) = read_cached_modes(mgr, &dir, &key.uuid).await {
      return resolve_and_persist_mode(mgr, &key, &pref_path, &saved, &modes, select.as_deref(), true);
    }
    if !allow_probe {
      return Ok(json!({"modes":Value::Null,"preferred":saved,"cached":false}));
    }
  }
  let lock = modes_probe_lock(&key.uuid);
  let _guard = lock.lock().await;
  if active().await?.0 != instance {
    return Err("inactive_account");
  }
  if !force_refresh {
    if let Some(modes) = read_cached_modes(mgr, &dir, &key.uuid).await {
      return resolve_and_persist_mode(mgr, &key, &pref_path, &saved, &modes, select.as_deref(), true);
    }
  }
  let modes = probe_modes(mgr, app, &key, Some((&mgr.active_view_id, instance))).await?;
  store_cached_modes(mgr, &dir, &key.uuid, &modes).await;
  if active().await?.0 != instance {
    return Err("inactive_account");
  }
  resolve_and_persist_mode(mgr, &key, &pref_path, &saved, &modes, select.as_deref(), false)
}

struct Page {
  view: Webview,
  profile: Uuid,
  proxy: Option<Url>,
  nonce: String,
  cooldown: std::sync::atomic::AtomicU64,
}

impl Drop for Page {
  fn drop(&mut self) {
    let _ = self.view.close();
  }
}

struct CachedDirectPage {
  page: Page,
  last_used: std::time::Instant,
}

const DIRECT_PAGE_IDLE_TTL: Duration = Duration::from_secs(600);

fn direct_page_pool() -> &'static tokio::sync::Mutex<HashMap<String, CachedDirectPage>> {
  static POOL: std::sync::OnceLock<tokio::sync::Mutex<HashMap<String, CachedDirectPage>>> =
    std::sync::OnceLock::new();
  POOL.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

// Start navigation while the user composes. Never queue speculative work
// behind a generation, and leave bootstrap validation to the actual send.
pub(crate) async fn warm_direct_page(mgr: &SessionManager, app: &AppHandle, key: &AccountKey) {
  let lock = {
    let mut state = mgr.inner.lock().await;
    if !state.store.accounts.iter().any(|a| a.uuid == key.uuid && a.provider_id == key.provider_id
      && a.lightweight_chat && a.auth_state == crate::storage::AuthState::Authenticated) {
      return;
    }
    state.group_member_locks.entry(key.clone()).or_default().clone()
  };
  let Ok(_guard) = lock.try_lock() else { return };
  if direct_page_pool().lock().await.get(&key.uuid)
    .is_some_and(|entry| entry.last_used.elapsed() < DIRECT_PAGE_IDLE_TTL) {
    return;
  }
  if let Ok(page) = Page::open(mgr, app, key).await {
    Page::put_back_direct(key.uuid.clone(), page).await;
  }
}

pub(crate) async fn evict_direct_page(uuid: &str) {
  let removed = {
    let mut pool = direct_page_pool().lock().await;
    pool.remove(uuid)
  };
  drop(removed);
}

impl Page {
  async fn modes(&self) -> Result<Modes> {
    let data = self.wait(json!({"op":"modes"}), 10, "modes_timeout").await?;
    Ok(Modes {
      chat: true,
      task: data["task"].as_bool().ok_or("protocol_changed")?,
      agent: data["agent"].as_bool().ok_or("protocol_changed")?,
      checked_at_ms: now_ms(),
    })
  }

  async fn open(mgr: &SessionManager, app: &AppHandle, key: &AccountKey) -> Result<Self> {
    let uuid = Uuid::parse_str(&key.uuid).map_err(|_| "invalid_account")?;
    let (dir, proxy) = {
      let locked = mgr.inner.lock().await;
      if !matches_account(&locked.store, key) {
        return Err("account_removed");
      }
      let account = locked
        .store
        .accounts
        .iter()
        .find(|a| a.uuid == key.uuid && a.provider_id == key.provider_id)
        .ok_or("account_removed")?;
      let proxy =
        SessionManager::resolve_account_effective_proxy(&locked.store, account).map_err(|_| "invalid_proxy")?;
      (locked.app_data_dir.join("profiles").join(&key.uuid), proxy)
    };
    let window = app.get_window("main").ok_or("no_window")?;
    let (pos, size) = SessionManager::initial_hidden_child_rect(&window);
    let nonce = Uuid::new_v4().simple().to_string();
    let build = || {
      let builder = tauri::webview::WebviewBuilder::new(
        format!("gemini-job-{nonce}"),
        tauri::WebviewUrl::External("about:blank".parse().unwrap()),
      )
      .focused(false)
      .on_navigation(|u| u.as_str() == "about:blank" || is_gemini(u.as_str()))
      .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
      #[cfg(target_os = "macos")]
      let builder = builder.data_store_identifier(*uuid.as_bytes());
      #[cfg(not(target_os = "macos"))]
      let builder = builder.data_directory(dir.clone());
      builder
    };
    #[cfg(windows)]
    let view = platform::create_windows_account_webview(&window, &dir, pos, size, || {
      platform::with_windows_account_proxy(build(), proxy.as_ref(), &app.config().identifier)
    })
    .await
    .map_err(|_| "page_create_failed")?;
    #[cfg(not(windows))]
    let view = { window.add_child(build(), pos, size).map_err(|_| "page_create_failed")? };
    let page = Self {
      view,
      profile: uuid,
      proxy,
      nonce,
      cooldown: Default::default(),
    };
    page.view.hide().map_err(|_| "page_hide_failed")?;
    platform::verify_desktop_profile_binding(&page.view, uuid, &dir)
      .await
      .map_err(|_| "profile_mismatch")?;
    #[cfg(target_os = "macos")]
    platform::configure_desktop_proxy(&page.view, page.proxy.clone())
      .await
      .map_err(|_| "invalid_proxy")?;
    page
      .view
      .navigate("https://gemini.google.com/app".parse().unwrap())
      .map_err(|_| "navigation_failed")?;
    Ok(page)
  }

  async fn step(&self, action: Value) -> Result<Value> {
    // A lost callback must never replay a file append or a generation request.
    let mut retries = if matches!(
      action["op"].as_str(),
      Some("poll" | "media" | "started" | "usage" | "modes")
    ) {
      3
    } else {
      0
    };
    loop {
      match self.evaluate(&action).await {
        Err("page_unresponsive") if retries > 0 => {
          retries -= 1;
          tokio::time::sleep(Duration::from_millis(350)).await;
        }
        result => return result,
      }
    }
  }

  async fn evaluate(&self, action: &Value) -> Result<Value> {
    let script = include_str!("gemini_protocol.js");
    let js = format!("({})('{}',{})", script, self.nonce, action);
    let value = SessionManager::eval_json_callback(&self.view, &js)
      .await
      .ok_or("page_unresponsive")?;
    match value["error"].as_str() {
      None if value.is_object() => Ok(value),
      Some("auth") => Err("needs_auth"),
      Some("poll_auth") => Err("poll_needs_auth"),
      Some("verify") => Err("verification_required"),
      Some("poll_verify") => Err("poll_verification_required"),
      Some("poll_limit") => Err("poll_rate_limited"),
      Some("limit") => {
        let seconds = value["seconds"].as_u64().unwrap_or(60).clamp(60, 86400);
        self.cooldown.store(seconds, std::sync::atomic::Ordering::Relaxed);
        Err("rate_limited")
      }
      Some("upload") => Err("upload_failed"),
      Some("preflight") => Err("session_changed_before_send"),
      Some("session") => Err("session_changed"),
      Some("download") => Err("download_failed"),
      Some("protocol") => Err("protocol_changed"),
      Some("uncertain") => Err("timeout_uncertain"),
      Some("no_media") => Err("no_generated_media"),
      Some("blocked") => Err("generation_blocked"),
      _ => Err("page_changed"),
    }
  }

  async fn wait(&self, action: Value, seconds: u64, timeout: &'static str) -> Result<Value> {
    self.wait_with_progress(action, seconds, timeout, None, None).await
  }

  async fn wait_with_progress(
    &self,
    mut action: Value,
    seconds: u64,
    timeout: &'static str,
    progress: Option<&tokio::sync::mpsc::UnboundedSender<String>>,
    active_view: Option<(&std::sync::atomic::AtomicU64, u64)>,
  ) -> Result<Value> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    loop {
      if is_view_stale(active_view) {
        return Err("inactive_account");
      }
      // The first navigation can replace about:blank while the probe is executing.
      let value = match self.step(action.clone()).await {
        Err("page_unresponsive") if action["op"] == "bootstrap" => json!({}),
        other => other?,
      };
      if value["ready"] == true {
        return Ok(value);
      }
      if let (Some(tx), Some(text), Some(version)) = (progress, value["partial"].as_str(), value["version"].as_u64()) {
        if version > action["after"].as_u64().unwrap_or(0) {
          action["after"] = json!(version);
          let _ = tx.send(text.to_owned());
        }
      }
      if tokio::time::Instant::now() >= deadline {
        return Err(timeout);
      }
      let interval = if progress.is_some() {
        40
      } else if action["op"] == "bootstrap" {
        80
      } else if seconds > 120 {
        1500
      } else {
        300
      };
      tokio::time::sleep(Duration::from_millis(interval)).await;
    }
  }

  fn rotate_turn_nonce(&mut self) {
    let old = std::mem::replace(&mut self.nonce, Uuid::new_v4().simple().to_string());
    let cleanup = format!("try{{delete window['__strata_{old}']}}catch(_){{}}");
    let _ = self.view.eval(&cleanup);
  }

  async fn resolve_current_proxy(mgr: &SessionManager, key: &AccountKey) -> Result<Option<Url>> {
    let locked = mgr.inner.lock().await;
    if !matches_account(&locked.store, key) {
      return Err("account_removed");
    }
    let account = locked
      .store
      .accounts
      .iter()
      .find(|a| a.uuid == key.uuid && a.provider_id == key.provider_id)
      .ok_or("account_removed")?;
    SessionManager::resolve_account_effective_proxy(&locked.store, account).map_err(|_| "invalid_proxy")
  }

  async fn take_or_open_direct(
    mgr: &SessionManager,
    app: &AppHandle,
    key: &AccountKey,
  ) -> Result<(Self, bool)> {
    let current_proxy = Self::resolve_current_proxy(mgr, key).await?;
    let cached_opt = {
      let mut pool = direct_page_pool().lock().await;
      let now = std::time::Instant::now();
      pool.retain(|_, entry| now.duration_since(entry.last_used) < DIRECT_PAGE_IDLE_TTL);
      pool.remove(&key.uuid)
    };
    if let Some(mut cached) = cached_opt {
      if cached.page.proxy == current_proxy {
        cached.page.rotate_turn_nonce();
        return Ok((cached.page, true));
      }
      drop(cached);
    }
    let page = Self::open(mgr, app, key).await?;
    Ok((page, false))
  }

  async fn put_back_direct(uuid: String, mut page: Self) {
    page.rotate_turn_nonce();
    let replaced = {
      let mut pool = direct_page_pool().lock().await;
      let now = std::time::Instant::now();
      pool.retain(|_, entry| now.duration_since(entry.last_used) < DIRECT_PAGE_IDLE_TTL);
      pool.insert(
        uuid,
        CachedDirectPage {
          page,
          last_used: now,
        },
      )
    };
    drop(replaced);
  }

  async fn generate(
    &self,
    prompt: &str,
    kind: Value,
    files: &[DirectUploadAttachment],
    submitted: &AtomicBool,
    progress: Option<&tokio::sync::mpsc::UnboundedSender<String>>,
    reused: bool,
  ) -> Result<Value> {
    self.wait(json!({"op":"bootstrap"}), if reused { 3 } else { 45 }, "session_not_ready").await?;
    if kind == "task" && !self.modes().await?.task {
      return Err("task_unavailable");
    }
    for file in files {
      if file.data_base64.trim().is_empty() {
        return Err("upload_failed");
      }
      for chunk in file.data_base64.as_bytes().chunks(256 * 1024) {
        self
          .step(json!({"op":"chunk","data":std::str::from_utf8(chunk).unwrap()}))
          .await?;
      }
      self
        .step(json!({"op":"file","name":file.name,"mime":file.mime_type}))
        .await?;
    }
    submitted.store(true, Ordering::Release);
    let dispatch = self
      .step(json!({"op":"protocol","kind":kind,"prompt":prompt,"fileCount":files.len()}))
      .await;
    // Only an explicit rejection before dispatch is safe to retry. A lost callback is ambiguous.
    if matches!(dispatch, Err(code) if clears_submission(code) || code == "session_changed") {
      submitted.store(false, Ordering::Release);
    }
    if matches!(dispatch, Err("page_unresponsive")) {
      if !matches!(self.step(json!({"op":"started"})).await, Ok(v) if v["started"] == true) {
        return Err("timeout_uncertain");
      }
    } else {
      dispatch?;
    }
    let result = self
      .wait_with_progress(json!({"op":"poll"}), 1200, "timeout_uncertain", progress, None)
      .await;
    if let Err(code) = &result {
      if clears_submission(code) {
        submitted.store(false, Ordering::Release);
      }
    }
    result
  }

  async fn run(
    &self,
    service: &Service,
    key: &AccountKey,
    prompt: &str,
    kind: Kind,
    files: &[DirectUploadAttachment],
    submitted: &AtomicBool,
  ) -> Result<Arc<Media>> {
    let result = self.generate(prompt, json!(kind), files, submitted, None, false).await?;
    service
      .pool
      .lock()
      .await
      .entry(key.uuid.clone())
      .or_default()
      .set_mode(kind, true);
    let count = result["count"]
      .as_u64()
      .filter(|n| (1..=8).contains(n))
      .ok_or("invalid_media")?;
    let mut space = service
      .cache
      .clone()
      .try_acquire_many_owned(0)
      .map_err(|_| "cache_full")?;
    let mut media = Vec::new();
    for index in 0..count {
      let bytes = self.download(key, index).await?;
      let (mime, ext) = extension(&bytes)?;
      if mime.starts_with("image/") != matches!(kind, Kind::Image) {
        return Err("invalid_media");
      }
      space.merge(
        service
          .cache
          .clone()
          .try_acquire_many_owned(bytes.len().div_ceil(1024) as u32)
          .map_err(|_| "cache_full")?,
      );
      media.push((ext, bytes));
    }
    Ok(Arc::new(Media {
      files: media,
      _space: space,
    }))
  }

  async fn download(&self, key: &AccountKey, index: u64) -> Result<Vec<u8>> {
    let info = self.step(json!({"op":"media","index":index})).await?;
    let raw = info["url"].as_str().ok_or("invalid_media")?;
    let mut response = protocol_client::fetch_gemini_media(self.proxy.as_ref(), &key.provider_id, &self.view, self.profile, raw)
      .await?;
    protocol_client::read_media_bytes(&mut response, 512 * MIB)
      .await
      .ok_or("download_body_failed")
  }
}

pub(crate) async fn check_session(
  mgr: &SessionManager,
  app: &AppHandle,
  key: &AccountKey,
) -> std::result::Result<(), String> {
  let page = Page::open(mgr, app, key).await?;
  page
    .wait(json!({"op":"bootstrap"}), 45, "请在 Gemini 网页检查登录状态")
    .await?;
  if let Ok(m) = page.modes().await {
    let dir = mgr.app_data_dir().await;
    store_cached_modes(mgr, &dir, &key.uuid, &m).await;
  }
  Ok(())
}

// Share the account lock with MCP so two turns cannot overlap in the same profile.
pub(crate) async fn direct(
  mgr: &SessionManager,
  app: &AppHandle,
  key: &AccountKey,
  prompt: &str,
  files: &[DirectUploadAttachment],
  progress: &tokio::sync::mpsc::UnboundedSender<String>,
) -> protocol_client::ProtocolOutcome<protocol_client::ProtocolReply> {
  use protocol_client::ProtocolOutcome;
  let lock = mgr
    .inner
    .lock()
    .await
    .group_member_locks
    .entry(key.clone())
    .or_default()
    .clone();
  let mode = saved_mode(&preference(&mgr.app_data_dir().await, key));
  let _guard = lock.lock().await;
  let result = async {
    let (mut page, mut reused) = Page::take_or_open_direct(mgr, app, key).await?;
    let kind = if mode == "task" { "task" } else { "text" };
    let mut sent = AtomicBool::new(false);
    let gen_res = match page.generate(prompt, json!(kind), files, &sent, Some(progress), reused).await {
      Err(err)
        if reused
          && !sent.load(Ordering::Acquire)
          && !matches!(err, "rate_limited" | "verification_required") =>
      {
        let _ = err;
        drop(page);
        page = Page::open(mgr, app, key).await?;
        reused = false;
        sent = AtomicBool::new(false);
        page.generate(prompt, json!(kind), files, &sent, Some(progress), reused).await
      }
      other => other,
    };
    let result = gen_res?;
    let text = result["text"].as_str().unwrap_or_default().to_owned();
    let count = result["count"].as_u64().unwrap_or(0);
    if count > 8 {
      return Err("invalid_media");
    }
    // Resolve private image links while this turn's isolated WebView is still alive.
    // The direct chat pipeline saves data URLs in its normal attachment cache.
    let mut media = Vec::new();
    for index in 0..count {
      let bytes = page.download(key, index).await?;
      let (mime, ext) = extension(&bytes)?;
      if !mime.starts_with("image/") || bytes.len() > 15 * MIB {
        return Err("invalid_media");
      }
      media.push(GroupMediaAttachment {
        kind: "image".into(),
        url: format!("data:{mime};base64,{}", STANDARD.encode(&bytes)),
        mime_type: Some(mime.into()),
        name: Some(format!("Gemini-{}.{ext}", index + 1)),
        local_path: None,
        text_preview: None,
        size_bytes: Some(bytes.len() as u64),
        sync_blob_sha256: None,
      });
    }
    if text.trim().is_empty() && media.is_empty() {
      return Err("empty_reply");
    }
    let _ = reused;
    Page::put_back_direct(key.uuid.clone(), page).await;
    Ok(protocol_client::ProtocolReply {
      text,
      media,
      thread_url: None,
    })
  }
  .await;
  match result {
    Ok(reply) => ProtocolOutcome::Ok(reply),
    Err("needs_auth") => ProtocolOutcome::NeedsAuth("请在 Gemini 网页重新登录".into()),
    Err("task_unavailable") => {
      ProtocolOutcome::FallbackWebView("当前账号的任务权限不可用，未发送。请切换到对话模式。".into())
    }
    Err(reason) => ProtocolOutcome::FallbackWebView(format!("Gemini 协议请求失败（{reason}），请检查网页记录后再试")),
  }
}
