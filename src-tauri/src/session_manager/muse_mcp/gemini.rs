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
    rank_accounts(&mut rows, &pool);
    assert_eq!(
      rows.iter().map(|((key, ..), _)| key.uuid.as_str()).collect::<Vec<_>>(),
      ["new", "used"]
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
}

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
      "列出 Gemini 网页账号、忙闲、冷却及最近检测到的能力。",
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

fn is_gemini(raw: &str) -> bool {
  Url::parse(raw)
    .is_ok_and(|url| url.scheme() == "https" && url.origin().ascii_serialization() == "https://gemini.google.com")
}

fn matches_account(store: &crate::storage::AccountsStoreFile, key: &AccountKey) -> bool {
  if key.provider_id.is_gemini() {
    return true;
  }
  key.provider_id.is_custom()
    && store
      .custom_providers
      .iter()
      .any(|p| p.id == key.provider_id.as_str() && is_gemini(&p.entry_url))
}

type Candidate = ((AccountKey, String, crate::storage::AuthState), Arc<Mutex<()>>);
fn rank_accounts(rows: &mut Vec<Candidate>, pool: &HashMap<String, Dispatch>) {
  rows.retain(|((key, ..), _)| pool.get(&key.uuid).is_none_or(|r| r.cooling() == 0));
  rows.sort_by_key(|((key, ..), _)| pool.get(&key.uuid).and_then(|r| r.last_used));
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
        let rows = self.gemini_accounts(&mgr).await;
        let pool = self.pool.lock().await;
        let accounts = rows
          .iter()
          .map(|((key, alias, auth), lock)| {
            let row = pool.get(&key.uuid);
            json!({"accountId":key.uuid,"name":alias,"authState":auth,"busy":lock.try_lock().is_err(),
            "cooldownSeconds":row.map_or(0, Dispatch::cooling),"quota":null,
            "image":row.and_then(|r| r.image),"video":row.and_then(|r| r.video)})
          })
          .collect::<Vec<_>>();
        Ok(json!({"accounts":accounts,"inputRoot":self.input_root,"outputRoot":self.output_root}))
      }
      "gemini_generate" => {
        let Request {
          idempotency_key,
          kind,
          prompt,
          reference_images,
        } = serde_json::from_value(args).map_err(|_| "invalid_arguments")?;
        self
          .start(
            mgr,
            Generate {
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
  ) -> Result<Arc<Media>> {
    let _worker = self.workers.acquire().await.map_err(|_| "closed")?;
    let mut rows = self.gemini_accounts(mgr).await;
    let mut reason = "no_available_account";
    while !rows.is_empty() {
      {
        let pool = self.pool.lock().await;
        rank_accounts(&mut rows, &pool);
      }
      if rows.is_empty() {
        break;
      }
      let (index, _turn, _) = acquire_turn(&rows).await;
      let ((key, ..), _) = rows.remove(index);
      {
        let mut pool = self.pool.lock().await;
        let row = pool.entry(key.uuid.clone()).or_default();
        if row.cooling() > 0 {
          continue;
        }
        row.last_used = Some(std::time::Instant::now());
      }
      job.state.send_replace(State::Running(Some(key.uuid.clone())));

      let mut cooldown = 60;
      let result = async {
        let page = Page::open(mgr, self.app.as_ref().ok_or("no_app")?, &key).await?;
        let result = page.run(self, &key, prompt, kind, files, &job.submitted).await;
        cooldown = page.cooldown.load(std::sync::atomic::Ordering::Relaxed).max(60);
        result
      }
      .await;
      let Err(code) = result else { return result };
      reason = code;
      let mut pool = self.pool.lock().await;
      let row = pool.entry(key.uuid).or_default();
      if code == "rate_limited" {
        row.cooldown_secs = Some(cooldown);
        row.limited_at = Some(std::time::Instant::now());
      }
      if code == "mode_unavailable" {
        row.set_mode(kind, false);
      }
      // An evaluation timeout can occur after dispatch. Never fail over once dispatch began.
      if job.submitted.load(Ordering::Acquire)
        || !matches!(
          code,
          "needs_auth"
            | "session_not_ready"
            | "mode_unavailable"
            | "rate_limited"
            | "account_removed"
            | "verification_required"
        )
      {
        return Err(code);
      }
    }
    Err(reason)
  }
}

impl Dispatch {
  fn set_mode(&mut self, kind: Kind, enabled: bool) {
    match kind {
      Kind::Image => self.image = Some(enabled),
      Kind::Video => self.video = Some(enabled),
    }
  }
}

struct Page {
  view: Webview,
  proxy: Option<Url>,
  nonce: String,
  cooldown: std::sync::atomic::AtomicU64,
}

impl Drop for Page {
  fn drop(&mut self) {
    let _ = self.view.close();
  }
}

impl Page {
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
    let script = include_str!("gemini_protocol.js");
    let js = format!("({})('{}',{})", script, self.nonce, action);
    let value = SessionManager::eval_json_callback(&self.view, &js)
      .await
      .ok_or("page_unresponsive")?;
    match value["error"].as_str() {
      None if value.is_object() => Ok(value),
      Some("auth") => Err("needs_auth"),
      Some("verify") => Err("verification_required"),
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
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    loop {
      // The first navigation can replace about:blank while the probe is executing.
      let value = match self.step(action.clone()).await {
        Err("page_unresponsive") if action["op"] == "bootstrap" => json!({}),
        other => other?,
      };
      if value["ready"] == true {
        return Ok(value);
      }
      if tokio::time::Instant::now() >= deadline {
        return Err(timeout);
      }
      tokio::time::sleep(Duration::from_millis(if seconds > 120 { 1500 } else { 350 })).await;
    }
  }

  async fn generate(
    &self,
    prompt: &str,
    kind: Value,
    files: &[DirectUploadAttachment],
    submitted: &AtomicBool,
  ) -> Result<Value> {
    self.wait(json!({"op":"bootstrap"}), 45, "session_not_ready").await?;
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
    if matches!(dispatch, Err("needs_auth" | "session_changed" | "upload_failed")) {
      submitted.store(false, Ordering::Release);
    }
    dispatch?;
    let result = self.wait(json!({"op":"poll"}), 1200, "timeout_uncertain").await;
    if matches!(result, Err("upload_failed" | "session_changed_before_send")) {
      submitted.store(false, Ordering::Release);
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
    let result = self.generate(prompt, json!(kind), files, submitted).await?;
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
    let mut response = protocol_client::fetch_gemini_media(self.proxy.as_ref(), &key.provider_id, &self.view, raw)
      .await
      .ok_or("download_failed")?;
    protocol_client::read_media_bytes(&mut response, 512 * MIB)
      .await
      .ok_or("download_failed")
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
  Ok(())
}

// Share the account lock with MCP so two turns cannot overlap in the same profile.
pub(crate) async fn direct(
  mgr: &SessionManager,
  app: &AppHandle,
  key: &AccountKey,
  prompt: &str,
  files: &[DirectUploadAttachment],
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
  let _guard = lock.lock().await;
  let result = async {
    let page = Page::open(mgr, app, key).await?;
    let sent = AtomicBool::new(false);
    let result = page.generate(prompt, json!("text"), files, &sent).await?;
    result["text"].as_str().map(str::to_owned).ok_or("empty_reply")
  }
  .await;
  match result {
    Ok(text) => ProtocolOutcome::Ok(protocol_client::ProtocolReply {
      text,
      media: vec![],
      thread_url: None,
    }),
    Err("needs_auth") => ProtocolOutcome::NeedsAuth("请在 Gemini 网页重新登录".into()),
    Err(reason) => ProtocolOutcome::FallbackWebView(format!("Gemini 协议请求失败（{reason}），请检查网页记录后再试")),
  }
}
