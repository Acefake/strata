export const GROUP_HEADER_MAX_AVATARS = 5;

export interface GroupHeaderAvatarSlice<T> {
  visible: T[];
  overflowCount: number;
}

export function sliceGroupHeaderMembers<T>(
  members: readonly T[],
  maxVisible = GROUP_HEADER_MAX_AVATARS
): GroupHeaderAvatarSlice<T> {
  const limit = Math.max(1, Math.floor(maxVisible));
  if (members.length <= limit) {
    return { visible: members.slice(), overflowCount: 0 };
  }
  return {
    visible: members.slice(0, limit),
    overflowCount: members.length - limit,
  };
}

export function normalizeAvatarMotionCacheFile(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (!/^avatar_[A-Za-z0-9_-]+_[0-9a-f]{8}\.(mp4|webm)$/i.test(trimmed)) return null;
  return trimmed;
}

export interface HeaderCenterStatus {
  busy: boolean;
  label: string;
}

export function resolveDirectHeaderStatus(opts: {
  busy: boolean;
  toolLabel?: string | null;
  idleLabel: string;
  workingLabel: string;
}): HeaderCenterStatus {
  if (opts.busy) {
    const cleanTool = opts.toolLabel?.trim();
    return {
      busy: true,
      label: cleanTool || opts.workingLabel,
    };
  }
  return {
    busy: false,
    label: opts.idleLabel,
  };
}

export function resolveGroupHeaderStatus(opts: {
  busySenders: readonly string[];
  memberCount: number;
  idleLabel: string;
  singleWorkingLabel: (sender: string) => string;
  multiWorkingLabel: (count: number) => string;
}): HeaderCenterStatus {
  const unique = Array.from(new Set(opts.busySenders.map((s) => s.trim()).filter(Boolean)));
  if (unique.length === 1) {
    return { busy: true, label: opts.singleWorkingLabel(unique[0]) };
  }
  if (unique.length > 1) {
    return { busy: true, label: opts.multiWorkingLabel(unique.length) };
  }
  return { busy: false, label: opts.idleLabel };
}
