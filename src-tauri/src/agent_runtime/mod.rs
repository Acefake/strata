pub(crate) mod engine;
mod actions;
mod executor;
pub(crate) mod ipc;
pub(crate) mod policy;
mod project;
mod store;
mod stream;
#[cfg(test)]
mod tests;

use crate::session_manager::SessionManager;
use serde_json::{json, Value};
use std::{
  collections::HashMap,
  path::PathBuf,
  sync::{Arc, Mutex},
};
use store::Store;
use tauri::{Emitter, State};
use tokio::sync::watch;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
fn uuid() -> String {
  uuid::Uuid::new_v4().to_string()
}

enum Step<'a> {
  Start,
  Plan(&'a str),
  Review(&'a str),
  Progress(&'a str),
  Preview(&'a str),
  Ask(&'a str, &'a str, &'a str),
  Decide(&'a str, bool),
  Output(&'a str, &'a str, &'a str),
  Answer(&'a str),
  Fail(&'a str),
  Cancel,
}

pub struct Runtime {
  db: Mutex<std::result::Result<Store, String>>,
  tasks: Mutex<HashMap<String, watch::Sender<Signal>>>,
  children: Mutex<HashMap<String, Vec<String>>>,
}
#[derive(Clone, PartialEq)]
enum Signal {
  Start,
  Allow(String),
  Cancel,
}

impl Runtime {
  pub fn new(path: PathBuf) -> Arc<Self> {
    let db = std::fs::create_dir_all(path.parent().unwrap())
      .map_err(|e| e.to_string())
      .and_then(|_| Store::open(&path).map_err(|e| e.to_string()));
    Arc::new(Self {
      db: Mutex::new(db),
      tasks: Mutex::default(),
      children: Mutex::default(),
    })
  }
  fn with<T>(&self, f: impl FnOnce(&mut Store) -> Result<T>) -> Result<T> {
    let mut db = self.db.lock().map_err(|_| "工作区不可用")?;
    f(db.as_mut().map_err(|e| e.clone())?)
  }
  fn step(&self, app: &tauri::AppHandle, id: &str, action: Step) -> Result<()> {
    if let Step::Preview(text) = action {
      let _ = app.emit_to("manager", "agent-preview", json!({"id":id,"text":text}));
      return Ok(());
    }
    self.with(|db| db.step(id, action))?;
    let _ = app.emit_to("manager", "agent-run-changed", id);
    Ok(())
  }
  fn cancel_tree(&self, app: &tauri::AppHandle, root_id: &str) {
    let mut stack = vec![root_id.to_string()];
    while let Some(id) = stack.pop() {
      if let Ok(mut kids) = self.children.lock() {
        if let Some(sub) = kids.remove(&id) {
          stack.extend(sub);
        }
      }
      if let Ok(tasks) = self.tasks.lock() {
        if let Some(sender) = tasks.get(&id) {
          let _ = self.step(app, &id, Step::Cancel);
          sender.send_replace(Signal::Cancel);
        }
      }
    }
  }
  fn cancel_runs(&self, app: &tauri::AppHandle, ids: &[String]) {
    for id in ids {
      self.cancel_tree(app, id);
    }
  }
  fn signal(&self, app: &tauri::AppHandle, id: &str, decision: Option<(&str, bool)>) -> Result<()> {
    if decision.is_none() {
      let exists = self.tasks.lock().map_err(|_| "调度器不可用")?.contains_key(id);
      if !exists {
        return Err("执行已结束".into());
      }
      self.cancel_tree(app, id);
      return Ok(());
    }
    let tasks = self.tasks.lock().map_err(|_| "调度器不可用")?;
    let sender = tasks.get(id).ok_or("执行已结束")?;
    let action = decision.map_or(Step::Cancel, |(call, allow)| Step::Decide(call, allow));
    self.step(app, id, action)?;
    sender.send_replace(match decision {
      Some((call, true)) => Signal::Allow(call.into()),
      _ => Signal::Cancel,
    });
    Ok(())
  }
  fn schedule(
    self: Arc<Self>,
    app: tauri::AppHandle,
    manager: Arc<SessionManager>,
    job: executor::Job,
    parent_run_id: Option<String>,
  ) {
    let (sender, mut cancel) = watch::channel(Signal::Start);
    let id = job.id.clone();
    self.tasks.lock().unwrap().insert(id.clone(), sender);
    if let Some(ref pid) = parent_run_id {
      self
        .children
        .lock()
        .unwrap()
        .entry(pid.clone())
        .or_default()
        .push(id.clone());
    }
    let _ = app.emit_to("manager", "agent-run-changed", &id);
    let rt_for_policy = Arc::clone(&self);
    let session_id = job.session.clone();
    let capabilities = job.allowed_tools.clone();
    let job_parent = parent_run_id.clone();
    tauri::async_runtime::spawn(async move {
      let approved = cancel.clone();
      tokio::select! {
         biased;
         _=cancel.wait_for(|s| *s==Signal::Cancel)=>{},
         result=job.execute(Some(&app),manager,approved,|action|self.step(&app,&id,action),|| {
           rt_for_policy.with(|db| db.resolve_run_policy(&session_id, Some(&capabilities), None, job_parent.as_deref())).and_then(|policy|{
             if capabilities.iter().all(|t|policy.allowed_tools.contains(t)){Ok(())}else{Err("工具授权已变化，请重新执行".into())}
           })
         })=>{
           if let Err(error)=result{
             let _=self.step(&app,&id,Step::Fail(&error.to_string()));
           }
         }
      }
      self.tasks.lock().unwrap().remove(&id);
      if let Some(pid) = parent_run_id {
        if let Ok(mut kids) = self.children.lock() {
          if let Some(list) = kids.get_mut(&pid) {
            list.retain(|x| x != &id);
          }
        }
      }
    });
  }
}
