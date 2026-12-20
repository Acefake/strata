use super::*;
use crate::storage::{ExternalAgentRecord, McpServerConfig};
use sha2::{Digest, Sha256};
use std::path::{Component, Path};

pub(super) struct Job {
  pub id: String,
  pub session: String,
  pub root: PathBuf,
  pub agent: ExternalAgentRecord,
  pub server: Option<McpServerConfig>,
  pub messages: Vec<Value>,
  pub allowed_tools: Vec<String>,
  pub max_tool_calls: u32,
}

pub(super) fn checked(root: &Path, name: &str) -> Result<PathBuf> {
  let path = Path::new(name);
  if name.is_empty()
    || name.contains(':')
    || path
      .components()
      .any(|c| !matches!(c, Component::Normal(_)))
  {
    return Err("仅支持项目内相对路径".into());
  }
  let file = root.join(path).canonicalize().map_err(|_| "文件不可访问")?;
  if !file.starts_with(root) || !file.is_file() || file.metadata()?.len() > 65536 {
    return Err("仅支持项目内 64 KiB 以内的文本文件".into());
  }
  Ok(file)
}

impl Job {
  async fn verify_sources(&self, mgr: &SessionManager) -> Result<()> {
    let (agents, servers) = mgr.workspace_sources().await;
    if !agents.contains(&self.agent) || self.server.as_ref().is_some_and(|s| !servers.contains(s)) {
      return Err("账号或工具配置已变化，请重新执行".into());
    }
    Ok(())
  }

  async fn read(&self, mgr: &SessionManager, path: &Path) -> Result<String> {
    if let Some(server) = &self.server {
      let pool = crate::mcp_bridge::McpClientPool::new();
      let (_, bindings, _) = pool
        .discover_enabled_tools(std::slice::from_ref(server))
        .await;
      let binding = bindings
        .values()
        .find(|b| b.remote_name == "read_text_file")
        .ok_or("指定 MCP 未提供 read_text_file")?;
      // Discovery starts a configured subprocess and may take seconds.
      self.verify_sources(mgr).await?;
      if path.canonicalize()? != path {
        return Err("文件路径已变化".into());
      }
      let output = pool
        .call_tool(binding, json!({"path":path}))
        .await
        .map_err(|_| "MCP 读取失败")?;
      if output.len() > 65536 {
        return Err("MCP 结果过大".into());
      }
      Ok(output)
    } else {
      let path = path.to_owned();
      tokio::task::spawn_blocking(move || {
        use std::io::Read;
        let mut text = String::new();
        std::fs::File::open(path)?
          .take(65537)
          .read_to_string(&mut text)
          .map_err(|_| "无法读取 UTF-8 文本")?;
        if text.len() > 65536 {
          return Err("文件过大".into());
        }
        Ok(text)
      })
      .await?
    }
  }
  pub(super) async fn execute(
    mut self,
    mgr: Arc<SessionManager>,
    mut signal: watch::Receiver<Signal>,
    emit: impl Fn(Step<'_>) -> Result<()>,
    verify_policy: impl Fn() -> Result<()>,
  ) -> Result<()> {
    emit(Step::Start)?;
    verify_policy()?;
    let client = crate::platform::new_reqwest_client_builder()
      .timeout(std::time::Duration::from_secs(120))
      .redirect(reqwest::redirect::Policy::none())
      .build()
      .map_err(|_| "客户端不可用")?;
    let endpoint = crate::group_transport::build_openai_endpoint(&self.agent.base_url);
    let can_read_file = self.allowed_tools.iter().any(|t| t == "read_text_file");
    let max_rounds = self.max_tool_calls.min(policy::DEFAULT_MAX_TOOL_CALLS);
    let tool = json!({"type":"function","function":{"name":"read_text_file","description":"Read a project UTF-8 text file by relative path after user approval. One call at a time.","parameters":{"type":"object","properties":{"path":{"type":"string"}},"required":["path"],"additionalProperties":false}}});
    for round in 0..=max_rounds {
      verify_policy()?;
      let mut body = json!({"model":self.agent.model,"messages":self.messages,"stream":false});
      if can_read_file && round < max_rounds {
        body["tools"] = json!([tool]);
      }
      let mut req = client.post(&endpoint).json(&body);
      if !self.agent.api_key.is_empty() {
        req = req.bearer_auth(&self.agent.api_key)
      }
      let res = req.send().await.map_err(|_| "API 请求失败，请检查连接")?;
      if !res.status().is_success() {
        return Err(format!("API 请求失败 ({})", res.status()).into());
      }
      let data: Value = res.json().await.map_err(|_| "API 返回格式错误")?;
      let msg = &data["choices"][0]["message"];
      let Some(calls) = msg["tool_calls"].as_array().filter(|v| !v.is_empty()) else {
        let answer = msg["content"]
          .as_str()
          .filter(|s| !s.is_empty() && s.len() <= 128000)
          .ok_or("回复为空或过长")?;
        return emit(Step::Answer(answer));
      };
      if !can_read_file {
        return Err("当前执行策略不允许调用 read_text_file".into());
      }
      let remote = &calls[0];
      if round == max_rounds || calls.len() != 1 || remote["function"]["name"] != "read_text_file" {
        return Err("超出工具调用预算或工具不被允许".into());
      }
      let remote_id = remote["id"].as_str().ok_or("缺少工具标识")?;
      let args: Value = serde_json::from_str(
        remote["function"]["arguments"]
          .as_str()
          .ok_or("工具参数缺失")?,
      )?;
      let name = args["path"]
        .as_str()
        .filter(|s| s.len() < 1024 && !s.chars().any(char::is_control))
        .ok_or("路径无效")?;
      if args.as_object().map(|o| o.len()) != Some(1) {
        return Err("工具参数无效".into());
      }
      let path = checked(&self.root, name)?;
      let call = uuid();
      let source = self.server.as_ref().map_or("本机", |s| s.name.as_str());
      let detail = format!(
        "{source} · read_text_file@1\n{}\n文件内容将发送给 {} ({})",
        path.display(),
        self.agent.name,
        self.agent.model
      );
      let digest = format!("{:x}", Sha256::digest(detail.as_bytes()));
      emit(Step::Ask(&call, &detail, &digest))?;
      signal
        .wait_for(|s| matches!(s,Signal::Allow(id) if id==&call))
        .await
        .map_err(|_| "审批已关闭")?;
      verify_policy()?;
      self.verify_sources(&mgr).await?;
      if checked(&self.root, name)? != path {
        return Err("文件路径已变化，请重新执行".into());
      }
      let output = self.read(&mgr, &path).await?;
      verify_policy()?;
      self.verify_sources(&mgr).await?;
      emit(Step::Output(&call, &output, &digest))?;
      self
        .messages
        .push(json!({"role":"assistant","content":null,"tool_calls":calls}));
      self
        .messages
        .push(json!({"role":"tool","tool_call_id":remote_id,"content":output}));
    }
    Err("执行超限".into())
  }
}
