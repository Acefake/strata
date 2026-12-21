use super::engine::Registry;
use super::*;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::io::AsyncReadExt;

#[derive(Default, serde::Deserialize)]
#[serde(default)]
pub struct Options {
  pub terminal: bool,
  pub browser: bool,
  pub plan: bool,
  pub reviewers: Vec<String>,
  pub remote: Vec<String>,
}
impl Options {
  pub fn tools(&self, root: &str, mcp: &str, edit: bool) -> Result<Vec<String>> {
    let mut tools = Vec::new();
    if !root.is_empty() {
      if mcp.is_empty() {
        tools.extend(project::READ.iter().map(|s| s.to_string()));
      } else if self.remote.is_empty() {
        tools.push("read_text_file".into());
      }
      if edit && mcp.is_empty() {
        tools.extend(["create_file".into(), "edit_file".into()])
      }
      if self.terminal {
        tools.push("run_command".into())
      }
    } else if self.terminal {
      return Err("终端需要项目目录".into());
    }
    if self.browser {
      tools.push("desktop_browser".into())
    }
    if !self.remote.is_empty() {
      if mcp.is_empty() || self.remote.len() > 32 {
        return Err("请选择一个 MCP 服务和最多 32 个工具".into());
      }
      for name in &self.remote {
        if name.is_empty() || name.len() > 256 || name.chars().any(char::is_control) {
          return Err("MCP 工具名无效".into());
        }
        tools.push(format!("mcp:{name}"))
      }
    }
    Ok(tools)
  }
}

pub struct Actions {
  registry: Registry,
}
impl Actions {
  pub async fn load(job: &executor::Job, tools: &mut Vec<Value>) -> Result<Self> {
    let servers = if job.allowed_tools.iter().any(|t| t.starts_with("mcp:")) {
      std::slice::from_ref(job.server.as_ref().ok_or("未绑定 MCP 服务")?)
    } else {
      &[]
    };
    let registry = Registry::load(
      servers,
      |name| job.allowed_tools.iter().any(|t| t == name),
      |remote| job.allowed_tools.contains(&format!("mcp:{remote}")),
    )
    .await;
    tools.extend_from_slice(&registry.schemas);
    if job.allowed_tools.iter().any(|t| t == "run_command") && !job.root.as_os_str().is_empty() {
      tools.push(json!({"type":"function","function":{"name":"run_command","description":"Run a program in the project directory with explicit user approval. Use an argument array, no shell expansion. Timeout 60s.","parameters":{"type":"object","properties":{"program":{"type":"string"},"args":{"type":"array","items":{"type":"string"}}},"required":["program","args"],"additionalProperties":false}}}));
    }
    if job
      .allowed_tools
      .iter()
      .filter_map(|t| t.strip_prefix("mcp:"))
      .any(|remote| {
        !registry
          .bindings
          .values()
          .any(|binding| binding.remote_name == remote)
      })
    {
      return Err("所选 MCP 工具不可用，请重新加载工具".into());
    }
    Ok(Self { registry })
  }
  pub fn describe(&self, tool: &str, root: &Path) -> Option<String> {
    match tool {
      "run_command" => Some(format!(
        "终端 · {}\n以当前用户权限执行，可访问项目外文件和网络。",
        root.display()
      )),
      "desktop_browser" => Some("网页搜索 / 读取 · 请求会发送到外部网站".into()),
      _ => self.registry.bindings.get(tool).map(|b| {
        format!(
          "MCP · {} / {}\n由外部服务执行，可能修改数据。",
          b.server.name, b.remote_name
        )
      }),
    }
  }
  pub async fn run(
    &self,
    tool: &str,
    args: &Value,
    root: &Path,
    settings: &crate::storage::ComputerUseSettings,
    preview: impl Fn(&str) -> Result<()>,
  ) -> Result<String> {
    if crate::desktop_tools::is_emergency_stopped() {
      return Err("已急停".into());
    }
    let text = match tool {
      "run_command" => command(root, args, preview).await?,
      _ => self.registry.execute(tool, args, settings).await?.text,
    };
    Ok(if text.len() > 65536 {
      format!("{}\n[结果已截断]", text.chars().take(16000).collect::<String>())
    } else {
      text
    })
  }
}

// Cancelling the run drops this guard even while the process is blocked on I/O.
#[cfg(unix)]
struct ProcessGroup(i32);
#[cfg(unix)]
impl Drop for ProcessGroup {
  fn drop(&mut self) {
    // The child starts its own process group with pgid equal to its PID.
    if self.0 > 1 {
      unsafe {
        libc::kill(-self.0, libc::SIGKILL);
      }
    }
  }
}
async fn command(root: &Path, args: &Value, preview: impl Fn(&str) -> Result<()>) -> Result<String> {
  if !root.is_absolute() || root.canonicalize()? != root || !root.is_dir() {
    return Err("工作目录已变化".into());
  }
  let program = args["program"]
    .as_str()
    .filter(|p| !p.trim().is_empty() && !p.chars().any(char::is_control))
    .ok_or("程序名无效")?;
  let argv: Vec<String> = serde_json::from_value(args["args"].clone())?;
  let mut cmd = tokio::process::Command::new(program);
  // Avoid passing credentials inherited by the desktop process to child commands.
  cmd.env_clear();
  for key in [
    "PATH",
    "HOME",
    "USER",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SystemRoot",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PATHEXT",
  ] {
    if let Some(value) = std::env::var_os(key) {
      cmd.env(key, value);
    }
  }
  cmd
    .args(argv)
    .current_dir(root)
    .kill_on_drop(true)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
  #[cfg(unix)]
  cmd.process_group(0);
  let mut child = cmd.spawn()?;
  #[cfg(unix)]
  let _group = ProcessGroup(child.id().ok_or("进程启动失败")? as i32);
  let mut out = child.stdout.take().ok_or("输出不可用")?;
  let mut err = child.stderr.take().ok_or("错误流不可用")?;
  let mut bytes = Vec::new();
  let mut a = [0; 4096];
  let mut b = [0; 4096];
  let (mut stdout, mut stderr) = (true, true);
  let timeout = tokio::time::sleep(Duration::from_secs(60));
  tokio::pin!(timeout);
  let mut last_preview = None;
  while stdout || stderr {
    tokio::select! {
      _=&mut timeout=>return Ok(format!("执行超时，已停止\n{}",String::from_utf8_lossy(&bytes))),
      n=out.read(&mut a),if stdout=>{let n=n?;stdout=n>0;bytes.extend_from_slice(&a[..n])},
      n=err.read(&mut b),if stderr=>{let n=n?;stderr=n>0;bytes.extend_from_slice(&b[..n])},
    }
    if bytes.len() > 60000 {
      return Ok(format!(
        "输出超过限制，已停止\n{}",
        String::from_utf8_lossy(&bytes[..60000])
      ));
    }
    if last_preview.is_none_or(|t: std::time::Instant| t.elapsed().as_millis() >= 100) || (!stdout && !stderr)
    {
      preview(&String::from_utf8_lossy(&bytes))?;
      last_preview = Some(std::time::Instant::now());
    }
  }
  let status = tokio::select! {_=&mut timeout=>return Ok("执行超时，已停止".into()),s=child.wait()=>s?};
  Ok(format!("{status}\n{}", String::from_utf8_lossy(&bytes)))
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn per_turn_capabilities_are_explicit() -> Result<()> {
    assert!(Options::default().tools("", "", false)?.is_empty());
    let options = Options {
      terminal: true,
      browser: true,
      remote: vec!["lookup".into()],
      ..Default::default()
    };
    assert!(options.tools("", "server", false).is_err());
    assert!(options.tools("/project", "", false).is_err());
    let requested = options.tools("/project", "server", false)?;
    let mut db = Store::open(":memory:".as_ref())?;
    let session = db.create("/project", "lead", "server", "check")?;
    let policy = db.resolve_run_policy(&session, Some(&requested), None, None)?;
    for capability in ["run_command", "desktop_browser", "mcp:lookup"] {
      assert!(policy.allowed_tools.contains(&capability.to_owned()))
    }
    db.upsert_workspace_mcp(&session, "server", "", &["lookup".into()], true)?;
    assert_eq!(
      db.resolve_run_policy(&session, Some(&requested), None, None)?
        .allowed_tools,
      ["mcp:lookup"]
    );
    Ok(())
  }
  #[cfg(unix)]
  #[tokio::test]
  async fn terminal_is_literal_and_cancel_stops_children() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().canonicalize()?;
    let result = command(
      &root,
      &json!({"program":"/bin/echo","args":["$HOME; test"]}),
      |_| Ok(()),
    )
    .await?;
    assert!(result.contains("$HOME; test"));
    let args = json!({"program":"/bin/sh","args":["-c","echo ready; sleep 0.3; touch late"]});
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    {
      let running = command(&root, &args, |text| {
        if text.contains("ready") {
          let _ = tx.send(());
        }
        Ok(())
      });
      tokio::select! {_=rx.recv()=>{},_=running=>panic!("exited before cancellation")}
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!root.join("late").exists());
    Ok(())
  }
  #[tokio::test]
  async fn browser_rejects_non_web_urls() {
    let actions = Actions {
      registry: Registry::load(&[], |name| name == "desktop_browser", |_| false).await,
    };
    assert!(actions
      .run(
        "desktop_browser",
        &json!({"action":"fetch","url":"file:///demo"}),
        Path::new(""),
        &Default::default(),
        |_| Ok(())
      )
      .await
      .is_err());
  }
}
