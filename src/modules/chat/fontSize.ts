export const CHAT_FONT_SIZE_KEY = "maam.chatFontSize";
export const DEFAULT_CHAT_FONT_SIZE = 16;
export const MIN_CHAT_FONT_SIZE = 12;
export const MAX_CHAT_FONT_SIZE = 24;

export const CHAT_FONT_SIZE_PRESETS = [
  { label: "小", size: 13 },
  { label: "标准", size: 16 },
  { label: "大", size: 18 },
  { label: "特大", size: 20 },
] as const;

export function clampChatFontSize(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CHAT_FONT_SIZE;
  return Math.max(MIN_CHAT_FONT_SIZE, Math.min(MAX_CHAT_FONT_SIZE, Math.round(num)));
}

export function stepChatFontSize(current: number, delta: number): number {
  return clampChatFontSize(current + delta);
}

export function loadChatFontSize(storage: Pick<Storage, "getItem"> | null | undefined): number {
  try {
    const raw = storage?.getItem(CHAT_FONT_SIZE_KEY);
    if (raw == null || raw === "") return DEFAULT_CHAT_FONT_SIZE;
    return clampChatFontSize(raw);
  } catch {
    return DEFAULT_CHAT_FONT_SIZE;
  }
}

export function saveChatFontSize(storage: Pick<Storage, "setItem"> | null | undefined, size: number): number {
  const next = clampChatFontSize(size);
  try {
    storage?.setItem(CHAT_FONT_SIZE_KEY, String(next));
  } catch {
    // ignore storage quota or privacy mode errors
  }
  return next;
}
