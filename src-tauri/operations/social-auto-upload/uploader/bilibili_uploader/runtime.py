"""Only execute the checksum-verified CLI included by the desktop build."""
import os
import subprocess
from pathlib import Path

from conf import BASE_DIR


def binary():
    path = Path(__file__).resolve().parents[3] / "runtime" / ("biliup.exe" if os.name == "nt" else "biliup")
    if not path.is_file():
        raise FileNotFoundError("安装包未包含此平台的 Biliup")
    return str(path)


def run_biliup_command(arguments, interactive=False):
    return subprocess.run([binary(), *arguments], cwd=BASE_DIR, check=False,
                          capture_output=not interactive, text=True, encoding="utf-8",
                          errors="replace", timeout=850)


def scan(manager, session, destination):
    import json
    import tempfile
    import time

    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        target = Path(folder) / "cookies.json"
        image = Path(folder) / "qrcode.png"
        with subprocess.Popen([binary(), "-u", str(target), "auth", "login", "--method", "qrcode"],
                              cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as child:
            try:
                deadline = time.monotonic() + 180
                previous = None
                while child.poll() is None:
                    if session.cancel_requested:
                        return
                    if time.monotonic() > deadline:
                        manager._set_state(session, "timeout", "扫码超时", clear_qr=True)
                        return
                    if image.is_file():
                        data = image.read_bytes()
                        if data != previous and data.startswith(b"\x89PNG") and b"IEND" in data:
                            manager._update_qr(session, data)
                            previous = data
                    time.sleep(0.25)
                if session.cancel_requested:
                    return
                if child.returncode or not json.loads(target.read_text(encoding="utf-8")):
                    raise ValueError("B 站登录未完成")
                target.chmod(0o600)
                target.replace(destination)
                manager._set_state(session, "succeeded", "哔哩哔哩登录成功", clear_qr=True)
            finally:
                if child.poll() is None:
                    child.kill()
