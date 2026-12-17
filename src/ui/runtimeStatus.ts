export interface RuntimeStatus {
  running: boolean;
  enabled: boolean;
  failed: boolean;
  port: number;
  external: number;
  memory: number | null;
  logs: { time: number; source: string; action: string; name: string }[] | null;
}

export function listenerState(status: Pick<RuntimeStatus, "running" | "enabled" | "failed"> | null) {
  if (!status) return "unknown";
  if (status.failed) return "error";
  if (!status.running) return "off";
  return status.enabled ? "on" : "muse";
}

export function formatMemory(bytes?: number | null) {
  if (!bytes) return "—";
  const mb = bytes / 1024 ** 2;
  return mb >= 1024 ? (mb / 1024).toFixed(2) + " GB" : Math.round(mb) + " MB";
}

export function isFailure(action: string) {
  return ["failed", "connectFailed", "bindFailed", "rejected"].includes(action);
}
