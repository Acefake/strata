use std::collections::VecDeque;
use std::sync::Mutex;

#[derive(Clone, serde::Serialize)]
pub(crate) struct Entry {
  time: u64,
  source: &'static str,
  action: &'static str,
  name: &'static str,
}

#[derive(Default)]
struct Logs(VecDeque<Entry>);

impl Logs {
  fn push(&mut self, time: u64, source: &'static str, action: &'static str, name: &'static str) {
    if self.0.len() >= 200 {
      self.0.pop_back();
    }
    self.0.push_front(Entry {
      time,
      source,
      action,
      name,
    });
  }
}

static LOGS: Mutex<Logs> = Mutex::new(Logs(VecDeque::new()));

pub(crate) fn record(source: &'static str, action: &'static str) {
  append(source, action, "");
}

fn append(source: &'static str, action: &'static str, name: &'static str) {
  if let Ok(mut logs) = LOGS.lock() {
    logs.push(crate::storage::now_ms(), source, action, name);
  }
}

pub(crate) fn tool(source: &'static str, name: &str, status: &str) {
  let action = match status {
    "running" => "running",
    "done" => "done",
    "failed" => "failed",
    "rejected" => "rejected",
    "waiting" => "waiting",
    _ => return,
  };
  // Remote tool names can carry arbitrary user data. Only retain known identifiers.
  append(source, action, known_tool(name));
}

fn known_tool(name: &str) -> &'static str {
  let known = [
    "gemini_list_accounts",
    "gemini_generate",
    "gemini_get_result",
    "muse_list_accounts",
    "muse_generate",
    "muse_get_result",
    "desktop_ui_tree",
    "desktop_screenshot",
    "desktop_mouse",
    "desktop_keyboard",
    "desktop_clipboard",
    "desktop_open",
    "desktop_file",
    "desktop_send_file",
    "desktop_shell",
    "desktop_browser",
    "web_search",
    "search",
    "image_generation",
    "code_interpreter",
    "generate_image",
  ];
  known.into_iter().find(|item| *item == name).unwrap_or("tool")
}

pub(crate) fn clear() {
  if let Ok(mut logs) = LOGS.lock() {
    logs.0.clear();
  }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
  running: bool,
  enabled: bool,
  failed: bool,
  port: u16,
  external: usize,
  memory: Option<u64>,
  logs: Option<VecDeque<Entry>>,
}

#[cfg(desktop)]
pub(crate) async fn snapshot(mgr: &crate::session_manager::SessionManager, include_logs: bool) -> Status {
  let memory = tokio::task::spawn_blocking(memory).await.ok().flatten();
  let external = mgr
    .inner
    .lock()
    .await
    .store
    .settings
    .mcp_servers
    .iter()
    .filter(|s| s.enabled)
    .count();
  let local = mgr.get_local_mcp_status();
  Status {
    running: local.running || local.muse_running || local.gemini_running,
    enabled: local.enabled,
    failed: local.last_error.is_some() || local.muse_error.is_some() || local.gemini_error.is_some(),
    port: local.port,
    external,
    memory,
    logs: if include_logs {
      LOGS.lock().ok().map(|logs| logs.0.clone())
    } else {
      None
    },
  }
}

#[cfg(not(windows))]
fn memory() -> Option<u64> {
  None
}

#[cfg(any(windows, test))]
fn tree_total(root: u32, rows: &std::collections::HashMap<u32, (u32, u64, u64)>) -> Option<u64> {
  let mut total = 0;
  let mut pending = vec![root];
  let mut seen = std::collections::HashSet::new();
  while let Some(pid) = pending.pop() {
    if !seen.insert(pid) {
      continue;
    }
    let &(_, created, bytes) = rows.get(&pid)?;
    total += bytes;
    for (&child, &(parent, start, _)) in rows {
      if parent == pid && start >= created {
        pending.push(child);
      }
    }
  }
  Some(total)
}

#[cfg(windows)]
fn memory() -> Option<u64> {
  use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE},
    System::{
      Diagnostics::ToolHelp::*,
      ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX2},
      Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
  };

  // FILETIME uses 100 ns ticks since 1601. A PID created after this cutoff
  // cannot safely be attributed to the parent in this snapshot.
  let elapsed = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .ok()?;
  let cutoff = 116_444_736_000_000_000 + (elapsed.as_nanos() / 100) as u64;
  let root = std::process::id();
  let mut children = std::collections::HashMap::<u32, Vec<u32>>::new();
  // Snapshot contains no handles for individual processes. Only open descendants.
  unsafe {
    let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if snapshot == INVALID_HANDLE_VALUE {
      return None;
    }
    let mut entry = PROCESSENTRY32W::default();
    entry.dwSize = size_of_val(&entry) as u32;
    let mut ok = Process32FirstW(snapshot, &mut entry);
    while ok != 0 {
      children
        .entry(entry.th32ParentProcessID)
        .or_default()
        .push(entry.th32ProcessID);
      ok = Process32NextW(snapshot, &mut entry);
    }
    CloseHandle(snapshot);
  }

  let mut pending = vec![(root, 0)];
  let mut rows = std::collections::HashMap::new();
  while let Some((pid, parent)) = pending.pop() {
    // Both queries use the same process handle, even if the PID is recycled.
    unsafe {
      let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
      if handle.is_null() {
        continue;
      }
      let mut created = FILETIME::default();
      let mut counters = PROCESS_MEMORY_COUNTERS_EX2::default();
      let size = size_of_val(&counters) as u32;
      counters.cb = size;
      let ok = GetProcessTimes(
        handle,
        &mut created,
        &mut FILETIME::default(),
        &mut FILETIME::default(),
        &mut FILETIME::default(),
      ) != 0
        && GetProcessMemoryInfo(handle, (&raw mut counters).cast(), size) != 0;
      CloseHandle(handle);
      if !ok || counters.PrivateWorkingSetSize == 0 {
        continue;
      }
      let start = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
      if start > cutoff {
        continue;
      }
      rows.insert(pid, (parent, start, counters.PrivateWorkingSetSize as u64));
    }
    if let Some(ids) = children.remove(&pid) {
      pending.extend(ids.into_iter().filter(|&id| id != root).map(|id| (id, pid)));
    }
  }
  tree_total(root, &rows)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn excludes_unrelated_and_reused_parents() {
    let rows = [
      (1, (0, 2, 10)),
      (2, (1, 3, 20)),
      (3, (2, 4, 30)),
      (4, (1, 1, 80)),
      (5, (9, 5, 90)),
    ];
    assert_eq!(tree_total(1, &rows.into()), Some(60));
    assert_eq!(tree_total(1, &Default::default()), None);
  }

  #[test]
  fn hides_arbitrary_tool_identifiers() {
    assert_eq!(known_tool("https://example.invalid/?token=secret"), "tool");
    assert_eq!(known_tool("muse_generate"), "muse_generate");
  }

  #[test]
  fn bounded_newest_first() {
    let mut logs = Logs::default();
    for n in 0..210 {
      logs.push(n, "local", "started", "");
    }
    assert_eq!(logs.0.len(), 200);
    assert_eq!(logs.0.front().unwrap().time, 209);
    assert_eq!(logs.0.back().unwrap().time, 10);
    logs.0.clear();
    assert!(logs.0.is_empty());
  }

  #[cfg(windows)]
  #[test]
  fn samples_real_working_set() {
    let bytes = memory().unwrap();
    println!("private bytes {bytes}");
    assert!(bytes > 0);
  }
}
