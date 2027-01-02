//! Durable duplicate protection. Media stays in the service's in-memory job cache.
use super::*;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};

pub(super) const RUN_LIMIT: Duration = Duration::from_secs(1800);
pub(super) const RETENTION: Duration = Duration::from_secs(3600);
const STORAGE_ERROR: &str = "idempotency_storage_failed";

pub(super) struct Fingerprint {
  key: [u8; 32],
  payload: [u8; 32],
}

impl Fingerprint {
  pub(super) fn new(
    key: Option<&str>,
    kind: Option<gemini::Kind>,
    prompt: &str,
    files: &[DirectUploadAttachment],
  ) -> Result<Self> {
    let mut hash = Sha256::new();
    hash.update([match kind {
      None => 0,
      Some(gemini::Kind::Image) => 1,
      Some(gemini::Kind::Video) => 2,
    }]);
    // Length prefixes preserve boundaries; references() has already canonicalized each file.
    for part in std::iter::once(prompt).chain(files.iter().map(|f| f.data_base64.as_str())) {
      hash.update((part.len() as u64).to_be_bytes());
      hash.update(part.as_bytes());
    }
    let payload: [u8; 32] = hash.finalize().into();
    let key = match key {
      Some(s) if s.trim().is_empty() || s.chars().count() > 128 => return Err("invalid_idempotency_key"),
      Some(s) => Sha256::new()
        .chain_update(b"explicit")
        .chain_update(s)
        .finalize()
        .into(),
      None => Sha256::new()
        .chain_update(b"automatic")
        .chain_update(payload)
        .finalize()
        .into(),
    };
    Ok(Self { key, payload })
  }
}

pub(super) enum Claim {
  Existing(String),
  New(String, OwnedSemaphorePermit),
}

pub(super) struct Ledger(PathBuf);

// During this process use monotonic time, including across MCP reloads. Only
// records from an earlier process need wall-clock deadlines after a restart.
pub(super) struct Stamp {
  process: &'static str,
  wall: u64,
  elapsed: u64,
}

impl Stamp {
  pub(super) fn now() -> Self {
    use std::{sync::OnceLock, time::Instant};
    static START: OnceLock<(String, Instant)> = OnceLock::new();
    let (process, start) = START.get_or_init(|| (Uuid::new_v4().to_string(), Instant::now()));
    Self {
      process,
      wall: now_ms(),
      elapsed: start.elapsed().as_millis() as u64,
    }
  }
}

impl Ledger {
  pub(super) fn new(dir: &Path, gemini: bool) -> Self {
    Self(dir.join(if gemini {
      "gemini-mcp-jobs.sqlite3"
    } else {
      "muse-mcp-jobs.sqlite3"
    }))
  }

  // IMMEDIATE serializes lookup + insert even across overlapping service instances.
  pub(super) fn claim(&self, request: &Fingerprint, slots: &Arc<Semaphore>, now: Stamp) -> Result<Claim> {
    let mut db = Connection::open(&self.0).map_err(|_| STORAGE_ERROR)?;
    let tx = db
      .transaction_with_behavior(TransactionBehavior::Immediate)
      .map_err(|_| STORAGE_ERROR)?;
    tx.execute_batch(
      "CREATE TABLE IF NOT EXISTS requests (
      request_key BLOB PRIMARY KEY, payload BLOB NOT NULL, job_id TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, process TEXT NOT NULL, deadline INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS expiry ON requests(expires);",
    )
    .map_err(|_| STORAGE_ERROR)?;
    tx.execute(
      "DELETE FROM requests WHERE (process=?1 AND deadline<=?2) OR (process<>?1 AND expires<=?3)",
      params![now.process, now.elapsed, now.wall],
    )
    .map_err(|_| STORAGE_ERROR)?;
    let prior = tx
      .query_row(
        "SELECT job_id, payload FROM requests WHERE request_key=?1",
        [request.key.as_slice()],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)),
      )
      .optional()
      .map_err(|_| STORAGE_ERROR)?;
    let claim = if let Some((id, payload)) = prior {
      if payload != request.payload {
        return Err("idempotency_conflict");
      }
      Claim::Existing(id)
    } else {
      let slot = slots.clone().try_acquire_owned().map_err(|_| "queue_full")?;
      let id = Uuid::new_v4().to_string();
      let ttl = (RUN_LIMIT + RETENTION).as_millis() as u64;
      tx.execute(
        "INSERT INTO requests(request_key,payload,job_id,expires,process,deadline) VALUES(?,?,?,?,?,?)",
        params![
          request.key.as_slice(),
          request.payload.as_slice(),
          id,
          now.wall + ttl,
          now.process,
          now.elapsed + ttl
        ],
      )
      .map_err(|_| STORAGE_ERROR)?;
      Claim::New(id, slot)
    };
    tx.commit().map_err(|_| STORAGE_ERROR)?;
    Ok(claim)
  }

  // If finalization fails, the original crash-safe reservation remains in effect.
  pub(super) fn finish(&self, id: &str, retain: bool, now: Stamp) -> Result<()> {
    let db = Connection::open(&self.0).map_err(|_| STORAGE_ERROR)?;
    if retain {
      db.execute(
        "UPDATE requests SET expires=?1,deadline=?2 WHERE job_id=?3",
        params![
          now.wall + RETENTION.as_millis() as u64,
          now.elapsed + RETENTION.as_millis() as u64,
          id
        ],
      )
    } else {
      db.execute("DELETE FROM requests WHERE job_id=?1", [id])
    }
    .map_err(|_| STORAGE_ERROR)?;
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn root() -> PathBuf {
    let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&path).unwrap();
    path
  }

  #[test]
  fn durable_claims_expire_without_sliding_and_release_unsent_failures() {
    let root = root();
    let at = |t| Stamp {
      process: "first",
      wall: t,
      elapsed: t,
    };
    let slots = Arc::new(Semaphore::new(8));
    let fp = Fingerprint::new(Some("user-key"), None, "private prompt", &[]).unwrap();
    let ledger = Ledger::new(&root, false);
    let Claim::New(id, _) = ledger.claim(&fp, &slots, at(0)).unwrap() else {
      panic!()
    };
    let reopened = Ledger::new(&root, false);
    let forward = Stamp {
      wall: 99_000_000,
      ..at(1)
    };
    assert!(matches!(reopened.claim(&fp, &slots, forward), Ok(Claim::Existing(old)) if old==id));
    let restart = Stamp {
      process: "second",
      wall: 1,
      elapsed: 99_000_000,
    };
    assert!(matches!(reopened.claim(&fp, &slots, restart), Ok(Claim::Existing(old)) if old==id));
    assert!(matches!(reopened.claim(&fp, &slots, at(5_399_999)), Ok(Claim::Existing(old)) if old==id));
    let Claim::New(next, _) = reopened.claim(&fp, &slots, at(5_400_000)).unwrap() else {
      panic!()
    };
    ledger.finish(&next, true, at(5_400_001)).unwrap();
    assert!(matches!(ledger.claim(&fp, &slots, at(9_000_000)),Ok(Claim::Existing(old)) if old==next));
    let Claim::New(last, _) = reopened.claim(&fp, &slots, at(9_000_001)).unwrap() else {
      panic!()
    };
    ledger.finish(&last, false, at(9_000_002)).unwrap();
    assert!(matches!(reopened.claim(&fp, &slots, at(9_000_003)), Ok(Claim::New(..))));
    let contents = fs::read(&ledger.0).unwrap();
    for secret in ["user-key", "private prompt"] {
      assert!(!contents.windows(secret.len()).any(|w| w == secret.as_bytes()));
    }
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn reference_contents_order_and_key_scope() {
    let root = root();
    let file = |name: &str, byte| {
      let mut data = b"\x89PNG\r\n\x1a\n".to_vec();
      data.push(byte);
      fs::write(root.join(name), data).unwrap();
    };
    file("a.png", 1);
    file("b.png", 2);
    file("same.png", 1);
    let digest = |paths: &[&str]| {
      let files = references(
        &root,
        &root,
        paths
          .iter()
          .map(|p| root.join(p).to_string_lossy().into_owned())
          .collect(),
      )
      .unwrap();
      Fingerprint::new(None, None, "test", &files).unwrap().key
    };
    let first = digest(&["a.png", "b.png"]);
    assert_eq!(first, digest(&["same.png", "b.png"]));
    assert_ne!(first, digest(&["b.png", "a.png"]));
    file("a.png", 3);
    assert_ne!(first, digest(&["a.png", "b.png"]));
    for key in ["  ", &"x".repeat(129)] {
      assert!(matches!(
        Fingerprint::new(Some(key), None, "test", &[]),
        Err("invalid_idempotency_key")
      ));
    }
    fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn concurrent_dispatch_and_retries_after_submission() {
    use std::sync::atomic::AtomicUsize;
    let root = root();
    let mgr = Arc::new(SessionManager::new(root.clone()));
    for kind in [None, Some(gemini::Kind::Video)] {
      for outcome in ["timeout_uncertain", "download_failed", "service_disabled", "completed"] {
        let mut service = Service::new_for_test("workshop", &root);
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        Arc::get_mut(&mut service).unwrap().mock_dispatch = Some(Arc::new(move |job| {
          count.fetch_add(1, Ordering::Relaxed);
          job.submitted.store(true, Ordering::Release);
          if outcome == "completed" {
            Ok(Arc::new(Media {
              files: vec![],
              _space: Arc::new(Semaphore::new(1)).try_acquire_owned().unwrap(),
            }))
          } else {
            Err(outcome)
          }
        }));
        let send = || {
          service.start(
            mgr.clone(),
            Generate {
              policy: Default::default(),
              prompt: outcome.into(),
              reference_images: vec![],
              idempotency_key: None,
            },
            kind,
          )
        };
        let results = futures_util::future::join_all((0..8).map(|_| send())).await;
        let permits = service.slots.acquire_many(32).await.unwrap();
        let replay = send().await.unwrap();
        assert_eq!(replay["deduplicated"], true);
        if outcome == "completed" {
          assert_eq!(replay["status"], "completed");
        } else {
          assert_eq!(replay["error"], outcome);
        }
        for result in results {
          assert_eq!(result.unwrap()["jobId"], replay["jobId"]);
        }
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        drop(permits);
      }
    }
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn gemini_concurrent_retries_restart_and_intentional_regeneration() {
    let root = root();
    let service = Service::new_for_test("gemini", &root);
    let mgr = Arc::new(SessionManager::new(root.clone()));
    let workers = service.workers.try_acquire_many(4).unwrap();
    let request = json!({"prompt":"test","kind":"image","idempotencyKey":"one"});
    let send = |args| service.call_gemini(mgr.clone(), "gemini_generate", args);
    let (a, b) = tokio::join!(send(request.clone()), send(request.clone()));
    let (a, b) = (a.unwrap(), b.unwrap());
    assert_eq!(a["jobId"], b["jobId"]);
    assert_eq!(service.jobs.lock().await.len(), 1);
    let other = Service::new_for_test("restarted", &root);
    let replay = other
      .call_gemini(mgr.clone(), "gemini_generate", request.clone())
      .await
      .unwrap();
    assert_eq!(replay["jobId"], a["jobId"]);
    assert_eq!(replay["error"], "previous_result_unavailable");
    assert!(other.jobs.lock().await.is_empty());
    assert_eq!(
      send(json!({"kind":"video","prompt":"test","idempotencyKey":"one"}))
        .await
        .unwrap_err(),
      "idempotency_conflict"
    );
    let explicit = send(json!({"kind":"image","prompt":"test","idempotencyKey":"two"}))
      .await
      .unwrap();
    assert_ne!(explicit["jobId"], a["jobId"]);
    let image = send(json!({"kind":"image","prompt":"test"})).await.unwrap();
    let video = send(json!({"kind":"video","prompt":"test"})).await.unwrap();
    assert_ne!(image["jobId"], explicit["jobId"]);
    assert_ne!(image["jobId"], video["jobId"]);
    let muse = service
      .call(
        mgr.clone(),
        "muse_generate",
        json!({"prompt":"test","idempotencyKey":"one"}),
      )
      .await
      .unwrap();
    assert_ne!(muse["jobId"], a["jobId"]);
    drop(workers);
    let permits = service.slots.acquire_many(32).await.unwrap();
    drop(permits);
    let retry = send(request).await.unwrap();
    assert_ne!(retry["jobId"], a["jobId"]);
    let _done = service.slots.acquire_many(32).await.unwrap();
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
  }

  #[tokio::test]
  async fn rejected_unsent_failures_release_idempotency_claim() {
    use std::sync::atomic::AtomicUsize;
    let root = root();
    let mgr = Arc::new(SessionManager::new(root.clone()));
    for (kind, error) in [
      (None, "accounts_limited"),
      (Some(gemini::Kind::Image), "rate_limited"),
    ] {
      let mut service = Service::new_for_test("workshop", &root);
      let calls = Arc::new(AtomicUsize::new(0));
      let count = calls.clone();
      Arc::get_mut(&mut service).unwrap().mock_dispatch = Some(Arc::new(move |job| {
        count.fetch_add(1, Ordering::Relaxed);
        job.submitted.store(true, Ordering::Release);
        job.submitted.store(false, Ordering::Release);
        Err(error)
      }));
      let send = || {
        service.start(
          mgr.clone(),
          Generate {
            policy: Default::default(),
            prompt: format!("retry-{error}"),
            reference_images: vec![],
            idempotency_key: None,
          },
          kind,
        )
      };
      let first = send().await.unwrap();
      let permits = service.slots.acquire_many(32).await.unwrap();
      drop(permits);
      let retry = send().await.unwrap();
      let permits = service.slots.acquire_many(32).await.unwrap();
      drop(permits);
      assert_ne!(retry["jobId"], first["jobId"]);
      assert!(retry.get("deduplicated").is_none());
      assert_eq!(calls.load(Ordering::Relaxed), 2);
    }
    drop(mgr);
    fs::remove_dir_all(root).unwrap();
  }
}
