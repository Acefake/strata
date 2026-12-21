const path = require("node:path");
const os = require("node:os");

// Native launches use Tauri's data_dir, shared with the read-only reports.
function workspaceDir(platform = process.platform, env = process.env, home = os.homedir()) {
  if (env.STRATA_YYBOX_DIR) return env.STRATA_YYBOX_DIR;
  if (platform === "win32")
    return path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "yybox");
  if (platform === "darwin")
    return path.posix.join(home, "Library", "Application Support", "yybox");
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, ".local/share"), "yybox");
}

function pythonFor(service, script, cwd, platform = process.platform, env = process.env) {
  const windows = platform === "win32";
  if (service !== "sau") {
    if (env.YYBOX_PYTHON) return env.YYBOX_PYTHON;
    const local = windows
      ? path.win32.join(cwd, ".venv", "Scripts", "python.exe")
      : path.posix.join(cwd, ".venv", "bin", "python");
    if (require("node:fs").statSync(local, { throwIfNoEntry: false })?.isFile()) return local;
    return windows ? "python" : "python3";
  }
  const venv = script === "sau_mcp.py" ? ".venv-mcp" : ".venv";
  return windows
    ? path.win32.join(cwd, venv, "Scripts", "python.exe")
    : path.posix.join(cwd, venv, "bin", "python");
}

function isKeyframe(root, file, paths = path) {
  if (!paths.isAbsolute(file) || !file.startsWith(root + paths.sep)) return false;
  const relative = paths.relative(root, file);
  return !paths.isAbsolute(relative) && !relative.startsWith(".." + paths.sep) &&
    paths.basename(paths.dirname(file)) === "keyframes" &&
    /^kf_[^/:\\]+\.jpg$/.test(paths.basename(file));
}

function dailyTimer(run) {
  let last;
  return (now) => {
    const minute = now.getMinutes();
    if (now.getHours() !== 23 || ![50, 55, 59].includes(minute)) return;
    const slot = now.toDateString() + minute;
    if (last === slot) return;
    last = slot;
    run();
  };
}

module.exports = { workspaceDir, pythonFor, isKeyframe, dailyTimer };
