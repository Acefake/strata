use super::direct_chat::ResolvedBrainTarget;
use super::*;
use crate::storage::{BrainStrategy, McpServerConfig};

// Only id, name and model are exposed to the workspace UI. Resolve login
// credentials through the account's own profile at dispatch time.
#[derive(Clone, PartialEq)]
pub(crate) enum Target {
  Account {
    key: AccountKey,
    alias: String,
    proxy: Option<Url>,
    timezone: Option<String>,
  },
  External(ExternalAgentRecord),
}

impl From<ResolvedBrainTarget> for Target {
  fn from(target: ResolvedBrainTarget) -> Self {
    match target {
      ResolvedBrainTarget::Protocol {
        account,
        proxy_url,
        timezone,
      } => Self::Account {
        key: AccountKey {
          provider_id: account.provider_id,
          uuid: account.uuid,
        },
        alias: account.alias,
        proxy: proxy_url,
        timezone,
      },
      ResolvedBrainTarget::External(ext) => Self::External(ext),
    }
  }
}

impl Target {
  pub fn label(&self) -> String {
    match self {
      Self::Account { key, alias, .. } => format!("{alias} ({})", key.provider_id.as_str()),
      Self::External(ext) if ext.kind == ExternalAgentKind::LocalCli => format!("{} (CLI)", ext.name),
      Self::External(ext) => format!("{} ({})", ext.name, ext.model),
    }
  }
}

#[derive(PartialEq)]
pub(crate) struct Source {
  pub id: String,
  pub name: String,
  pub model: String,
  pub targets: Vec<Target>,
  strategy: Option<BrainStrategy>,
}

impl SessionManager {
  pub(crate) async fn workspace_sources(&self) -> (Vec<Source>, Vec<McpServerConfig>) {
    let locked = self.inner.lock().await;
    let store = &locked.store;
    let mut agents = Vec::new();
    for account in &store.accounts {
      let provider = account.provider_id.as_str();
      if let Some(target) = Self::resolve_protocol_brain_target(store, provider, &account.uuid) {
        agents.push(Source {
          id: format!("{provider}:{}", account.uuid),
          name: account.alias.clone(),
          model: format!("已登录 · {provider}"),
          targets: vec![target.into()],
          strategy: None,
        });
      }
    }
    let targets: Vec<Target> = Self::resolve_local_brain_targets(store)
      .into_iter()
      .map(Target::from)
      .collect();
    if !targets.is_empty() {
      let strategy = store.settings.computer_use.local_brain_strategy;
      let mode = if strategy == Some(BrainStrategy::RoundRobin) {
        "轮询"
      } else {
        "优先级"
      };
      agents.push(Source {
        id: "brain".into(),
        name: "自动调度".into(),
        model: format!(
          "{mode} · {}",
          targets.iter().map(Target::label).collect::<Vec<_>>().join("、")
        ),
        targets,
        strategy,
      });
    }
    for ext in store
      .external_agents
      .iter()
      .filter(|e| Self::is_local_usable_external_agent(store, e))
    {
      let cli = ext.kind == ExternalAgentKind::LocalCli;
      agents.push(Source {
        // Preserve the bare UUID stored by existing API sessions.
        id: if cli {
          format!("cli:{}", ext.id)
        } else {
          ext.id.clone()
        },
        name: ext.name.clone(),
        model: if cli {
          "本地 CLI".into()
        } else {
          ext.model.clone()
        },
        targets: vec![Target::External(ext.clone())],
        strategy: None,
      });
    }
    let servers = store
      .settings
      .mcp_servers
      .iter()
      .filter(|s| s.enabled)
      .cloned()
      .collect();
    (agents, servers)
  }

  pub(crate) fn workspace_run_targets(&self, source: &Source) -> Vec<Target> {
    let mut targets = source.targets.clone();
    Self::order_brain_targets(&mut targets, source.strategy, &self.brain_cursor);
    targets
  }
}
