// Shared model and tool turns. The caller owns conversation persistence, approval
// prompts and transport-specific results (e.g. chat screenshots and attachments).
use super::*;
use crate::{
    desktop_tools::{self, DesktopToolOutput, DesktopToolRisk},
    mcp_bridge::{DiscoveredMcpBinding, McpClientPool},
    storage::{ComputerUseSettings, ExternalAgentRecord, McpServerConfig},
};

pub(crate) struct Registry {
    pub schemas: Vec<Value>,
    pub bindings: HashMap<String, DiscoveredMcpBinding>,
    pub warnings: Vec<String>,
    pool: McpClientPool,
}
impl Registry {
    pub async fn load(
        servers: &[McpServerConfig],
        desktop: impl Fn(&str) -> bool,
        remote: impl Fn(&str) -> bool,
    ) -> Self {
        let pool = McpClientPool::new();
        let (schemas, mut bindings, warnings) = pool.discover_enabled_tools(servers).await;
        bindings.retain(|_, b| remote(&b.remote_name));
        let mut registered: Vec<_> = desktop_tools::desktop_tool_schemas()
            .into_iter()
            .filter(|s| s["function"]["name"].as_str().is_some_and(&desktop))
            .collect();
        registered.extend(schemas.into_iter().filter(|s| {
            s["function"]["name"]
                .as_str()
                .is_some_and(|n| bindings.contains_key(n))
        }));
        Self {
            schemas: registered,
            bindings,
            warnings,
            pool,
        }
    }

    pub fn describe(&self, name: &str, args: &Value) -> (DesktopToolRisk, String) {
        match self.bindings.get(name) {
            Some(b) => (
                DesktopToolRisk::Gui,
                format!("MCP 工具 [{}]：{}", b.server.name, b.remote_name),
            ),
            None => (
                desktop_tools::classify_tool_risk(name, args),
                desktop_tools::summarize_tool_call(name, args),
            ),
        }
    }

    pub async fn execute(
        &self,
        name: &str,
        args: &Value,
        settings: &ComputerUseSettings,
    ) -> std::result::Result<DesktopToolOutput, String> {
        if !self.schemas.iter().any(|s| s["function"]["name"] == name) {
            return Err("工具未在本轮授权".into());
        }
        if desktop_tools::is_emergency_stopped() {
            return Err("已触发急停".into());
        }
        if let Some(binding) = self.bindings.get(name) {
            let text = self.pool.call_tool(binding, args.clone()).await?;
            Ok(DesktopToolOutput {
                text,
                screenshot_jpeg_b64: None,
                outbound_file: None,
            })
        } else {
            desktop_tools::execute_desktop_tool(name, args, settings).await
        }
    }
}

pub(crate) fn model_client() -> std::result::Result<reqwest::Client, String> {
    crate::platform::new_reqwest_client_builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "客户端不可用".to_string())
}
pub(crate) async fn model_turn(
    client: &reqwest::Client,
    agent: &ExternalAgentRecord,
    messages: &[Value],
    tools: &[Value],
    mut streaming: bool,
    preview: impl Fn(&str) -> Result<()>,
) -> Result<Value> {
    let endpoint = crate::group_transport::build_openai_endpoint(&agent.base_url);
    loop {
        let mut body = json!({"model":agent.model,"messages":messages,"stream":streaming});
        if !tools.is_empty() {
            body["tools"] = json!(tools);
      if !streaming {
        body["tool_choice"] = json!("auto");
      }
        }
        let mut req = client.post(&endpoint).json(&body);
        if !agent.api_key.trim().is_empty() {
            req = req.bearer_auth(agent.api_key.trim())
        }
        let response = req.send().await.map_err(|_| "API 请求失败，请检查连接")?;
        if streaming && matches!(response.status().as_u16(), 400 | 422) {
            streaming = false;
            continue;
        }
        if !response.status().is_success() {
            return Err(format!("API 请求失败 ({})", response.status()).into());
        }
        let msg = stream::message(response, &preview).await?;
        if !msg.is_object() {
            return Err("API 响应缺少 choices[0].message".into());
        }
        return Ok(msg);
    }
}

#[derive(Default)]
pub(crate) struct ToolLoop {
    last: Option<(String, Value)>,
    repeats: u8,
}
pub(crate) struct Call {
    pub id: String,
    pub name: String,
    pub args: Value,
}
pub(crate) enum Turn {
    Answer(String),
    Tools(Vec<Call>),
}
impl ToolLoop {
    // Validate the full batch before the first side effect, and only echo the
    // protocol fields needed for the next model turn.
    pub fn advance(
        &mut self,
        messages: &mut Vec<Value>,
        msg: &Value,
        schemas: &[Value],
    ) -> std::result::Result<Turn, String> {
        let Some(calls) = msg["tool_calls"].as_array().filter(|c| !c.is_empty()) else {
            return Ok(Turn::Answer(
                msg["content"].as_str().unwrap_or_default().to_string(),
            ));
        };
        if calls.len() > 16 {
            return Err("单轮工具请求过多".into());
        }
        let mut pending = vec![];
        let mut ids = std::collections::HashSet::new();
        for c in calls {
            let id = c["id"]
                .as_str()
                .filter(|s| !s.is_empty() && ids.insert(*s))
                .ok_or("工具标识缺失或重复")?;
            let name = c["function"]["name"].as_str().ok_or("工具名缺失")?;
            if !schemas.iter().any(|v| v["function"]["name"] == name) {
                return Err("工具未在本轮授权".into());
            }
            let args: Value =
                serde_json::from_str(c["function"]["arguments"].as_str().ok_or("工具参数缺失")?)
                    .map_err(|_| "工具参数格式错误")?;
            if !args.is_object() {
                return Err("工具参数必须是对象".into());
            }
            pending.push(Call {
                id: id.into(),
                name: name.into(),
                args,
            });
        }
        let echoed: Vec<_> = pending
            .iter()
            .map(|call| {
                json!({
                  "id": call.id, "type": "function",
                  "function": {"name": call.name, "arguments": call.args.to_string()}
                })
            })
            .collect();
        messages.push(json!({"role":"assistant","content":null,"tool_calls":echoed}));
        Ok(Turn::Tools(pending))
    }
    pub fn repeated(&mut self, name: &str, args: &Value) -> bool {
        if self
            .last
            .as_ref()
            .is_some_and(|(n, a)| n == name && a == args)
        {
            self.repeats = self.repeats.saturating_add(1)
        } else {
            self.last = Some((name.to_owned(), args.clone()));
            self.repeats = 1
        }
        self.repeats >= 4
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_entire_batch_before_adding_a_turn() {
        let mut turns = ToolLoop::default();
        let mut history = vec![];
        let schemas = [json!({"function":{"name":"lookup"}})];
        let call =
            json!({"id":"a","private":"secret","function":{"name":"lookup","arguments":"{}"}});
        for invalid in [
            call.clone(),
            json!({"id":"b","function":{"name":"other","arguments":"{}"}}),
            json!({"id":"b","function":{"name":"lookup","arguments":"bad"}}),
            json!({"id":"b","function":{"name":"lookup","arguments":"[]"}}),
        ] {
            assert!(turns
                .advance(
                    &mut history,
                    &json!({"tool_calls":[call,invalid]}),
                    &schemas
                )
                .is_err());
            assert!(history.is_empty());
        }
        assert!(matches!(
            turns.advance(&mut history, &json!({"tool_calls":[call]}), &schemas),
            Ok(Turn::Tools(_))
        ));
        assert!(!history[0].to_string().contains("secret"));
        for i in 1..=4 {
            assert_eq!(turns.repeated("lookup", &json!({})), i == 4);
        }
        assert!(!turns.repeated("lookup", &json!({"q":"new"})));
    }
}
