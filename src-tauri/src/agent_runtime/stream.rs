use super::*;
#[derive(Default)]
struct Reply {
  text: String,
  calls: Vec<Value>,
  finished: bool,
}
impl Reply {
  fn line(&mut self, line: &[u8]) -> Result<()> {
    let Some(raw) = std::str::from_utf8(line)?.trim().strip_prefix("data:") else {
      return Ok(());
    };
    if raw.trim() == "[DONE]" {
      self.finished = true;
      return Ok(());
    }
    let data: Value = serde_json::from_str(raw)?;
    if data.get("error").is_some() {
      return Err("模型返回流式错误".into());
    }
    let choice = &data["choices"][0];
    if let Some(reason) = choice["finish_reason"].as_str() {
      if !matches!(reason, "stop" | "tool_calls") {
        return Err("模型输出被截断".into());
      }
      self.finished = true;
    }
    let delta = &choice["delta"];
    if let Some(s) = delta["content"].as_str() {
      self.text.push_str(s)
    }
    if let Some(calls) = delta["tool_calls"].as_array() {
      for part in calls {
        let i = part["index"].as_u64().unwrap_or(0) as usize;
        if i > self.calls.len() || i >= 16 {
          return Err("工具序号无效".into());
        }
        if i == self.calls.len() {
          self
            .calls
            .push(json!({"id":"","type":"function","function":{"name":"","arguments":""}}))
        }
        let call = &mut self.calls[i];
        if let Some(id) = part["id"].as_str() {
          call["id"] = json!(id)
        }
        for key in ["name", "arguments"] {
          if let Some(s) = part["function"][key].as_str() {
            call["function"][key] = json!(format!(
              "{}{}",
              call["function"][key].as_str().unwrap_or_default(),
              s
            ));
          }
        }
      }
    }
    Ok(())
  }
}
pub async fn message(
  mut res: reqwest::Response,
  preview: impl Fn(&str) -> Result<()>,
) -> Result<Value> {
  if !res
    .headers()
    .get("content-type")
    .and_then(|v| v.to_str().ok())
    .is_some_and(|v| v.contains("text/event-stream"))
  {
    let data: Value = res.json().await.map_err(|_| "API 返回格式错误")?;
    return Ok(data["choices"][0]["message"].clone());
  }
  let mut reply = Reply::default();
  let mut pending = vec![];
  let mut total = 0;
  let mut last = std::time::Instant::now();
  let mut sent = 0;
  while let Some(chunk) = res.chunk().await? {
    total += chunk.len();
    if total > 8_000_000 {
      return Err("模型响应过长".into());
    }
    pending.extend_from_slice(&chunk);
    let mut start = 0;
    for (i, b) in pending.iter().enumerate() {
      if *b == b'\n' {
        reply.line(&pending[start..i])?;
        start = i + 1
      }
    }
    pending.drain(..start);
    if reply.text.len() > 128000 {
      return Err("回复过长".into());
    }
    if reply.text.len() > sent && (sent == 0 || last.elapsed().as_millis() >= 100) {
      preview(&reply.text)?;
      sent = reply.text.len();
      last = std::time::Instant::now();
    }
    if reply.finished {
      break;
    }
  }
  if !pending.is_empty() && !reply.finished {
    reply.line(&pending)?
  }
  if !reply.finished {
    return Err("流式响应中断，请重试".into());
  }
  Ok(json!({"content":reply.text,"tool_calls":reply.calls}))
}
#[test]
fn joins_fragments_without_private_fields() {
  let mut r = Reply::default();
  for s in ["abc", "def"] {
    let line = format!(
      "data: {}",
      json!({"choices":[{"delta":{"reasoning_content":"private","content":s,"tool_calls":[{"index":0,"function":{"arguments":s}}]}}]})
    );
    r.line(line.as_bytes()).unwrap();
  }
  assert_eq!(r.text, "abcdef");
  assert_eq!(r.calls[0]["function"]["arguments"], "abcdef");
}
