import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker, { RelayDropDO } from "./src/index.js";

const secret = "a".repeat(32);
function request(token, method = "PUT") {
  return new Request("https://relay.internal/cloud", {
    method, headers: { "x-sync-token": token }, body: method === "PUT" ? "{}" : undefined,
  });
}

test("new cloud slots require a configured secret and follow rotation", async () => {
  const env = {};
  const data = new Map();
  const storage = {
    get: key => data.get(key),
    put: (key, value) => typeof key === "string" ? data.set(key, value) : Object.entries(key).forEach(([k,v]) => data.set(k,v)),
    deleteAlarm() {},
  };
  const relay = new RelayDropDO({ storage }, env);
  assert.equal((await relay.fetch(request(secret))).status, 503);
  env.CLOUD_SYNC_TOKEN = "short123";
  assert.equal((await relay.fetch(request("short123"))).status, 503);
  env.CLOUD_SYNC_TOKEN = secret;
  assert.equal((await relay.fetch(request("b".repeat(32)))).status, 403);
  assert.equal(data.size, 0);
  assert.equal((await relay.fetch(request(secret))).status, 200);
  env.CLOUD_SYNC_TOKEN = "c".repeat(32);
  assert.equal((await relay.fetch(request(secret, "DELETE"))).status, 403);
  assert.equal((await relay.fetch(request(env.CLOUD_SYNC_TOKEN, "HEAD"))).status, 200);
});

test("legacy metadata cannot restore a revoked deployment secret", async () => {
  const revoked = "r".repeat(32);
  const tokenHash = createHash("sha256").update(revoked).digest("hex");
  const env = { CLOUD_SYNC_TOKEN: secret };
  const relay = new RelayDropDO({ storage: { get: () => ({ tokenHash }) } }, env);
  assert.equal((await relay.fetch(request(revoked, "DELETE"))).status, 403);
  assert.equal((await relay.fetch(request(secret, "HEAD"))).status, 200);
  delete env.CLOUD_SYNC_TOKEN;
  assert.equal((await relay.fetch(request(revoked, "HEAD"))).status, 503);
});

test("explicit per-slot migration preserves the original token", async () => {
  const tokenHash = createHash("sha256").update("existing").digest("hex");
  const relay = new RelayDropDO({ storage: { get: () => ({tokenHash}) } }, { CLOUD_SYNC_TOKEN: secret, LEGACY_SLOT_TOKENS: "true" });
  assert.equal((await relay.fetch(request(secret, "DELETE"))).status, 403);
  assert.equal((await relay.fetch(request("existing", "HEAD"))).status, 200);
});

test("rate limit applies before slot access", async () => {
  const response = await worker.fetch(new Request("https://example.com/v1/cloud/test"), {
    CLOUD_LIMIT: { limit: () => ({success: false}) },
  });
  assert.equal(response.status, 429);
});
