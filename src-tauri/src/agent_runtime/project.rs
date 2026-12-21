use super::*;
use std::{
  fs,
  io::Read,
  path::{Component, Path},
};

pub const READ: &[&str] = &["read_text_file", "list_directory", "search_files"];
pub fn tools(allowed: &[String], local: bool) -> Vec<Value> {
  let mut out = vec![];
  for (name,description) in [
    ("read_text_file","Read a UTF-8 file up to 64 KiB, using a project-relative path."),
    ("list_directory","List immediate children. Use . for project root. Hidden and generated entries omitted."),
    ("search_files","Find literal text recursively. Use . for project root. Bounded search excludes hidden, generated and large files."),
    ("edit_file","Replace one unique literal string in an existing text file after explicit diff approval. Read the file first."),
    ("create_file","Create a new UTF-8 file in an existing project directory after approval. Never overwrites."),
  ] {
    if !allowed.iter().any(|t|t==name)||(!local&&name!="read_text_file"){continue}
    let mut fields=vec!["path"];
    match name{
      "search_files"=>fields.push("query"),
      "edit_file"=>fields.extend(["old","new"]),
      "create_file"=>fields.push("content"),
      _=>()
    }
    let properties:serde_json::Map<_,_>=fields.iter().map(|k|(k.to_string(),json!({"type":"string"}))).collect();
    out.push(json!({"type":"function","function":{"name":name,"description":description,"parameters":{"type":"object","properties":properties,"required":fields,"additionalProperties":false}}}));
  }
  out
}
fn excluded(s: &str) -> bool {
  s.starts_with('.')
    || matches!(
      s,
      "node_modules" | "dist" | "target" | "build" | "vendor" | "__pycache__"
    )
    || s.chars().any(char::is_control)
    || s.ends_with(".pem")
    || s.ends_with(".key")
}
pub fn resolve(root: &Path, name: &str, tool: &str) -> Result<PathBuf> {
  if tool == "read_text_file" {
    return executor::checked(root, name);
  }
  let dir = matches!(tool, "list_directory" | "search_files");
  let mut p = root.to_owned();
  if !(dir && name == ".") {
    for c in Path::new(name).components() {
      let Component::Normal(part) = c else {
        return Err("仅支持项目内相对路径".into());
      };
      if excluded(&part.to_string_lossy()) {
        return Err("不支持隐藏或构建路径".into());
      }
      p.push(part);
      if p.is_symlink() {
        return Err("不支持符号链接".into());
      }
    }
    if p == root {
      return Err("路径为空".into());
    }
  }
  if tool == "create_file" {
    let parent = p.parent().ok_or("目录无效")?;
    if parent.canonicalize()? != parent || !parent.is_dir() || p.try_exists()? {
      return Err("需要不存在的文件和有效的父目录".into());
    }
  } else if p.canonicalize()? != p
    || (dir && !p.is_dir())
    || (!dir && (!p.is_file() || p.metadata()?.len() > 65536))
  {
    return Err("目标类型或大小不符合要求".into());
  }
  Ok(p)
}

pub fn scan(root: &Path, dir: &Path, query: Option<&str>) -> Result<String> {
  let mut stack = vec![dir.to_owned()];
  let mut lines = vec![];
  let mut seen = 0;
  let mut bytes = 0;
  let mut truncated = false;
  'walk: while let Some(d) = stack.pop() {
    if d.canonicalize()? != d || !d.starts_with(root) {
      return Err("目录已变化".into());
    }
    for entry in fs::read_dir(&d)? {
      seen += 1;
      if seen > 3000 || lines.len() >= 120 || bytes > 16 * 1024 * 1024 {
        truncated = true;
        break 'walk;
      }
      let entry = entry?;
      let p = entry.path();
      let ty = entry.file_type()?;
      if excluded(&entry.file_name().to_string_lossy()) || ty.is_symlink() {
        continue;
      }
      let rel = p.strip_prefix(root)?.to_string_lossy();
      if let Some(q) = query {
        if ty.is_dir() {
          stack.push(p);
          continue;
        }
        if !ty.is_file() || entry.metadata()?.len() > 65536 || p.canonicalize()? != p {
          continue;
        }
        let mut text = String::new();
        let Ok(file) = fs::File::open(&p) else {
          continue;
        };
        bytes += 65537;
        if file.take(65537).read_to_string(&mut text).is_err() || text.contains('\0') {
          continue;
        }
        for (i, line) in text.lines().enumerate() {
          if line.contains(q) {
            lines.push(format!(
              "{}:{}: {}",
              rel,
              i + 1,
              line.trim().chars().take(200).collect::<String>()
            ));
            if lines.len() >= 120 {
              truncated = true;
              break 'walk;
            }
          }
        }
      } else {
        lines.push(format!("{}{}", rel, if ty.is_dir() { "/" } else { "" }));
      }
    }
  }
  lines.sort();
  let mut result = String::new();
  for line in lines {
    if result.len() + line.len() > 24000 {
      truncated = true;
      break;
    }
    result.push_str(&line);
    result.push('\n')
  }
  if truncated {
    result.push_str("结果已截断，请缩小搜索目录。")
  }
  if result.is_empty() {
    result.push_str("未找到可显示的结果")
  }
  Ok(result)
}

pub struct Change {
  pub(super) before: Option<String>,
  after: String,
  pub preview: String,
}
impl Change {
  pub fn plan(path: &Path, args: &Value, create: bool) -> Result<Self> {
    let (before, after, preview) = if create {
      let content = args["content"].as_str().ok_or("缺少内容")?;
      (
        None,
        content.to_string(),
        format!("新建文件\n+ {}", content.replace('\n', "\n+ ")),
      )
    } else {
      let old = args["old"].as_str().filter(|s| !s.is_empty()).ok_or("缺少原文")?;
      let new = args["new"].as_str().ok_or("缺少替换文本")?;
      let before = fs::read_to_string(path)?;
      if before.contains('\0') || before.matches(old).count() != 1 || old == new {
        return Err("原文必须唯一匹配，且修改前后不能相同".into());
      }
      let line = before[..before.find(old).unwrap()].matches('\n').count() + 1;
      let after = before.replacen(old, new, 1);
      (
        Some(before),
        after,
        format!(
          "第 {line} 行起\n- {}\n+ {}",
          old.replace('\n', "\n- "),
          new.replace('\n', "\n+ ")
        ),
      )
    };
    if after.len() > 65536 || after.contains('\0') {
      return Err("仅支持 64 KiB 以内文本".into());
    }
    Ok(Self {
      before,
      after,
      preview,
    })
  }
  pub fn apply(self, path: &Path) -> Result<String> {
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("目录无效")?)?;
    temp.write_all(self.after.as_bytes())?;
    temp.as_file().sync_all()?;
    if let Some(before) = self.before {
      if path.canonicalize()? != path || fs::read_to_string(path)? != before {
        return Err("文件已变化，未写入".into());
      }
      temp.as_file().set_permissions(path.metadata()?.permissions())?;
      temp.persist(path)?;
    } else {
      temp.persist_noclobber(path)?;
    }
    Ok("已写入文件".into())
  }
}
