pub(crate) mod gemini;
mod idempotency;
pub(crate) mod gemini_policy;
use idempotency::{Claim, Fingerprint, Ledger, Stamp, RETENTION, RUN_LIMIT};
use std::sync::atomic::{AtomicBool, Ordering};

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

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
  enabled: bool,
  token: String,
  #[serde(default)]
  input_root: Option<String>,
  #[serde(default)]
  output_root: Option<String>,
  #[serde(default = "default_reserve")]
  reserve_percent: u8,
}

fn default_reserve() -> u8 {
  1
}

#[derive(Default)]
struct Dispatch {
  quota: Option<gemini::Quota>,
  modes: Option<gemini::Modes>,
  quota_error: Option<(&'static str, u64)>,
  quota_lock: Arc<Mutex<()>>,
  gemini_cooldown: [Option<std::time::Instant>; 2],
  image: Option<bool>,
  video: Option<bool>,
  last_used: Option<std::time::Instant>,
  limited_at: Option<std::time::Instant>,
  cooldown_secs: Option<u64>,
}

impl Dispatch {
  fn cooling(&self) -> u64 {
    self.limited_at.map_or(0, |start| self.cooldown_secs.unwrap_or(60).saturating_sub(start.elapsed().as_secs()))
  }
}

pub(crate) struct Service {
  closed: watch::Sender<bool>,
  pool: Mutex<HashMap<String, Dispatch>>,
  config: Config,
  input_root: PathBuf,
  output_root: PathBuf,
  home: PathBuf,
  app: Option<AppHandle>,
  jobs: Mutex<HashMap<String, Arc<Job>>>,
  #[cfg(test)]
  mock_dispatch: Option<Arc<dyn Fn(&Job) -> Result<Arc<Media>> + Send + Sync>>,
  preparing: Arc<Semaphore>,
  slots: Arc<Semaphore>,
  workers: Semaphore,
  cache: Arc<Semaphore>,
  refresh: Mutex<HashMap<String, Arc<Mutex<Option<CachedStatus>>>>>,
  manual_approval: std::sync::Mutex<HashSet<String>>,
}

struct Job {
  submitted: AtomicBool,
  state: watch::Sender<State>,
  exported: Mutex<Option<Vec<PathBuf>>>,
}

#[derive(Clone)]
enum State {
  Queued,
  Running(Option<String>),
  Finished(Option<String>, Result<Arc<Media>>),
  Exported(Option<String>),
}
struct Media {
  files: Vec<(&'static str, Vec<u8>)>,
  _space: OwnedSemaphorePermit,
}

pub(crate) fn tools() -> Value {
  json!([
  {"name":"muse_list_accounts","description":"查看 Muse 账号和额度。available 表示可尝试生成，stale 表示额度未确认。refreshError 和 timingsMs 提供诊断。","inputSchema":{"type":"object","properties":{},"additionalProperties":false}},
  {"name":"muse_generate","description":"后台生成图片或视频，返回 jobId。参考图位于已配置的输入目录。","inputSchema":{"type":"object","required":["prompt"],"properties":{"idempotencyKey":{"type":"string","minLength":1,"maxLength":128,"description":"省略时按内容自动去重至任务结束后 1 小时。重试保持原键或继续省略，主动再生成请用新键。"},"prompt":{"type":"string","minLength":1,"maxLength":32000},"referenceImages":{"type":"array","maxItems":8,"items":{"type":"string"}}},"additionalProperties":false}},
  {"name":"muse_get_result","description":"等待任务并导出媒体，未完成可用相同 jobId 继续查询。","inputSchema":{"type":"object","required":["jobId","outputDir"],"properties":{"jobId":{"type":"string"},"outputDir":{"type":"string","description":"Output root (.), relative subdirectory, or absolute path inside outputRoot."},"waitSeconds":{"type":"integer","minimum":0,"maximum":30,"default":15}},"additionalProperties":false}}
  ])
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Generate {
  #[serde(skip)]
  policy: gemini_policy::Policy,
  idempotency_key: Option<String>,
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

// Check again on use: a parent may have been replaced since configuration was loaded.
fn check_root(root: &Path) -> Result<()> {
  if !root.is_absolute() || root.components().any(|c| matches!(c, Component::ParentDir)) {
    return Err("path_denied");
  }
  #[cfg(windows)]
  if !matches!(root.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_))) {
    return Err("path_denied");
  }
  for ancestor in root.ancestors() {
    // macOS exposes these system directories as aliases under /private.
    #[cfg(target_os = "macos")]
    if ancestor != root && matches!(ancestor.to_str(), Some("/var" | "/tmp" | "/etc"))
      && ancestor.canonicalize().ok() == Some(Path::new("/private").join(ancestor.strip_prefix("/").unwrap()))
    {
      continue;
    }
    reject_link(ancestor)?;
  }
  Ok(())
}

fn expand_home(home: &Path, raw: &str) -> PathBuf {
  let trimmed = raw.trim();
  if trimmed == "~" {
    return home.to_owned();
  }
  if let Some(suffix) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
    return home.join(suffix);
  }
  PathBuf::from(trimmed)
}

fn strip_root_prefix(path: &Path, root: &Path) -> Option<PathBuf> {
  if let Ok(rel) = path.strip_prefix(root) {
    return Some(rel.to_owned());
  }
  #[cfg(windows)]
  {
    let mut path_comps = path.components().peekable();
    for r in root.components() {
      let p = path_comps.next()?;
      match (p, r) {
        (Component::Prefix(pa), Component::Prefix(ra)) => {
          if !pa
            .as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case(&ra.as_os_str().to_string_lossy())
          {
            return None;
          }
        }
        (Component::RootDir, Component::RootDir) => {}
        (Component::Normal(pa), Component::Normal(ra)) => {
          if !pa
            .to_string_lossy()
            .eq_ignore_ascii_case(&ra.to_string_lossy())
          {
            return None;
          }
        }
        _ => return None,
      }
    }
    let mut rel = PathBuf::new();
    for c in path_comps {
      rel.push(c);
    }
    return Some(rel);
  }
  #[cfg(not(windows))]
  None
}

// Protect the open file before writing any token. OW is the file owner, SY is SYSTEM.
#[cfg(windows)]
fn protect_config(file: &fs::File) -> std::io::Result<()> {
  use std::os::windows::io::AsRawHandle;
  use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::{Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW,
      SetKernelObjectSecurity, DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION},
  };
  let acl: Vec<u16> = "D:P(A;;FA;;;OW)(A;;FA;;;SY)\0".encode_utf16().collect();
  let mut descriptor = std::ptr::null_mut();
  // SAFETY: the descriptor is allocated by the conversion and lives through the handle call.
  unsafe {
    if ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.as_ptr(), 1, &mut descriptor, std::ptr::null_mut()) == 0 {
      return Err(std::io::Error::last_os_error());
    }
    let ok = SetKernelObjectSecurity(file.as_raw_handle(), DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, descriptor);
    let result = if ok == 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) };
    LocalFree(descriptor);
    result
  }
}

fn write_config(path: &Path, cfg: &impl Serialize, new: bool) -> Result<()> {
  let tmp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
  let mut options = fs::OpenOptions::new();
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  #[cfg(windows)]
  {
    use std::os::windows::fs::OpenOptionsExt;
    options.access_mode(0x4000_0000 | 0x0004_0000); // GENERIC_WRITE | WRITE_DAC
  }
  let mut file = options.create_new(true).write(true).open(&tmp).map_err(|_| "无法创建 Muse 配置")?;
  let result = (|| -> std::io::Result<()> {
    #[cfg(windows)]
    protect_config(&file)?;
    serde_json::to_writer_pretty(&mut file, cfg)?;
    file.sync_all()?;
    drop(file);
    if new {
      fs::hard_link(&tmp, path)
    } else {
      fs::rename(&tmp, path)
    }
  })();
  let _ = fs::remove_file(tmp);
  result.map_err(|_| "无法保存 Muse 配置")
}

fn desktop_config(path: &Path, home: &Path, desktop_token: &str, toggle: Option<bool>)
  -> Result<Option<(Config, PathBuf, PathBuf)>>
{
  let new = !path.try_exists().map_err(|_| "无法访问 Muse 配置")?;
  if new && path.file_name().is_some_and(|n| n == "gemini-mcp.json") && toggle != Some(true) {
    return Ok(None);
  }
  let mut cfg = if new {
    if !cfg!(any(windows, target_os = "macos", test)) && toggle.is_none() {
      return Ok(None);
    }
    Config {
      enabled: true,
      token: crate::browser_bridge::generate_bridge_token(),
      input_root: None,
      output_root: None,
      reserve_percent: default_reserve(),
    }
  } else {
    reject_link(path)?;
    if !path.is_file() {
      return Err("Muse 配置必须是普通文件");
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
      use std::os::windows::fs::OpenOptionsExt;
      options.access_mode(0x8000_0000 | 0x0004_0000); // GENERIC_READ | WRITE_DAC
    }
    let mut file = options.open(path).map_err(|_| "无法打开 Muse 配置")?;
    if !file.metadata().is_ok_and(|meta| meta.is_file()) {
      return Err("Muse 配置必须是普通文件");
    }
    #[cfg(windows)]
    protect_config(&file).map_err(|_| "无法保护 Muse 配置")?;
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      file.set_permissions(fs::Permissions::from_mode(0o600)).map_err(|_| "无法保护 Muse 配置")?;
    }
    let mut raw = Vec::new();
    file.read_to_end(&mut raw).map_err(|_| "无法读取 Muse 配置")?;
    serde_json::from_slice(raw.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&raw))
      .map_err(|_| "请检查 muse-mcp.json 的格式")?
  };
  let changed = toggle.is_some_and(|v| v != cfg.enabled);
  cfg.enabled = toggle.unwrap_or(cfg.enabled);
  if cfg.enabled && (cfg.input_root.is_none() || cfg.output_root.is_none()) {
    check_root(home)?;
    let movies = home.join("Movies");
    let base = movies.join("视频工坊");
    for dir in [movies, base.clone(), base.join("参考图"), base.join("输出")] {
      if let Err(e) = fs::create_dir(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
          return Err("无法创建 Muse 视频工坊目录");
        }
      }
      reject_link(&dir)?;
      if !dir.is_dir() {
        return Err("视频工坊路径不是目录");
      }
    }
  }
  let resolved = if cfg.enabled {
    Some(validate_config(&cfg, home, desktop_token).ok_or("请检查 Muse 专用密钥及输入、输出目录")?)
  } else {
    None
  };
  if new || changed {
    write_config(path, &cfg, new)?;
  }
  Ok(resolved)
}

#[cfg(test)]
fn resolve_config(raw: &[u8], home: &Path, desktop_token: &str) -> Option<(Config, PathBuf, PathBuf)> {
  let clean = raw.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(raw);
  let config: Config = serde_json::from_slice(clean).ok()?;
  validate_config(&config, home, desktop_token)
}

fn validate_config(config: &Config, home: &Path, desktop_token: &str) -> Option<(Config, PathBuf, PathBuf)> {
  if !config.enabled
    || config.reserve_percent > 100
    || config.token.len() < 32
    || config.token.chars().any(char::is_whitespace)
    || config.token == desktop_token
  {
    return None;
  }
  let default_base = home.join("Movies").join("视频工坊");
  let input_root = config
    .input_root
    .as_deref()
    .map(|raw| expand_home(home, raw))
    .unwrap_or_else(|| default_base.join("参考图"));
  let output_root = config
    .output_root
    .as_deref()
    .map(|raw| expand_home(home, raw))
    .unwrap_or_else(|| default_base.join("输出"));
  if check_root(&input_root).is_err()
    || check_root(&output_root).is_err()
    || !input_root.is_dir()
    || !output_root.is_dir()
  {
    return None;
  }
  let home = home.canonicalize().ok()?;
  for root in [&input_root, &output_root] {
    let canonical = root.canonicalize().ok()?;
    if canonical.parent().is_none() || strip_root_prefix(&home, &canonical).is_some() {
      return None;
    }
  }
  Some((config.clone(), input_root, output_root))
}

fn scoped_path(home: &Path, root: &Path, raw: &str, dir: bool) -> Result<PathBuf> {
  // Reject Windows rooted paths consistently even on Unix hosts.
  if raw.starts_with('\\') {
    return Err("path_denied");
  }
  let input = Path::new(raw);
  let path = if let Some(suffix) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
    home.join(suffix)
  } else if dir && input.is_relative() {
    if raw.trim().is_empty() || input.components().any(|p| !matches!(p, Component::Normal(_) | Component::CurDir)) {
      return Err("path_denied");
    }
    root.join(input)
  } else {
    input.to_owned()
  };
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
  let relative = strip_root_prefix(&path, root).ok_or("path_denied")?;
  check_root(root)?;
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

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Timings {
  credentials: u64,
  auth: Option<u64>,
  quota: Option<u64>,
}

struct CachedStatus {
  fingerprint: [u8; 32],
  at: std::time::Instant,
  account: Account,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
  #[serde(skip)]
  key: AccountKey,
  account_id: String,
  name: String,
  remaining_percent: Option<u8>,
  topup_balance: Option<f64>,
  topup_fallback: bool,
  unlimited: bool,
  reset_at: Option<u64>,
  reset_in_seconds: Option<u64>,
  checked_at: u64,
  stale: bool,
  available: bool,
  busy: bool,
  reserved: bool,
  cooldown_seconds: u64,
  cached: bool,
  refresh_error: Option<String>,
  timings_ms: Timings,
}
impl Account {
  fn rank(&self) -> (bool, bool, bool, u8) {
    let plan = if self.stale || self.topup_fallback { 0 } else { self.remaining_percent.unwrap_or(0) };
    (!self.busy, !self.stale, self.unlimited, plan)
  }

  fn has_topup(&self) -> bool {
    self.topup_balance.is_some_and(|balance| balance > 0.0)
  }

  fn apply_policy(&mut self, reserve: u8, cooldown: u64) {
    let at_limit = !self.stale && !self.unlimited && self.remaining_percent.is_some_and(|p| p <= reserve);
    self.topup_fallback = at_limit && self.has_topup();
    self.reserved = at_limit && !self.topup_fallback && self.remaining_percent != Some(0);
    self.cooldown_seconds = cooldown;
    self.available &= !self.reserved && cooldown == 0;
  }

  fn apply_quota(&mut self, result: std::result::Result<protocol_muse::MuseAccountStatus, String>) {
    match result {
      Ok(status) => {
        self.remaining_percent = status.quota_percent;
        self.topup_balance = status.topup_balance;
        self.unlimited = status.unlimited;
        self.reset_at = status.reset_at;
        self.stale = !self.unlimited && self.remaining_percent.is_none();
        self.available = self.unlimited || self.remaining_percent != Some(0) || self.has_topup();
        self.refresh_error = self.stale.then(|| "quota_unknown".into());
      }
      Err(code) => {
        self.topup_balance = None;
        self.stale = true;
        self.available = !matches!(code.as_str(), "quota_unauthorized" | "quota_forbidden" | "quota_rate_limited");
        self.refresh_error = Some(code);
      }
    }
  }
}

type Candidate = (Account, Arc<Mutex<()>>);

fn defer_new_topup(row: &Account, was_topup: bool, others: &[Candidate]) -> bool {
  row.topup_fallback && !was_topup && others.iter().any(|(other, lock)| {
    !other.stale && !other.topup_fallback && lock.try_lock().is_ok()
  })
}

fn sort_candidates(rows: &mut [Candidate], pool: &HashMap<String, Dispatch>) {
  rows.sort_by_key(|(row, _)| {
    let last = pool.get(&row.account_id).and_then(|d| d.last_used);
    (std::cmp::Reverse(row.rank()), last)
  });
}

async fn acquire_turn<T>(rows: &[(T, Arc<Mutex<()>>)]) -> (usize, tokio::sync::OwnedMutexGuard<()>, bool) {
  let mut waiting = stream::FuturesUnordered::new();
  for (idx, (_, lock)) in rows.iter().enumerate() {
    if let Ok(guard) = lock.clone().try_lock_owned() {
      return (idx, guard, false);
    }
    let lock = lock.clone();
    waiting.push(async move { (idx, lock.lock_owned().await, true) });
  }
  waiting.next().await.expect("non-empty candidates")
}

#[cfg(windows)]
fn recent_cookie(cache: &HashMap<AccountKey, (String, u64)>, key: &AccountKey, now: u64, max_age: u64) -> Option<String> {
  let (header, at) = cache.get(key)?;
  (now.checked_sub(*at)? < max_age && !header.trim().is_empty()).then(|| header.clone())
}

#[cfg(windows)]
async fn windows_cookie(
  read: impl std::future::Future<Output = std::result::Result<String, String>>,
  cached: impl Fn(u64) -> Option<String>,
  grace: Duration,
) -> Result<String> {
  if let Some(header) = cached(60_000) {
    return Ok(header);
  }
  tokio::pin!(read);
  match tokio::time::timeout(grace, &mut read).await {
    Ok(result) => result.map_err(|_| "cookie_read_failed"),
    Err(_) => {
      if let Some(header) = cached(300_000) {
        return Ok(header);
      }
      // Continue the same WebView2 read instead of starting a second one.
      tokio::time::timeout(Duration::from_secs(12), read).await
        .map_err(|_| "credentials_timeout")?.map_err(|_| "cookie_read_failed")
    }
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
    if matches!(acc.auth_state, crate::storage::AuthState::LoggedOut) {
      mgr.invalidate_windows_protocol_cookie_cache(key);
    }
    SessionManager::resolve_account_effective_proxy(&locked.store, acc).map_err(|_| "proxy_error")?
  };
  #[cfg(windows)]
  let cookie = {
    // The general chat reader has a longer fallback TTL. Read WebView2 directly
    // so a confirmed logout cannot silently revive the old cookie.
    let spec = super::resolve_provider(&key.provider_id).ok_or("account_removed")?;
    let url = url::Url::parse(&spec.info.entry_url).map_err(|_| "invalid_provider_url")?;
    let read = async {
      let (header, _) = mgr.read_windows_cookies_for_url(app, key, url).await?;
      if header.trim().is_empty() {
        mgr.invalidate_windows_protocol_cookie_cache(key);
      } else if let Ok(mut cache) = mgr.windows_protocol_cookie_cache.lock() {
        cache.insert(key.clone(), (header.clone(), now_ms()));
      }
      Ok(header)
    };
    windows_cookie(read, |age| {
      let cache = mgr.windows_protocol_cookie_cache.lock().ok()?;
      recent_cookie(&cache, key, now_ms(), age)
    }, Duration::from_secs(8)).await?
  };
  #[cfg(not(windows))]
  let cookie = tokio::time::timeout(Duration::from_secs(8), mgr.read_protocol_cookie_header_for_key(app, key))
    .await.map_err(|_| "credentials_timeout")?.map_err(|_| "cookie_read_failed")?;
  if cookie.trim().is_empty() {
    return Err("needs_auth");
  }
  Ok((proxy, cookie))
}

async fn account_status(
  mgr: &SessionManager,
  mut account: Account,
  cache: Option<&CachedStatus>,
  proxy: Option<&url::Url>,
  cookie: &str,
) -> (Account, Option<[u8; 32]>) {
  use sha2::{Digest, Sha256};
  use std::time::Instant;
  use tokio::time::timeout;
  let fingerprint = Sha256::new()
    .chain_update(proxy.map_or("", url::Url::as_str))
    .chain_update([0])
    .chain_update(cookie)
    .finalize().into();
  if let Some(hit) = cache {
    if hit.fingerprint == fingerprint && hit.at.elapsed() < Duration::from_secs(20)
      && !hit.account.reset_at.is_some_and(|t| t <= now_ms() / 1000)
    {
      let mut saved = hit.account.clone();
      saved.busy = account.busy;
      saved.name = account.name;
      saved.cached = true;
      saved.timings_ms = account.timings_ms;
      return (saved, None);
    }
  }
  let auth_start = Instant::now();
  let auth = timeout(Duration::from_secs(10), protocol_muse::auth_check(proxy, cookie)).await;
  account.timings_ms.auth = Some(auth_start.elapsed().as_millis() as u64);
  account.refresh_error = match auth {
    Ok(ProtocolOutcome::Ok(true)) => None,
    Ok(ProtocolOutcome::NeedsAuth(_) | ProtocolOutcome::Ok(false)) => Some("needs_auth"),
    Ok(ProtocolOutcome::NeedsApproval { .. }) => Some("needs_approval"),
    Ok(ProtocolOutcome::FallbackWebView(_)) => Some("auth_request_failed"),
    Err(_) => Some("auth_timeout"),
  }.map(str::to_owned);
  if account.refresh_error.as_deref() == Some("needs_auth") {
    mgr.invalidate_windows_protocol_cookie_cache(&account.key);
  }
  if account.refresh_error.is_some() {
    return (account, None);
  }
  let quota_start = Instant::now();
  let quota = timeout(Duration::from_secs(6), protocol_muse::fetch_quota(proxy, cookie)).await;
  account.timings_ms.quota = Some(quota_start.elapsed().as_millis() as u64);
  account.apply_quota(quota.unwrap_or_else(|_| Err("quota_timeout".into())));
  if account.refresh_error.as_deref() == Some("quota_unauthorized") {
    mgr.invalidate_windows_protocol_cookie_cache(&account.key);
  }
  (account, Some(fingerprint))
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
      let mut response = protocol_client::fetch_large_media_response(proxy, &key.provider_id, cookie, &item.url)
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
  pub(crate) async fn load(mgr: &SessionManager, app: &AppHandle, desktop_token: String, toggle: Option<bool>) -> Result<Option<Arc<Self>>> {
    let home = app.path().home_dir().map_err(|_| "无法定位用户目录")?;
    let path = mgr.app_data_dir().await.join("muse-mcp.json");
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
      Ok(desktop_config(&path, &home, &desktop_token, toggle)?.map(|(cfg, input, output)| {
        Self::new(cfg, home, input, output, Some(app))
      }))
    }).await.map_err(|_| "无法初始化 Muse MCP")?
  }

  pub(crate) fn same_config(&self, other: &Self) -> bool {
    self.authorized(other.token()) && self.input_root == other.input_root
      && self.output_root == other.output_root && self.config.reserve_percent == other.config.reserve_percent
  }

  pub(crate) fn token(&self) -> &str {
    &self.config.token
  }

  fn new(config: Config, home: PathBuf, input_root: PathBuf, output_root: PathBuf, app: Option<AppHandle>) -> Arc<Self> {
    Arc::new(Self {
      closed: watch::channel(false).0,
      config,
      input_root,
      output_root,
      home,
      app,
      jobs: Mutex::default(),
      pool: Mutex::default(),
      #[cfg(test)]
      mock_dispatch: None,
      preparing: Arc::new(Semaphore::new(4)),
      slots: Arc::new(Semaphore::new(32)),
      workers: Semaphore::new(4),
      cache: Arc::new(Semaphore::new(CACHE_LIMIT / 1024)),
      refresh: Mutex::new(HashMap::new()),
      manual_approval: Default::default(),
    })
  }

  #[cfg(test)]
  pub(crate) fn new_for_test(token: &str, root: &Path) -> Arc<Self> {
    let config = Config {
      enabled: true,
      token: token.to_string(),
      input_root: None,
      output_root: None,
      reserve_percent: 1,
    };
    Self::new(config, root.into(), root.into(), root.into(), None)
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

  async fn refresh_account(
    &self,
    mgr: &SessionManager,
    mut row: Account,
    force: bool,
  ) -> (Account, Option<(Option<url::Url>, String)>) {
    // Dropping a slot after submission detaches even an in-flight refresh.
    let slot = self.refresh.lock().await.entry(row.account_id.clone()).or_default().clone();
    let mut entry = slot.lock().await;
    row.cached = false;
    row.stale = true;
    row.available = false;
    row.unlimited = false;
    row.topup_balance = None;
    row.topup_fallback = false;
    row.timings_ms = Timings::default();
    let start = std::time::Instant::now();
    let Some(app) = self.app.as_ref() else {
      row.checked_at = now_ms() / 1000;
      row.refresh_error = Some("unavailable".into());
      return (row, None);
    };
    let creds = credentials(mgr, app, &row.key).await;
    row.timings_ms.credentials = start.elapsed().as_millis() as u64;
    let (proxy, cookie) = match creds {
      Ok(pair) => pair,
      Err(code) => {
        *entry = None;
        row.checked_at = now_ms() / 1000;
        row.refresh_error = Some(code.into());
        return (row, None);
      }
    };
    let hit = if force { None } else { entry.as_ref() };
    let (mut row, fingerprint) = account_status(mgr, row, hit, proxy.as_ref(), &cookie).await;
    let now = now_ms() / 1000;
    if !row.cached {
      row.checked_at = now;
      *entry = fingerprint.filter(|_| !row.stale).map(|fingerprint| CachedStatus {
        fingerprint, at: std::time::Instant::now(), account: row.clone(),
      });
    }
    row.reset_in_seconds = row.reset_at.map(|t| t.saturating_sub(now));
    (row, Some((proxy, cookie)))
  }

  async fn accounts(&self, mgr: &SessionManager) -> Vec<Account> {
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
            topup_balance: None,
            topup_fallback: false,
            unlimited: false,
            reset_at: None,
            reset_in_seconds: None,
            checked_at: 0,
            stale: true,
            available: false,
            busy,
            reserved: false,
            cooldown_seconds: 0,
            cached: false,
            refresh_error: None,
            timings_ms: Timings::default(),
          }
        })
        .collect::<Vec<_>>()
    };
    self.refresh.lock().await.retain(|id, _| rows.iter().any(|a| &a.account_id == id));
    let mut rows = stream::iter(rows)
      .map(|row| async move { self.refresh_account(mgr, row, false).await.0 })
      .buffered(4).collect::<Vec<_>>().await;
    let mut pool = self.pool.lock().await;
    pool.retain(|id, _| rows.iter().any(|row| &row.account_id == id));
    for row in &mut rows {
      let dispatch = pool.entry(row.account_id.clone()).or_default();
      row.apply_policy(self.config.reserve_percent, dispatch.cooling());
    }
    rows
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

    if rows.is_empty() {
      return Err("no_available_account");
    }
    let mut candidates = {
      let mut locked = mgr.inner.lock().await;
      rows.into_iter().map(|row| {
        let lock = locked.group_member_locks.entry(super::base_account_key(&row.key)).or_default().clone();
        (row, lock)
      }).collect::<Vec<_>>()
    };
    while !candidates.is_empty() {
      {
        let pool = self.pool.lock().await;
        sort_candidates(&mut candidates, &pool);
      }
      let (idx, _turn, waited) = acquire_turn(&candidates).await;
      let (row, lock) = candidates.remove(idx);
      let was_topup = row.topup_fallback;
      // Reacquire the current slot under the turn lock. A previous submission
      // invalidates it even when the original list snapshot looked idle.
      let force = waited || row.busy;
      let (mut row, creds) = self.refresh_account(mgr, row, force).await;
      let Some((proxy, cookie)) = creds else { continue };
      {
        let mut pool = self.pool.lock().await;
        let dispatch = pool.entry(row.account_id.clone()).or_default();
        row.apply_policy(self.config.reserve_percent, dispatch.cooling());
        if !row.available {
          continue;
        }
        // A previous turn may have spent the plan balance after the first ranking.
        if defer_new_topup(&row, was_topup, &candidates) {
          for (other, turn) in &mut candidates {
            other.busy = turn.try_lock().is_err();
          }
          row.busy = false;
          candidates.push((row, lock));
          continue;
        }
        dispatch.last_used = Some(std::time::Instant::now());
      }
      job
        .state
        .send_replace(State::Running(Some(row.account_id.clone())));
      // The shared side-chat helper can rebuild a missing session. Never submit twice.
      let submitted = std::sync::atomic::AtomicBool::new(false);
      let once: crate::protocol_client::SubmissionCheckpoint<'_, bool> = &|_| {
        job.submitted.store(true, Ordering::Release);
        let duplicate = submitted.swap(true, Ordering::AcqRel);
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
      #[cfg(desktop)]
      if let Some(app) = self.app.as_ref() {
        mgr.sync_muse_webview_auto_approve(app, &row.account_id).await;
      }
      let mut workshop = protocol_muse::WorkshopTurn::default();
      let reply = protocol_muse::send_side_chat_stream_reply(
        &row.account_id,
        "群灵视频工坊",
        proxy.as_ref(),
        &cookie,
        prompt,
        files,
        None,
        None,
        Some(once),
        Some(&mut workshop),
      )
      .await;
      if inserted
        && (workshop.settled
          || matches!(&reply, ProtocolOutcome::FallbackWebView(e) if e == protocol_muse::ACCOUNT_LIMIT)
          || !submitted.load(std::sync::atomic::Ordering::Acquire))
      {
        self
          .manual_approval
          .lock()
          .map_err(|_| "approval_guard_failed")?
          .remove(&row.account_id);
        #[cfg(desktop)]
        if let Some(app) = self.app.as_ref() {
          mgr.sync_muse_webview_auto_approve(app, &row.account_id).await;
        }
      }
      self.refresh.lock().await.remove(&row.account_id);
      match reply {
        ProtocolOutcome::Ok(reply) => {
          return collect_media(&self.cache, reply.media, &row.key, proxy.as_ref(), &cookie).await
        }
        ProtocolOutcome::NeedsApproval { .. } => return Err("needs_approval"),
        ProtocolOutcome::NeedsAuth(_) => {
          mgr.invalidate_windows_protocol_cookie_cache(&row.key);
          return Err("needs_auth");
        }
        ProtocolOutcome::FallbackWebView(reason) if reason == protocol_muse::ACCOUNT_LIMIT => {
          job.submitted.store(false, Ordering::Release);
          self.pool.lock().await.entry(row.account_id).or_default().limited_at = Some(std::time::Instant::now());
          continue;
        }
        ProtocolOutcome::FallbackWebView(_) => return Err("generation_failed_or_uncertain"),
      }
    }
    Err("accounts_limited")
  }

  async fn start(self: &Arc<Self>, mgr: Arc<SessionManager>, args: Generate, kind: Option<gemini::Kind>) -> Result<Value> {
    if args.prompt.trim().is_empty() || args.prompt.chars().count() > 32000 || args.reference_images.len() > 8
    {
      return Err("invalid_arguments");
    }
    let ledger = Ledger::new(&mgr.app_data_dir().await, kind.is_some());
    let preparation = self.preparing.clone().acquire_owned().await.map_err(|_| "closed")?;
    let service = self.clone();
    tokio::task::spawn_blocking(move || {
      let _preparation = preparation;
      let files = references(&service.home, &service.input_root, args.reference_images)?;
      let fingerprint = Fingerprint::new(args.idempotency_key.as_deref(), kind, &args.prompt, &files)?;
      // Publish the job and schedule it before releasing the lock, even if the RPC disconnects.
      let mut jobs = service.jobs.blocking_lock();
      if *service.closed.borrow() {
        return Err("service_disabled");
      }
      let (id, slot) = match ledger.claim(&fingerprint, &service.slots, Stamp::now())? {
        Claim::Existing(id) => {
          let Some(job) = jobs.get(&id) else {
            return Ok(json!({"jobId":id,"status":"failed","error":"previous_result_unavailable","deduplicated":true}));
          };
          let state = job.state.borrow();
          let status = match &*state {
            State::Queued => "queued",
            State::Running(_) => "running",
            State::Finished(_, Err(e)) => return Ok(json!({"jobId":id,"status":"failed","error":e,"deduplicated":true})),
            State::Finished(_, Ok(_)) | State::Exported(_) => "completed",
          };
          return Ok(json!({"jobId":id,"status":status,"deduplicated":true}));
        }
        Claim::New(id, slot) => (id, slot),
      };
      let job = Arc::new(Job {
        submitted: AtomicBool::new(false),
        state: watch::channel(State::Queued).0,
        exported: Mutex::new(None),
      });
      jobs.insert(id.clone(), job.clone());
      drop(jobs);
      let key = id.clone();
      tokio::spawn(async move {
        let run = async {
          #[cfg(test)]
          if let Some(dispatch) = &service.mock_dispatch {
            return dispatch(&job);
          }
          if let Some(kind) = kind {
            let mut closed = service.closed.subscribe();
            tokio::select! {
              biased;
              _ = closed.wait_for(|v| *v) => Err("service_disabled"),
              result = service.generate_gemini(&mgr, &job, &args.prompt, kind, &files, &args.policy) => result,
            }
          } else {
            service.generate(&mgr, &job, &args.prompt, &files).await
          }
        };
        let result = match tokio::time::timeout(RUN_LIMIT, run).await {
          Ok(result) => result,
          Err(_) if matches!(*job.state.borrow(), State::Queued) => Err("queue_timeout"),
          Err(_) => Err("timeout_uncertain"),
        };
        let account = match &*job.state.borrow() {
          State::Running(id) => id.clone(),
          _ => None,
        };
        let retain = result.is_ok() || job.submitted.load(Ordering::Acquire);
        let finished_id = key.clone();
        let finalized = tokio::task::spawn_blocking(move || ledger.finish(&finished_id, retain, Stamp::now())).await;
        if !matches!(finalized, Ok(Ok(()))) {
          eprintln!("MCP idempotency finalization failed; keeping initial reservation");
        }
        job.state.send_replace(State::Finished(account, result));
        drop(files);
        drop(mgr);
        drop(slot);
        tokio::time::sleep(RETENTION).await;
        service.jobs.lock().await.remove(&key);
      });
      Ok(json!({"jobId":id,"status":"queued"}))
    }).await.map_err(|_| "idempotency_storage_failed")?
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
    job.read_result(q, wait, &self.home, &self.output_root).await
  }

  pub(crate) async fn call(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    name: &str,
    args: Value,
  ) -> Result<Value> {
    match name {
      "muse_list_accounts" if args == json!({}) => Ok(
        json!({"accounts":self.accounts(&mgr).await,"reservePercent":self.config.reserve_percent,"inputRoot":self.input_root,"outputRoot":self.output_root}),
      ),
      "muse_generate" => {
        self
          .start(
            mgr,
            serde_json::from_value(args).map_err(|_| "invalid_arguments")?,
            None,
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

impl Job {
  async fn read_result(&self, q: Query, wait: u64, home: &Path, root: &Path) -> Result<Value> {
    let mut rx = self.state.subscribe();
    let _ = tokio::time::timeout(
      Duration::from_secs(wait),
      rx.wait_for(|s| matches!(s, State::Finished(..) | State::Exported(..))),
    )
    .await;
    let id = q.job_id;
    let current = rx.borrow().clone();
    let (account, media) = match current {
      State::Queued => return Ok(json!({"jobId":id,"status":"queued"})),
      State::Running(a) => return Ok(json!({"jobId":id,"status":"running","accountId":a})),
      State::Finished(a, Err(e)) => return Ok(json!({"jobId":id,"status":"failed","accountId":a,"error":e})),
      State::Exported(a) => {
        let saved = self.exported.lock().await;
        return Ok(json!({"jobId":id,"status":"completed","accountId":a,"files":*saved}));
      }
      State::Finished(a, Ok(m)) => (a, m),
    };
    let mut saved = self.exported.lock().await;
    if saved.is_none() {
      let home = home.to_owned();
      let root = root.to_owned();
      let key = id.clone();
      *saved = Some(
        tokio::task::spawn_blocking(move || {
          let dir = scoped_path(&home, &root, &q.output_dir, true)?;
          export(&dir, &key, &media)
        })
        .await
        .map_err(|_| "export_failed")??,
      );
      self.state.send_replace(State::Exported(account.clone()));
    }
    Ok(json!({"jobId":id,"status":"completed","accountId":account,"files":*saved}))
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

  fn test_directory() -> PathBuf {
    // Windows canonicalize adds a verbatim prefix that client paths must reject.
    let temp = std::env::temp_dir();
    #[cfg(unix)]
    let temp = temp.canonicalize().unwrap();
    temp.join(Uuid::new_v4().to_string())
  }

  fn make(unlimited: bool, remaining_percent: Option<u8>, busy: bool) -> Account {
    Account {
      key: AccountKey {
        provider_id: crate::providers::ProviderId::muse(),
        uuid: String::new(),
      },
      account_id: String::new(),
      name: String::new(),
      remaining_percent,
      topup_balance: None,
      topup_fallback: false,
      unlimited,
      reset_at: None,
      reset_in_seconds: None,
      checked_at: 0,
      stale: false,
      available: true,
      busy,
      reserved: false,
      cooldown_seconds: 0,
      cached: false,
      refresh_error: None,
      timings_ms: Timings::default(),
    }
  }

  #[test]
  fn muse_topup_keeps_depleted_and_reserved_accounts_available() {
    let mut row = make(false, None, false);
    for used in [100, 99] {
      for balance in [json!(0.01), json!(0), Value::Null] {
        let body = json!({"subscription":{
          "subscriptionType":"PAID", "tier":{"name":"Plus"},
          "usage":{"state":"ACTIVE", "percentUsed":used, "quotaStatus":if used == 100 { "DEPLETED" } else { "LOW" }},
          "topupBalance":balance, "topupTotal":100
        }});
        let status = protocol_muse::parse_muse_subscription_response(&body.to_string()).unwrap();
        row.apply_quota(Ok(status));
        row.apply_policy(1, 0);
        assert_eq!(row.available, balance == json!(0.01), "used={used} balance={balance}");
        assert_eq!(row.topup_fallback, row.available);
        if row.available {
          assert!(!row.reserved);
          assert!(row.rank() < make(false, Some(2), false).rank());
          row.apply_policy(1, 60);
          assert!(!row.available);
        }
      }
    }
  }

  #[test]
  fn muse_topup_does_not_override_plan_priority_or_auth() {
    let mut row = make(false, None, false);
    let body = r#"{"subscription":{"subscriptionType":"PAID","usage":{"state":"ACTIVE","percentUsed":98},"topup_balance":5}}"#;
    row.apply_quota(Ok(protocol_muse::parse_muse_subscription_response(body).unwrap()));
    row.apply_policy(1, 0);
    assert_eq!(row.topup_balance, Some(5.0));
    assert!(row.available && !row.topup_fallback);
    row.apply_quota(Err("quota_forbidden".into()));
    row.apply_policy(1, 0);
    assert!(!row.available && !row.topup_fallback && row.topup_balance.is_none());
  }

  #[test]
  fn prefers_idle_then_quota() {
    let mut account = make(false, Some(12), false);
    account.apply_quota(Err("quota_timeout".into()));
    assert!(account.available && account.stale);
    assert!(account.rank() < make(false, Some(1), false).rank());
    account.apply_quota(Err("quota_forbidden".into()));
    assert!(!account.available);
    account.apply_quota(Ok(protocol_muse::MuseAccountStatus {
      quota_percent: Some(0), ..Default::default()
    }));
    assert!(!account.available && !account.stale);
    assert!(make(true, None, true).rank() < make(false, Some(100), false).rank());
    assert!(make(false, Some(60), true).rank() < make(false, Some(59), false).rank());
    assert!(make(false, Some(60), false).rank() > make(false, Some(60), true).rank());
  }

  #[tokio::test]
  async fn muse_topup_reranks_after_another_turn_spends_the_plan() {
    let mut row = make(false, Some(3), false);
    let mut others = vec![(make(false, Some(2), false), Arc::new(Mutex::new(())))];
    let was_topup = row.topup_fallback;
    row.apply_quota(Ok(protocol_muse::MuseAccountStatus {
      quota_percent: Some(0), topup_balance: Some(5.0), ..Default::default()
    }));
    row.apply_policy(1, 0);
    let guard = others[0].1.clone().lock_owned().await;
    assert!(!defer_new_topup(&row, was_topup, &others));
    drop(guard);
    assert!(defer_new_topup(&row, was_topup, &others));
    assert!(!defer_new_topup(&row, true, &others));
    others.push((row, Arc::new(Mutex::new(()))));
    sort_candidates(&mut others, &HashMap::new());
    assert_eq!(others[0].0.remaining_percent, Some(2));
  }

  #[tokio::test]
  async fn pool_skips_locked_turns_and_waits_for_any_when_full() {
    let mut rows: Vec<Candidate> = ["a", "b"].map(|id| {
      let mut row = make(false, Some(70), false);
      row.account_id = id.into();
      (row, Arc::new(Mutex::new(())))
    }).into();
    let mut pool = HashMap::new();
    pool.insert("a".into(), Dispatch { last_used: Some(std::time::Instant::now()), ..Default::default() });
    sort_candidates(&mut rows, &pool);
    assert_eq!(rows[0].0.account_id, "b");
    let (first, guard1, _) = acquire_turn(&rows).await;
    let (second, guard2, _) = acquire_turn(&rows).await;
    assert_eq!((first, second), (0, 1));
    let wait = acquire_turn(&rows);
    tokio::pin!(wait);
    assert!(futures_util::poll!(&mut wait).is_pending());
    drop(guard2);
    let (idx, _, waited) = tokio::time::timeout(Duration::from_secs(1), wait).await.unwrap();
    assert!(waited && idx == 1);
    drop(guard1);
    assert!(rows[0].1.try_lock().is_ok());
  }

  #[test]
  fn pool_reserve_and_cooldown() {
    let config: Config = serde_json::from_value(json!({"enabled":true,"token":"test","inputRoot":"x","outputRoot":"y"})).unwrap();
    assert_eq!(config.reserve_percent, 1);
    for (left, reserve, available) in [(1, 1, false), (1, 0, true), (2, 1, true)] {
      let mut row = make(false, Some(left), false);
      row.apply_policy(reserve, 0);
      assert_eq!(row.available, available);
      assert_eq!(row.reserved, !available);
    }
    let mut dispatch = Dispatch { limited_at: Some(std::time::Instant::now()), ..Default::default() };
    let mut row = make(true, None, false);
    row.apply_policy(1, dispatch.cooling());
    assert!(!row.available && row.cooldown_seconds > 0);
    dispatch.limited_at = Some(std::time::Instant::now() - Duration::from_secs(61));
    assert_eq!(dispatch.cooling(), 0);
  }

  #[cfg(windows)]
  #[tokio::test]
  async fn cookie_fallback_is_bounded_and_account_scoped() {
    let mut key = make(false, None, false).key;
    let cache = HashMap::from([(key.clone(), ("session".to_string(), 1000))]);
    assert!(recent_cookie(&cache, &key, 301000, 300000).is_none());
    let cached = |age| recent_cookie(&cache, &key, 101000, age);
    let fallback = windows_cookie(std::future::pending(), cached, Duration::ZERO).await;
    assert_eq!(fallback.unwrap(), "session");
    let result = windows_cookie(async {
      tokio::time::sleep(Duration::from_millis(5)).await;
      Ok("late".to_string())
    }, |_| None, Duration::ZERO).await;
    assert_eq!(result.unwrap(), "late");
    key.uuid = "other".into();
    assert!(recent_cookie(&cache, &key, 2000, 300000).is_none());
  }

  #[tokio::test]
  async fn identical_media_requests_share_a_job() {
    let root = test_directory();
    fs::create_dir(&root).unwrap();
    let service = Service::new_for_test("workshop", &root);
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let workers = service.workers.try_acquire_many(4).unwrap();
    let generate = || service.call(mgr.clone(), "muse_generate", json!({"prompt":"test"}));
    let (a,b) = tokio::join!(generate(), generate());
    let (a,b) = (a.unwrap(), b.unwrap());
    drop(workers);
    let _slots = service.slots.acquire_many(32).await.unwrap();
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
    assert_eq!(a["jobId"], b["jobId"]);
  }

  #[tokio::test]
  async fn queued_jobs_share_the_capacity_limit() {
    let root = test_directory();
    fs::create_dir(&root).unwrap();
    let service = Service::new_for_test("workshop", &root);
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let workers = service.workers.try_acquire_many(4).unwrap();
    assert!(service.workers.try_acquire().is_err());
    let generate = |n| service.call(mgr.clone(), "muse_generate", json!({"prompt":format!("test-{n}")}));
    for n in 0..32 {
      assert_eq!(generate(n).await.unwrap()["status"], "queued");
    }
    assert_eq!(generate(0).await.unwrap()["deduplicated"], true);
    assert_eq!(generate(32).await.unwrap_err(), "queue_full");
    assert_eq!(service.jobs.lock().await.len(), 32);
    drop(workers);
    // No account is configured. All queued jobs must finish and release their slots offline.
    let slots = tokio::time::timeout(Duration::from_secs(10), service.slots.acquire_many(32))
      .await.unwrap().unwrap();
    drop(slots);
    for job in service.jobs.lock().await.values() {
      assert!(matches!(*job.state.borrow(), State::Finished(_, Err("no_available_account"))));
    }
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn denied_export_preserves_the_same_job() {
    let root = test_directory().join("\u{8f93}\u{51fa}");
    fs::create_dir_all(&root).unwrap();
    let cache = Arc::new(Semaphore::new(1));
    let media = Media {
      files: vec![("png", vec![1, 2])],
      _space: cache.clone().try_acquire_owned().unwrap(),
    };
    let job = Job {
      submitted: AtomicBool::new(false),
      state: watch::channel(State::Finished(None, Ok(Arc::new(media)))).0,
      exported: Mutex::new(None),
    };
    let query = |dir: &str| Query { job_id: "same".into(), output_dir: dir.into(), wait_seconds: None };
    assert_eq!(job.read_result(query("../bad"), 0, &root, &root).await.unwrap_err(), "path_denied");
    assert_eq!(cache.available_permits(), 0);
    assert!(job.exported.lock().await.is_none());
    let result = job.read_result(query("ep10"), 0, &root, &root).await.unwrap();
    assert_eq!(cache.available_permits(), 1);
    assert_eq!(fs::read(root.join("ep10/same-1.png")).unwrap(), [1, 2]);
    assert_eq!(job.read_result(query("."), 0, &root, &root).await.unwrap(), result);
    fs::remove_dir_all(root.parent().unwrap()).unwrap();
  }

  #[test]
  fn rejects_redirected_parent_of_configured_root() {
    let home = test_directory();
    let target = home.join("real");
    let alias = home.join("alias");
    let root = alias.join("nested");
    fs::create_dir_all(target.join("nested")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &alias).unwrap();
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd")
      .current_dir(&home).args(["/d", "/c", "mklink", "/J", "alias", "real"])
      .output().unwrap().status.success());
    let config = json!({"enabled": true, "token": "a".repeat(32), "inputRoot":root, "outputRoot":root});
    let loaded = resolve_config(config.to_string().as_bytes(), &home, "other").is_some();
    let allowed = scoped_path(&home, &root, "export", true).is_ok();
    #[cfg(windows)]
    fs::remove_dir(alias).unwrap();
    #[cfg(unix)]
    fs::remove_file(alias).unwrap();
    fs::remove_dir_all(home).unwrap();
    assert!(!loaded && !allowed, "loaded={loaded}, allowed={allowed}");
  }

  #[test]
  fn desktop_bootstrap_keeps_existing_paths_and_zero_reserve() {
    let home = test_directory();
    fs::create_dir(&home).unwrap();
    let path = home.join("muse-mcp.json");
    let token = "z".repeat(64);
    let scoped = home.join("custom");
    fs::create_dir(&scoped).unwrap();
    for root in [Path::new("~"), &home, home.ancestors().last().unwrap()] {
      let unsafe_cfg = json!({"enabled":true,"token":token,"inputRoot":root,"outputRoot":scoped});
      assert!(resolve_config(unsafe_cfg.to_string().as_bytes(), &home, "desktop").is_none());
    }
    let custom = json!({"enabled": true, "token": token, "inputRoot": "~/custom", "outputRoot":"~/custom", "reservePercent":0}).to_string();
    fs::write(&path, &custom).unwrap();
    let (cfg, input, output) = desktop_config(&path, &home, "desktop", None).unwrap().unwrap();
    assert_eq!((cfg.reserve_percent, input, output), (0,scoped.clone(),scoped));
    assert_eq!(fs::read_to_string(&path).unwrap(), custom);
    assert!(!home.join("Movies").exists());
    assert!(desktop_config(&path, &home, &token, None).is_err());
    fs::remove_dir_all(home).unwrap();
  }

  #[test]
  fn desktop_bootstrap_preserves_token_and_opt_out() {
    let home = test_directory();
    fs::create_dir(&home).unwrap();
    let path = home.join("muse-mcp.json");
    let load = |toggle| desktop_config(&path, &home, "desktop", toggle);
    let (first, input, output) = load(None).unwrap().unwrap();
    assert!(input.is_dir() && output.is_dir());
    assert!(first.token.len() >= 32);
    assert_eq!(first.reserve_percent, 1);
    assert_eq!(load(None).unwrap().unwrap().0.token, first.token);
    assert!(load(Some(false)).unwrap().is_none());
    assert!(load(None).unwrap().is_none());
    assert_eq!(load(Some(true)).unwrap().unwrap().0.token, first.token);
    fs::write(&path, b"invalid").unwrap();
    assert!(load(None).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"invalid");
    fs::remove_dir_all(home).unwrap();
  }

  #[test]
  fn config_defaults_tilde_and_token_validation() {
    let home = test_directory();
    let default_in = home.join("Movies").join("视频工坊").join("参考图");
    let default_out = home.join("Movies").join("视频工坊").join("输出");
    fs::create_dir_all(&default_in).unwrap();
    fs::create_dir_all(&default_out).unwrap();
    let token = "a".repeat(32);
    let bom_json = format!("\u{FEFF}{{\"enabled\":true,\"token\":\"{token}\"}}");
    let (_, in_dir, out_dir) = resolve_config(bom_json.as_bytes(), &home, "other").unwrap();
    assert_eq!(in_dir, default_in);
    assert_eq!(out_dir, default_out);

    let tilde_json = format!(
      "{{\"enabled\":true,\"token\":\"{token}\",\"inputRoot\":\"~/Movies/视频工坊/参考图\",\"outputRoot\":\"~/Movies/视频工坊/输出\"}}"
    );
    let (_, tin, tout) = resolve_config(tilde_json.as_bytes(), &home, "other").unwrap();
    assert_eq!(tin, default_in);
    assert_eq!(tout, default_out);

    assert!(resolve_config(bom_json.as_bytes(), &home, &token).is_none());
    let ws_token = format!("{} ", "b".repeat(31));
    assert!(resolve_config(format!("{{\"enabled\":true,\"token\":\"{ws_token}\"}}").as_bytes(), &home, "other").is_none());
    assert!(resolve_config(br#"{"enabled":true,"token":"short"}"#, &home, "other").is_none());
    fs::remove_dir_all(home).unwrap();
  }

  #[test]
  fn scoped_exports_do_not_overwrite_or_escape() {
    let root = test_directory();
    fs::create_dir(&root).unwrap();
    let dir = scoped_path(&root, &root, "~/output", true).unwrap();
    assert!(scoped_path(&root, &root, "~/../escape", true).is_err());
    assert_eq!(scoped_path(&root, &root, ".", true).unwrap(), root);
    assert_eq!(scoped_path(&root, &root, "ep10", true).unwrap(), root.join("ep10"));
    assert!(scoped_path(&root, &root, "relative", false).is_err());
    for path in [
      "",
      " ",
      "../escape",
      "ep10/../escape",
      "C:escape",
      r"\escape",
      r"\\host\share",
      r"\\.\C:\Windows",
      r"\\?\C:\Windows",
      "bad:stream",
      "bad ",
      "bad.",
    ] {
      assert!(scoped_path(&root, &root, path, true).is_err(), "{path}");
    }
    #[cfg(unix)]
    {
      let outside = test_directory();
      fs::create_dir(&outside).unwrap();
      let link = root.join("sym");
      std::os::unix::fs::symlink(&outside, &link).unwrap();
      assert!(scoped_path(&root, &root, "sym/sub", true).is_err());
      fs::remove_dir_all(outside).unwrap();
    }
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
