use super::SessionManager;
use crate::protocol_client::{self, DirectUploadAttachment, ProtocolOutcome};
use crate::protocol_muse::{self, detect_mime_from_magic};
use crate::storage::{now_ms, AccountKey, GroupMediaAttachment};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
  collections::{HashMap, HashSet},
  fs,
  io::{Read, Write},
  path::{Component, Path, PathBuf},
  sync::Arc,
  time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::sync::{watch, Mutex, OwnedSemaphorePermit, Semaphore};
use uuid::Uuid;

type Result<T> = std::result::Result<T, &'static str>;
const MIB: usize = 1024 * 1024;
const MAX_INPUT: usize = 32 * MIB;
const CACHE_LIMIT: usize = 2048 * MIB;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
  enabled: bool,
  token: String,
  input_root: PathBuf,
  output_root: PathBuf,
}

pub(crate) struct Service {
  config: Config,
  home: PathBuf,
  app: AppHandle,
  jobs: Mutex<HashMap<String, Arc<Job>>>,
  slots: Arc<Semaphore>,
  workers: Semaphore,
  cache: Arc<Semaphore>,
  refresh: Mutex<()>,
  manual_approval: std::sync::Mutex<HashSet<String>>,
}

struct Job {
  state: watch::Sender<State>,
  exported: Mutex<Option<Vec<PathBuf>>>,
}

enum State {
  Queued,
  Running(Option<String>),
  Finished(Option<String>, Result<Arc<Media>>),
}
struct Media {
  files: Vec<(&'static str, Vec<u8>)>,
  _space: OwnedSemaphorePermit,
}

pub(crate) fn tools() -> Value {
  json!([
  {"name":"muse_list_accounts","description":"刷新 Muse 账号额度和重置倒计时，时间单位为秒。","inputSchema":{"type":"object","properties":{},"additionalProperties":false}},
  {"name":"muse_generate","description":"后台生成图片或视频，返回 jobId。参考图位于已配置的输入目录。","inputSchema":{"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string","minLength":1,"maxLength":32000},"referenceImages":{"type":"array","maxItems":8,"items":{"type":"string"}}},"additionalProperties":false}},
  {"name":"muse_get_result","description":"等待任务并导出媒体，未完成可用相同 jobId 继续查询。","inputSchema":{"type":"object","required":["jobId","outputDir"],"properties":{"jobId":{"type":"string"},"outputDir":{"type":"string"},"waitSeconds":{"type":"integer","minimum":0,"maximum":30,"default":15}},"additionalProperties":false}}
  ])
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Generate {
  prompt: String,
  #[serde(default)]
  reference_images: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Query {
  job_id: String,
  output_dir: String,
  wait_seconds: Option<u64>,
}

fn reject_link(path: &Path) -> Result<()> {
  let meta = path.symlink_metadata().map_err(|_| "path_unavailable")?;
  if meta.is_symlink() {
    return Err("path_denied");
  }
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    if meta.file_attributes() & 0x400 != 0 {
      return Err("path_denied");
    }
  }
  Ok(())
}

fn scoped_path(home: &Path, root: &Path, raw: &str, dir: bool) -> Result<PathBuf> {
  let path = raw
    .strip_prefix("~/")
    .map(|s| home.join(s))
    .unwrap_or_else(|| PathBuf::from(raw));
  if !path.is_absolute()
    || !root.is_absolute()
    || path.components().any(|c| matches!(c, Component::ParentDir))
  {
    return Err("path_denied");
  }
  #[cfg(windows)]
  if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
  {
    return Err("path_denied");
  }
  let relative = path.strip_prefix(root).map_err(|_| "path_denied")?;
  for ancestor in root.ancestors() {
    reject_link(ancestor)?;
  }
  let base = root.canonicalize().map_err(|_| "root_unavailable")?;
  let mut current = root.to_owned();
  for part in relative.components() {
    let Component::Normal(name) = part else {
      return Err("path_denied");
    };
    let text = name.to_string_lossy();
    if text.contains(':') || text.ends_with([' ', '.']) {
      return Err("path_denied");
    }
    current.push(name);
    if dir && !current.exists() {
      fs::create_dir(&current).map_err(|_| "create_directory_failed")?;
    }
    reject_link(&current)?;
    if !current
      .canonicalize()
      .map_err(|_| "path_unavailable")?
      .starts_with(&base)
    {
      return Err("path_denied");
    }
  }
  if (dir && !current.is_dir()) || (!dir && !current.is_file()) {
    return Err("invalid_path");
  }
  Ok(current)
}

fn extension(bytes: &[u8]) -> Result<(&'static str, &'static str)> {
  let mime = detect_mime_from_magic(bytes).ok_or("invalid_media")?;
  let ext = match mime {
    "image/jpeg" => "jpg",
    "image/png" => "png",
    "image/webp" => "webp",
    "image/gif" => "gif",
    "video/mp4" => "mp4",
    "video/webm" => "webm",
    _ => return Err("invalid_media"),
  };
  Ok((mime, ext))
}

fn references(home: &Path, root: &Path, paths: Vec<String>) -> Result<Vec<DirectUploadAttachment>> {
  let mut budget = MAX_INPUT;
  let mut files = Vec::new();
  for (i, path) in paths.iter().enumerate() {
    let src = scoped_path(home, root, path, false)?;
    let mut bytes = Vec::new();
    fs::File::open(src)
      .and_then(|f| f.take(budget as u64 + 1).read_to_end(&mut bytes))
      .map_err(|_| "read_failed")?;
    budget = budget.checked_sub(bytes.len()).ok_or("references_too_large")?;
    let (mime, ext) = extension(&bytes)?;
    if !mime.starts_with("image/") {
      return Err("invalid_reference");
    }
    files.push(DirectUploadAttachment {
      name: format!("reference-{i}.{ext}"),
      mime_type: mime.into(),
      size: bytes.len(),
      data_base64: STANDARD.encode(bytes),
      local_path: None,
      extracted_text: None,
    });
  }
  Ok(files)
}

fn export(dir: &Path, id: &str, media: &Media) -> Result<Vec<PathBuf>> {
  let mut paths = Vec::new();
  for (i, (ext, bytes)) in media.files.iter().enumerate() {
    let path = dir.join(format!("{id}-{}.{ext}", i + 1));
    let write = fs::OpenOptions::new()
      .write(true)
      .create_new(true)
      .open(&path)
      .and_then(|mut file| {
        paths.push(path);
        file.write_all(bytes)?;
        file.sync_all()
      });
    if write.is_err() {
      for created in paths {
        let _ = fs::remove_file(created);
      }
      return Err("export_failed");
    }
  }
  Ok(paths)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
  #[serde(skip)]
  key: AccountKey,
  account_id: String,
  name: String,
  remaining_percent: Option<u8>,
  unlimited: bool,
  reset_at: Option<u64>,
  reset_in_seconds: Option<u64>,
  checked_at: u64,
  stale: bool,
  available: bool,
  busy: bool,
}
impl Account {
  fn rank(&self) -> (bool, u8, bool) {
    (self.unlimited, self.remaining_percent.unwrap_or(0), !self.busy)
  }
}

async fn credentials(
  mgr: &SessionManager,
  app: &AppHandle,
  key: &AccountKey,
) -> Result<(Option<url::Url>, String)> {
  let proxy = {
    let locked = mgr.inner.lock().await;
    let acc = locked
      .store
      .accounts
      .iter()
      .find(|a| a.uuid == key.uuid && a.provider_id == key.provider_id)
      .ok_or("account_removed")?;
    SessionManager::resolve_account_effective_proxy(&locked.store, acc).map_err(|_| "proxy_error")?
  };
  let cookie = mgr
    .read_protocol_cookie_header_for_key(app, key)
    .await
    .map_err(|_| "needs_auth")?;
  if cookie.trim().is_empty() {
    return Err("needs_auth");
  }
  Ok((proxy, cookie))
}

async fn account_status(mgr: &SessionManager, app: &AppHandle, mut account: Account) -> Account {
  let refresh = async {
    let (proxy, cookie) = credentials(mgr, app, &account.key).await.ok()?;
    match protocol_muse::fetch_account_status(proxy.as_ref(), &cookie).await {
      ProtocolOutcome::Ok(status) if status.quota_detail.is_some() => Some(status),
      _ => None,
    }
  };
  if let Ok(Some(status)) = tokio::time::timeout(Duration::from_secs(20), refresh).await {
    account.stale = false;
    account.remaining_percent = status.quota_percent;
    account.unlimited = status.unlimited;
    account.reset_at = status.reset_at;
    account.available = status.unlimited || status.quota_percent.unwrap_or(0) > 0;
  }
  account.checked_at = now_ms() / 1000;
  account.reset_in_seconds = account.reset_at.map(|t| t.saturating_sub(account.checked_at));
  account
}

async fn collect_media(
  cache: &Arc<Semaphore>,
  items: Vec<GroupMediaAttachment>,
  key: &AccountKey,
  proxy: Option<&url::Url>,
  cookie: &str,
) -> Result<Arc<Media>> {
  let mut files = Vec::new();
  let mut space = cache
    .clone()
    .try_acquire_many_owned(0)
    .map_err(|_| "cache_full")?;
  for item in items
    .into_iter()
    .filter(|m| matches!(m.kind.as_str(), "video" | "image"))
  {
    let bytes = if item.url.starts_with("data:") {
      let (_, data) = item.url.split_once(";base64,").ok_or("invalid_media")?;
      STANDARD.decode(data).map_err(|_| "invalid_media")?
    } else {
      if !item.url.starts_with("https://") {
        return Err("unsafe_media_url");
      }
      let mut response = protocol_client::fetch_media_response(proxy, &key.provider_id, cookie, &item.url)
        .await
        .ok_or("download_failed")?;
      protocol_client::read_media_bytes(&mut response, 512 * MIB)
        .await
        .ok_or("download_failed")?
    };
    let (_, ext) = extension(&bytes)?;
    let count = u32::try_from(bytes.len().div_ceil(1024)).map_err(|_| "cache_full")?;
    space.merge(
      cache
        .clone()
        .try_acquire_many_owned(count)
        .map_err(|_| "cache_full")?,
    );
    files.push((ext, bytes));
  }
  if files.is_empty() {
    return Err("no_media");
  }
  Ok(Arc::new(Media { files, _space: space }))
}

impl Service {
  pub(crate) async fn load(mgr: &SessionManager, app: &AppHandle, desktop_token: &str) -> Option<Arc<Self>> {
    let path = mgr.app_data_dir().await.join("muse-mcp.json");
    let config: Config = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    if !config.enabled
      || config.token.len() < 32
      || config.token == desktop_token
      || !config.input_root.is_dir()
      || !config.output_root.is_dir()
    {
      return None;
    }
    Some(Arc::new(Self {
      config,
      home: app.path().home_dir().ok()?,
      app: app.clone(),
      jobs: Mutex::default(),
      slots: Arc::new(Semaphore::new(32)),
      workers: Semaphore::new(4),
      cache: Arc::new(Semaphore::new(CACHE_LIMIT / 1024)),
      refresh: Mutex::new(()),
      manual_approval: Default::default(),
    }))
  }
  pub(crate) fn requires_manual_approval(&self, id: &str) -> bool {
    self
      .manual_approval
      .lock()
      .map_or(true, |blocked| blocked.contains(id))
  }

  pub(crate) fn authorized(&self, token: &str) -> bool {
    crate::browser_bridge::constant_time_eq(token, &self.config.token)
  }

  async fn accounts(&self, mgr: &SessionManager) -> Vec<Account> {
    let _refresh = self.refresh.lock().await;
    let rows = {
      let locked = mgr.inner.lock().await;
      locked
        .store
        .accounts
        .iter()
        .filter(|a| a.provider_id.is_muse())
        .map(|a| {
          let key = AccountKey {
            provider_id: a.provider_id.clone(),
            uuid: a.uuid.clone(),
          };
          let busy = locked
            .group_member_locks
            .get(&key)
            .is_some_and(|m| m.try_lock().is_err());
          Account {
            key,
            account_id: a.uuid.clone(),
            name: a.alias.clone(),
            remaining_percent: a.quota_percent,
            unlimited: false,
            reset_at: None,
            reset_in_seconds: None,
            checked_at: 0,
            stale: true,
            available: false,
            busy,
          }
        })
        .collect::<Vec<_>>()
    };
    stream::iter(rows)
      .map(|a| account_status(mgr, &self.app, a))
      .buffered(4)
      .collect()
      .await
  }

  async fn generate(
    &self,
    mgr: &SessionManager,
    job: &Job,
    prompt: &str,
    files: &[DirectUploadAttachment],
  ) -> Result<Arc<Media>> {
    let _worker = self.workers.acquire().await.map_err(|_| "closed")?;
    job.state.send_replace(State::Running(None));
    let mut rows = self.accounts(mgr).await;
    rows.retain(|a| a.available);
    rows.sort_by_key(|a| std::cmp::Reverse(a.rank()));
    if rows.is_empty() {
      return Err("no_available_account");
    }
    for row in rows {
      let _turn = mgr.lock_muse_turn(&row.key).await;
      job
        .state
        .send_replace(State::Running(Some(row.account_id.clone())));
      let (proxy, cookie) = credentials(mgr, &self.app, &row.key).await?;
      // The shared side-chat helper can rebuild a missing session. Never submit twice.
      let submitted = std::sync::atomic::AtomicBool::new(false);
      let once: crate::protocol_client::SubmissionCheckpoint<'_, bool> = &|_| {
        let duplicate = submitted.swap(true, std::sync::atomic::Ordering::AcqRel);
        Box::pin(async move {
          if duplicate {
            Err("submission_uncertain".into())
          } else {
            Ok(())
          }
        })
      };
      // Account-wide polling cannot distinguish a workshop request from a UI request.
      // Keep the guard on approval, cancellation or uncertain submission until restart.
      let inserted = self
        .manual_approval
        .lock()
        .map_err(|_| "approval_guard_failed")?
        .insert(row.account_id.clone());
      let reply = protocol_muse::send_side_chat_stream_reply(
        &row.account_id,
        "叠境视频工坊",
        proxy.as_ref(),
        &cookie,
        prompt,
        files,
        None,
        None,
        Some(once),
      )
      .await;
      if inserted
        && (matches!(&reply, ProtocolOutcome::Ok(_))
          || matches!(&reply, ProtocolOutcome::FallbackWebView(e) if e == protocol_muse::ACCOUNT_LIMIT)
          || !submitted.load(std::sync::atomic::Ordering::Acquire))
      {
        self
          .manual_approval
          .lock()
          .map_err(|_| "approval_guard_failed")?
          .remove(&row.account_id);
      }
      match reply {
        ProtocolOutcome::Ok(reply) => {
          return collect_media(&self.cache, reply.media, &row.key, proxy.as_ref(), &cookie).await
        }
        ProtocolOutcome::NeedsApproval { .. } => return Err("needs_approval"),
        ProtocolOutcome::NeedsAuth(_) => return Err("needs_auth"),
        ProtocolOutcome::FallbackWebView(reason) if reason == protocol_muse::ACCOUNT_LIMIT => continue,
        ProtocolOutcome::FallbackWebView(_) => return Err("generation_failed_or_uncertain"),
      }
    }
    Err("accounts_limited")
  }

  async fn start(self: &Arc<Self>, mgr: Arc<SessionManager>, args: Generate) -> Result<Value> {
    if args.prompt.trim().is_empty() || args.prompt.chars().count() > 32000 || args.reference_images.len() > 8
    {
      return Err("invalid_arguments");
    }
    let slot = self.slots.clone().try_acquire_owned().map_err(|_| "queue_full")?;
    let home = self.home.clone();
    let root = self.config.input_root.clone();
    let files = tokio::task::spawn_blocking(move || references(&home, &root, args.reference_images))
      .await
      .map_err(|_| "read_failed")??;
    let job = Arc::new(Job {
      state: watch::channel(State::Queued).0,
      exported: Mutex::new(None),
    });
    let id = Uuid::new_v4().to_string();
    self.jobs.lock().await.insert(id.clone(), job.clone());
    let service = self.clone();
    let key = id.clone();
    tokio::spawn(async move {
      let run = service.generate(&mgr, &job, &args.prompt, &files);
      let result = tokio::time::timeout(Duration::from_secs(1800), run)
        .await
        .unwrap_or(Err("timeout_uncertain"));
      let account = match &*job.state.borrow() {
        State::Running(id) => id.clone(),
        _ => None,
      };
      job.state.send_replace(State::Finished(account, result));
      drop(files);
      drop(slot);
      tokio::time::sleep(Duration::from_secs(3600)).await;
      service.jobs.lock().await.remove(&key);
    });
    Ok(json!({"jobId":id,"status":"queued"}))
  }

  async fn result(&self, q: Query) -> Result<Value> {
    let wait = q.wait_seconds.unwrap_or(15);
    if wait > 30 {
      return Err("invalid_wait");
    }
    let job = self
      .jobs
      .lock()
      .await
      .get(&q.job_id)
      .cloned()
      .ok_or("unknown_or_expired_job")?;
    let mut rx = job.state.subscribe();
    let _ = tokio::time::timeout(
      Duration::from_secs(wait),
      rx.wait_for(|s| matches!(s, State::Finished(..))),
    )
    .await;
    let id = q.job_id;
    let (account, media) = match &*rx.borrow() {
      State::Queued => return Ok(json!({"jobId":id,"status":"queued"})),
      State::Running(a) => return Ok(json!({"jobId":id,"status":"running","accountId":a})),
      State::Finished(a, Err(e)) => return Ok(json!({"jobId":id,"status":"failed","accountId":a,"error":e})),
      State::Finished(a, Ok(m)) => (a.clone(), m.clone()),
    };
    let mut saved = job.exported.lock().await;
    if saved.is_none() {
      let home = self.home.clone();
      let root = self.config.output_root.clone();
      let key = id.clone();
      *saved = Some(
        tokio::task::spawn_blocking(move || {
          let dir = scoped_path(&home, &root, &q.output_dir, true)?;
          export(&dir, &key, &media)
        })
        .await
        .map_err(|_| "export_failed")??,
      );
    }
    Ok(json!({"jobId":id,"status":"completed","accountId":account,"files":*saved}))
  }

  pub(crate) async fn call(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    name: &str,
    args: Value,
  ) -> Result<Value> {
    match name {
      "muse_list_accounts" if args == json!({}) => Ok(
        json!({"accounts":self.accounts(&mgr).await,"inputRoot":self.config.input_root,"outputRoot":self.config.output_root}),
      ),
      "muse_generate" => {
        self
          .start(
            mgr,
            serde_json::from_value(args).map_err(|_| "invalid_arguments")?,
          )
          .await
      }
      "muse_get_result" => {
        self
          .result(serde_json::from_value(args).map_err(|_| "invalid_arguments")?)
          .await
      }
      _ => Err("unknown_tool_or_invalid_arguments"),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn tools_and_arguments_are_scoped() {
    let names: Vec<_> = tools()
      .as_array()
      .unwrap()
      .iter()
      .map(|v| v["name"].clone())
      .collect();
    assert_eq!(
      names,
      vec!["muse_list_accounts", "muse_generate", "muse_get_result"]
    );
    assert!(serde_json::from_value::<Generate>(json!({"prompt":"x","accountId":"override"})).is_err());
    assert!(serde_json::from_value::<Query>(json!({"jobId":"x","outputDir":"x","waitSeconds":-1})).is_err());
  }

  #[test]
  fn ranks_unlimited_then_remaining_then_idle() {
    let make = |unlimited, remaining_percent, busy| Account {
      key: AccountKey {
        provider_id: crate::providers::ProviderId::muse(),
        uuid: String::new(),
      },
      account_id: String::new(),
      name: String::new(),
      remaining_percent,
      unlimited,
      reset_at: None,
      reset_in_seconds: None,
      checked_at: 0,
      stale: false,
      available: true,
      busy,
    };
    assert!(make(true, None, true).rank() > make(false, Some(100), false).rank());
    assert!(make(false, Some(60), true).rank() > make(false, Some(59), false).rank());
    assert!(make(false, Some(60), false).rank() > make(false, Some(60), true).rank());
  }

  #[test]
  fn scoped_exports_do_not_overwrite_or_escape() {
    let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&root).unwrap();
    let dir = scoped_path(&root, &root, "~/output", true).unwrap();
    assert!(scoped_path(&root, &root, "~/../escape", true).is_err());
    assert!(scoped_path(&root, &root, "relative", true).is_err());
    assert!(scoped_path(&root, &root, root.parent().unwrap().to_str().unwrap(), true).is_err());
    let png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mp4 = b"\0\0\0\x18ftypisom".to_vec();
    assert_eq!(extension(&mp4).unwrap().1, "mp4");
    assert!(extension(b"<html>").is_err());
    let media = Media {
      files: vec![("png", png.clone()), ("mp4", mp4.clone())],
      _space: Arc::new(Semaphore::new(1)).try_acquire_owned().unwrap(),
    };
    fs::write(dir.join("job-2.mp4"), b"old").unwrap();
    assert!(export(&dir, "job", &media).is_err());
    assert!(!dir.join("job-1.png").exists());
    assert_eq!(fs::read(dir.join("job-2.mp4")).unwrap(), b"old");
    let paths = export(&dir, "other", &media).unwrap();
    assert_eq!(fs::read(&paths[1]).unwrap(), mp4);
    assert!(references(&root, &root, vec!["~/output/other-2.mp4".into()]).is_err());
    let files = references(&root, &root, vec!["~/output/other-1.png".into()]).unwrap();
    assert_eq!(files[0].data_base64, STANDARD.encode(png));
    fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn cache_capacity_is_released() {
    let cache = Arc::new(Semaphore::new(1));
    let key = AccountKey {
      provider_id: crate::providers::ProviderId::muse(),
      uuid: String::new(),
    };
    let item =
      || serde_json::from_value(json!({"kind":"image","url":"data:image/png;base64,iVBORw0KGgo="})).unwrap();
    assert!(matches!(
      collect_media(&cache, vec![], &key, None, "").await,
      Err("no_media")
    ));
    let media = collect_media(&cache, vec![item()], &key, None, "").await.unwrap();
    assert!(matches!(
      collect_media(&cache, vec![item()], &key, None, "").await,
      Err("cache_full")
    ));
    drop(media);
    assert_eq!(cache.available_permits(), 1);
  }
}
