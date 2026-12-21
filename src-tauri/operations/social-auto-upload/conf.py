"""Strata never stores account data in the installation directory."""
import os
import shutil
import sys
from pathlib import Path

if sys.platform != "win32":
    os.umask(0o077)
# Use the same relocatable Node executable as Studio for the Playwright driver.
NODE = Path(__file__).resolve().parents[1] / "runtime" / ("node.exe" if os.name == "nt" else "node")
if NODE.is_file():
    os.environ["PLAYWRIGHT_NODEJS_PATH"] = str(NODE)

BASE_DIR = Path(os.environ["STRATA_SAU_DATA"]).resolve(strict=True)
for folder in ("cookies", "logs", "media", "videos", "locks"):
    target = BASE_DIR / folder
    target.mkdir(mode=0o700, exist_ok=True)
    if target.resolve() != target or not target.is_dir():
        raise ValueError("Invalid account data directory")

def browser_path():
    if sys.platform == "win32":
        for name in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"):
            for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
                if os.getenv(key) and (path := Path(os.environ[key]) / name).is_file():
                    return str(path)
    if sys.platform == "darwin":
        for name in ("Google Chrome", "Microsoft Edge", "Chromium"):
            path = Path(f"/Applications/{name}.app/Contents/MacOS/{name}")
            if path.is_file():
                return str(path)
    return shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("microsoft-edge")

LOCAL_CHROME_PATH = browser_path()
CHANNEL = "msedge" if LOCAL_CHROME_PATH and "edge" in LOCAL_CHROME_PATH.lower() else "chrome"
LOCAL_CHROME_HEADLESS = True
DEBUG_MODE = False
YT_PROXY = None
BROWSER_LAUNCH_ARGS = []


def chromium_launch_kwargs(**extra):
    opts = dict(extra)
    if LOCAL_CHROME_PATH:
        opts["executable_path"] = LOCAL_CHROME_PATH
    else:
        opts["channel"] = CHANNEL
    return opts
