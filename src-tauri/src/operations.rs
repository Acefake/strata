use tauri::Manager;

#[tauri::command]
pub async fn read_yybox_workspace(webview: tauri::Webview) -> Result<serde_json::Value, String> {
  if webview.label() != "manager" {
    return Err("仅管理窗口可读取运营数据".into());
  }
  let path = webview
    .path()
    .data_dir()
    .map_err(|e| e.to_string())?
    .join("yybox")
    .join("workspace.json");
  tauri::async_runtime::spawn_blocking(move || {
    use std::io::Read;
    let f = std::fs::File::open(path)
      .map_err(|_| "未找到可读的 yybox 工作区，可手动导入 workspace.json")?;
    let mut bytes = Vec::new();
    const LIMIT: u64 = 32 * 1024 * 1024;
    f.take(LIMIT + 1)
      .read_to_end(&mut bytes)
      .map_err(|_| "读取运营数据失败")?;
    if bytes.len() as u64 > LIMIT {
      return Err("运营数据超过 32 MB".to_string());
    }
    let mut data: serde_json::Value =
      serde_json::from_slice(&bytes).map_err(|_| "运营数据格式错误")?;
    let obj = data.as_object_mut().ok_or("运营数据格式错误")?;
    obj.retain(|k, _| matches!(k.as_str(), "accounts" | "works" | "rows"));
    Ok(data)
  })
  .await
  .map_err(|e| e.to_string())?
}

#[cfg(desktop)]
fn operations_dir(view: &tauri::Webview) -> Result<std::path::PathBuf, String> {
  #[cfg(debug_assertions)]
  {
    let _ = view;
    Ok(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("operations"))
  }
  #[cfg(not(debug_assertions))]
  view
    .path()
    .resource_dir()
    .map(|p| p.join("operations"))
    .map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn python_supports_310(exe: &std::ffi::OsStr) -> bool {
  let mut cmd = std::process::Command::new(exe);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
  }
  cmd
    .args([
      "-c",
      "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)",
    ])
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null())
    .status()
    .is_ok_and(|s| s.success())
}

#[cfg(desktop)]
fn resolve_python(root: &std::path::Path) -> std::ffi::OsString {
  if let Some(env_py) = std::env::var_os("YYBOX_PYTHON").filter(|v| !v.is_empty()) {
    return env_py;
  }
  let embedded = root.join(if cfg!(windows) {
    "runtime/python/python.exe"
  } else {
    "runtime/python/bin/python3.12"
  });
  if embedded.is_file() {
    return embedded.into_os_string();
  }
  static SYSTEM_PYTHON: std::sync::OnceLock<std::ffi::OsString> = std::sync::OnceLock::new();
  SYSTEM_PYTHON
    .get_or_init(|| {
      #[cfg(windows)]
      {
        let mut candidates: Vec<std::path::PathBuf> = Vec::new();
        let mut seen = std::collections::HashSet::<String>::new();
        let mut push_unique = |p: std::path::PathBuf| {
          if p.is_file() {
            let key = p.to_string_lossy().to_ascii_lowercase();
            if seen.insert(key) {
              candidates.push(p);
            }
          }
        };
        for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
          push_unique(dir.join("python.exe"));
          push_unique(dir.join("python3.exe"));
        }
        let mut extra_dirs: Vec<std::path::PathBuf> = Vec::new();
        let mut scan_roots = Vec::new();
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
          scan_roots.push(std::path::PathBuf::from(local_app).join("Programs").join("Python"));
        }
        scan_roots.push(std::path::PathBuf::from(r"C:\"));
        for scan_root in scan_roots {
          let Ok(entries) = std::fs::read_dir(scan_root) else {
            continue;
          };
          for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("Python3") && entry.path().is_dir() {
              extra_dirs.push(entry.path());
            }
          }
        }
        extra_dirs.sort_by(|a, b| {
          let parse_minor = |p: &std::path::Path| -> u32 {
            let name = p
              .file_name()
              .map(|n| n.to_string_lossy().to_string())
              .unwrap_or_default();
            let digits: String = name
              .strip_prefix("Python3")
              .unwrap_or_default()
              .chars()
              .take_while(|c| c.is_ascii_digit())
              .collect();
            digits.parse::<u32>().unwrap_or(0)
          };
          parse_minor(b)
            .cmp(&parse_minor(a))
            .then_with(|| b.file_name().cmp(&a.file_name()))
        });
        for dir in extra_dirs {
          push_unique(dir.join("python.exe"));
        }
        for cand in candidates {
          if python_supports_310(cand.as_os_str()) {
            return cand.into_os_string();
          }
        }
        std::ffi::OsString::from("python")
      }
      #[cfg(not(windows))]
      {
        for cand in [
          "python3",
          "/opt/homebrew/bin/python3",
          "/usr/local/bin/python3",
          "python3.12",
          "python3.11",
          "python3.10",
        ] {
          let os = std::ffi::OsStr::new(cand);
          if python_supports_310(os) {
            return os.to_os_string();
          }
        }
        std::ffi::OsString::from("python3")
      }
    })
    .clone()
}

#[cfg(desktop)]
fn background(
  root: &std::path::Path,
  program: impl AsRef<std::ffi::OsStr>,
) -> std::process::Command {
  let mut cmd = std::process::Command::new(program);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
  }
  cmd
    .env("STRATA_OPERATIONS", root)
    .env("YYBOX_PYTHON", resolve_python(root))
    .env("PATH", media_path(root));
  cmd
}

#[cfg(desktop)]
fn media_path(root: &std::path::Path) -> std::ffi::OsString {
  let mut dirs: Vec<_> =
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
  let runtime = root.join("runtime");
  if runtime.join("node.exe").is_file() || runtime.join("node").is_file() {
    dirs.insert(0, runtime);
  }
  #[cfg(target_os = "macos")]
  dirs.extend(
    [
      "/opt/homebrew/bin",
      "/opt/homebrew/opt/node@24/bin",
      "/usr/local/bin",
    ]
    .map(std::path::PathBuf::from),
  );
  std::env::join_paths(dirs).unwrap_or_default()
}

#[tauri::command]
pub async fn analyze_operations_media(
  webview: tauri::Webview,
  link: Option<String>,
) -> Result<Option<serde_json::Value>, String> {
  if webview.label() != "manager" {
    return Err("仅管理窗口可分析媒体".into());
  }
  #[cfg(not(desktop))]
  {
    let _ = link;
    Err("请在桌面端使用转写".into())
  }
  #[cfg(desktop)]
  {
    use std::io::Write;
    use std::process::Stdio;
    use tauri_plugin_dialog::DialogExt;
    static SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _permit = SLOT.try_acquire().map_err(|_| "已有媒体正在处理")?;
    let (mode, input) = if let Some(text) = link {
      if text.len() > 8192 {
        return Err("分享文案过长".into());
      }
      ("link", text)
    } else {
      let (tx, rx) = tokio::sync::oneshot::channel();
      webview
        .dialog()
        .file()
        .set_parent(&webview.window())
        .add_filter(
          "音频或视频",
          &[
            "mp4", "mov", "m4v", "mkv", "webm", "avi", "wav", "m4a", "mp3", "aac", "flac", "ogg",
            "aiff", "opus",
          ],
        )
        .pick_file(move |path| {
          let _ = tx.send(path);
        });
      let Some(file) = rx.await.map_err(|_| "选择文件失败")? else {
        return Ok(None);
      };
      let path = file.into_path().map_err(|_| "需要本地文件")?;
      if !path.is_file() {
        return Err("请选择本地音视频文件".into());
      }
      ("local", path.to_string_lossy().to_string())
    };
    let root = operations_dir(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
      let python = resolve_python(&root);
      let mut child = background(&root, python)
        .args([
          "-I",
          "-X",
          "utf8",
          "-c",
          include_str!("../operations/media.py"),
          mode,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "无法启动 Python 3")?;
      let sent = child
        .stdin
        .take()
        .ok_or("无法传入媒体")?
        .write_all(input.as_bytes());
      let out = child.wait_with_output().map_err(|_| "媒体处理失败")?;
      if !out.status.success() {
        return Err(
          String::from_utf8_lossy(&out.stderr)
            .trim()
            .chars()
            .take(240)
            .collect::<String>(),
        );
      }
      sent.map_err(|_| "无法传入媒体")?;
      serde_json::from_slice(&out.stdout)
        .map(Some)
        .map_err(|_| "解析结果格式错误".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
  }
}

#[tauri::command]
pub async fn operations_call(
  webview: tauri::Webview,
  op: String,
  data: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
  if webview.label() != "manager" {
    return Err("仅管理窗口可访问运营工作台".into());
  }
  #[cfg(not(desktop))]
  {
    let _ = (op, data);
    Err("请在桌面端使用运营后台".into())
  }
  #[cfg(desktop)]
  {
    tauri::async_runtime::spawn_blocking(move || studio::call(webview, op, data))
      .await
      .map_err(|e| e.to_string())?
  }
}

#[cfg(desktop)]
pub mod studio {
  use serde_json::{json, Value};
  use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    process::{ChildStdin, Stdio},
    sync::{mpsc, Arc, Mutex},
  };
  use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

  type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>;
  type Input = Arc<Mutex<Option<ChildStdin>>>;
  struct Worker {
    input: Input,
    pending: Pending,
    next: u64,
  }
  static WORKER: Mutex<Option<Worker>> = Mutex::new(None);
  pub fn stop() {
    if let Some(w) = WORKER.lock().unwrap().take() {
      w.input.lock().unwrap().take();
    }
  }
  fn send(input: &Input, packet: &Value) -> Result<(), String> {
    let line = packet.to_string();
    let mut guard = input.lock().unwrap();
    let pipe = guard.as_mut().ok_or("运营服务已关闭")?;
    writeln!(pipe, "{line}").map_err(|_| "运营服务连接中断，请重试".into())
  }
  fn dialog(view: &tauri::Webview, v: &Value) -> Value {
    let opts = &v["options"];
    let text = |k: &str| opts[k].as_str().unwrap_or_default().to_owned();
    let window = view.window();
    if v["kind"] == "confirm" {
      return json!(view
        .dialog()
        .message(format!("{}\n\n{}", text("message"), text("detail")))
        .title("叠境 · 操作确认")
        .parent(&window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
          "确认".into(),
          "取消".into()
        ))
        .blocking_show());
    }
    let mut picker = view.dialog().file().set_parent(&window);
    let filter = &opts["filters"][0];
    if let Some(ext) = filter["extensions"].as_array() {
      let extensions = ext.iter().filter_map(Value::as_str).collect::<Vec<_>>();
      picker = picker.add_filter(filter["name"].as_str().unwrap_or("文件"), &extensions);
    }
    if v["kind"] == "save" {
      let path = std::path::PathBuf::from(text("defaultPath"));
      if let Some(name) = path.file_name() {
        picker = picker.set_file_name(name.to_string_lossy());
      }
      if let Some(folder) = path.parent() {
        picker = picker.set_directory(folder);
      }
      let file = picker.blocking_save_file().and_then(|f| f.into_path().ok());
      return json!({"canceled":file.is_none(),"filePath":file});
    }
    let multi = opts["properties"]
      .as_array()
      .is_some_and(|p| p.iter().any(|s| s == "multiSelections"));
    let files = if multi {
      picker.blocking_pick_files().unwrap_or_default()
    } else {
      picker.blocking_pick_file().into_iter().collect()
    };
    let files = files
      .into_iter()
      .filter_map(|f| f.into_path().ok())
      .collect::<Vec<_>>();
    json!({"canceled":files.is_empty(),"filePaths":files})
  }
  fn start(view: tauri::Webview) -> Result<Worker, String> {
    use tauri::Manager;
    let data = view
      .path()
      .data_dir()
      .map_err(|e| e.to_string())?
      .join("yybox");
    let root = super::operations_dir(&view)?;
    let dir = root.join("studio");
    if !dir.join("main.cjs").is_file() {
      return Err("安装包缺少运营后台资源，请重新安装完整桌面版".into());
    }
    let node = root
      .join("runtime")
      .join(if cfg!(windows) { "node.exe" } else { "node" });
    let node = if cfg!(debug_assertions) && !node.is_file() {
      std::path::PathBuf::from("node")
    } else {
      node
    };
    let mut child = super::background(&root, node)
      .env("STRATA_YYBOX_DIR", data)
      .current_dir(dir)
      .arg("main.cjs")
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .spawn()
      .map_err(|e| {
        if cfg!(all(windows, not(debug_assertions))) {
          format!("无法启动内置 Node.js，请检查安装包完整性：{e}")
        } else {
          format!("无法启动运营后台，请检查 Node.js 22+ 和 PATH：{e}")
        }
      })?;
    let input = Arc::new(Mutex::new(child.stdin.take()));
    let stdout = child.stdout.take().ok_or("无法读取运营服务")?;
    let pending: Pending = Default::default();
    let worker = Worker {
      input: input.clone(),
      pending: pending.clone(),
      next: 0,
    };
    std::thread::spawn(move || {
      for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let Ok(packet) = serde_json::from_str::<Value>(&line) else {
          continue;
        };
        if let Some(id) = packet["dialog"].as_u64() {
          let result = dialog(&view, &packet);
          if send(&input, &json!({"dialog":id,"result":result})).is_err() {
            break;
          }
        } else if let Some(id) = packet["id"].as_u64() {
          if let Some(tx) = pending.lock().unwrap().remove(&id) {
            let _ = tx.send(packet);
          }
        }
      }
      input.lock().unwrap().take();
      pending.lock().unwrap().clear();
      let _ = child.wait();
    });
    Ok(worker)
  }
  pub fn call(view: tauri::Webview, op: String, data: Option<Value>) -> Result<Value, String> {
    let can_retry_after_exit = matches!(op.as_str(), "load" | "services" | "thumbnail");
    for attempt in 0..2 {
      let (tx, rx) = mpsc::channel();
      let (reused, worker_input) = {
        let mut slot = WORKER.lock().unwrap();
        let needs_spawn = slot
          .as_ref()
          .is_none_or(|w| w.input.lock().unwrap().is_none());
        if needs_spawn {
          *slot = Some(start(view.clone())?);
        }
        let worker = slot.as_mut().unwrap();
        worker.next += 1;
        let id = worker.next;
        worker.pending.lock().unwrap().insert(id, tx);
        if let Err(e) = send(&worker.input, &json!({"id":id,"op":op,"data":data})) {
          worker.pending.lock().unwrap().remove(&id);
          if !needs_spawn && attempt == 0 {
            worker.input.lock().unwrap().take();
            *slot = None;
            continue;
          }
          return Err(e);
        }
        (!needs_spawn, Arc::clone(&worker.input))
      };
      match rx.recv() {
        Ok(reply) => {
          return match reply.get("error").and_then(Value::as_str) {
            Some(e) => Err(e.to_string()),
            None => Ok(reply["value"].clone()),
          };
        }
        Err(_) if reused && can_retry_after_exit && attempt == 0 => {
          let mut slot = WORKER.lock().unwrap();
          if slot.as_ref().is_some_and(|w| Arc::ptr_eq(&w.input, &worker_input)) {
            if let Some(w) = slot.as_ref() {
              w.input.lock().unwrap().take();
            }
            *slot = None;
          }
          continue;
        }
        Err(_) => return Err("运营后台已退出，提交状态请先到平台核实".to_string()),
      }
    }
    Err("运营后台已退出，提交状态请先到平台核实".to_string())
  }
}

// Only serve files from the parser's two history layouts, never a caller-provided absolute path.
#[cfg(desktop)]
pub fn video(
  root: std::path::PathBuf,
  req: tauri::http::Request<Vec<u8>>,
) -> Option<tauri::http::Response<Vec<u8>>> {
  use std::io::{Read, Seek, SeekFrom};
  use tauri::http::Response;
  let id = req.uri().path().strip_prefix('/')?;
  let name = id
    .strip_prefix("douyin_")
    .or_else(|| id.strip_prefix("shipinhao/"))?;
  if name.is_empty()
    || name.len() > 180
    || !name
      .bytes()
      .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
  {
    return None;
  }
  let path = root.join(id).join("video.mp4");
  // Windows canonicalization adds a verbatim prefix even for ordinary files.
  let resolved = path.canonicalize().ok()?;
  if dunce::simplified(&resolved) != dunce::simplified(&path) {
    return None;
  }
  let mut file = std::fs::File::open(path).ok()?;
  let meta = file.metadata().ok()?;
  let len = meta.len();
  if !meta.is_file() || len == 0 {
    return None;
  }
  let mut response = Response::builder()
    .header("Content-Type", "video/mp4")
    .header("Cache-Control", "no-store")
    .header("Accept-Ranges", "bytes");
  let mut count = len;
  if let Some(range) = req.headers().get("range") {
    let (a, b) = range
      .to_str()
      .ok()?
      .strip_prefix("bytes=")?
      .split_once('-')?;
    let start = if a.is_empty() {
      len.saturating_sub(b.parse().ok()?)
    } else {
      a.parse().ok()?
    };
    let end = if a.is_empty() || b.is_empty() {
      len - 1
    } else {
      b.parse::<u64>().ok()?.min(len - 1)
    };
    if start > end {
      return response
        .status(416)
        .header("Content-Range", format!("bytes */{len}"))
        .body(vec![])
        .ok();
    }
    let end = end.min(start.saturating_add(2 * 1024 * 1024 - 1));
    file.seek(SeekFrom::Start(start)).ok()?;
    count = end - start + 1;
    response = response
      .status(206)
      .header("Content-Range", format!("bytes {start}-{end}/{len}"));
  }
  let mut bytes = vec![];
  if req.method() == "GET" {
    file.take(count).read_to_end(&mut bytes).ok()?;
  }
  response.header("Content-Length", count).body(bytes).ok()
}

#[cfg(all(test, desktop))]
mod tests {
  use super::video;
  use tauri::http::Request;
  #[test]
  fn parser_preview_limits_paths_and_serves_seek_ranges() {
    let dir = std::env::temp_dir()
      .canonicalize()
      .unwrap()
      .join(uuid::Uuid::new_v4().to_string());
    let clip = dir.join("shipinhao/abc");
    std::fs::create_dir_all(&clip).unwrap();
    std::fs::write(clip.join("video.mp4"), b"0123456789").unwrap();
    let query = |id: &str, range: &str| {
      let request = Request::builder()
        .uri(format!("stratavideo://local/{id}"))
        .header("range", range)
        .body(vec![])
        .unwrap();
      video(dir.clone(), request)
    };
    let partial = query("shipinhao/abc", "bytes=3-6").unwrap();
    assert_eq!(partial.status(), 206);
    assert_eq!(partial.body(), b"3456");
    assert_eq!(partial.headers()["content-range"], "bytes 3-6/10");
    assert_eq!(query("shipinhao/abc", "bytes=-2").unwrap().body(), b"89");
    assert_eq!(query("shipinhao/abc", "bytes=11-").unwrap().status(), 416);
    assert!(query("shipinhao/../abc", "bytes=0-").is_none());
    #[cfg(unix)]
    std::os::unix::fs::symlink(&clip, dir.join("douyin_alias")).unwrap();
    assert!(query("douyin_alias", "bytes=0-").is_none());
    std::fs::remove_dir_all(dir).unwrap();
  }
}
