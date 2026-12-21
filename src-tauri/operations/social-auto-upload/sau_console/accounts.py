"""Account discovery, async keepalive orchestration, and detached studio launcher."""
from __future__ import annotations

import asyncio
import os
import stat
import subprocess
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from sau_console.config import (
    BASE_DIR,
    COOKIES_DIR,
    PLATFORM_LABELS,
    QR_LOGIN_PLATFORMS,
    SAU_OPEN_BIN,
    STUDIO_OPEN_PLATFORMS,
)
from sau_console.locks import is_account_locked
from sau_console.security import is_safe_identifier
from sau_keepalive import load_keepalive_status, parse_cookie_filename, run_keepalive


def _mtime_iso(path: Path) -> str:
    try:
        ts = path.stat().st_mtime
        return datetime.fromtimestamp(ts).astimezone().isoformat(timespec="seconds")
    except OSError:
        return ""


def _mode_octal(path: Path) -> str:
    try:
        return oct(stat.S_IMODE(path.stat().st_mode))
    except OSError:
        return ""


def list_accounts(tencent_queue_service=None) -> dict[str, Any]:
    """Scan cookies/*.json (metadata only, ZERO cookie contents) and merge keepalive status."""
    keepalive_data = load_keepalive_status()
    ka_accounts = keepalive_data.get("accounts") or {}

    accounts: list[dict[str, Any]] = []
    if COOKIES_DIR.exists():
        for cf in sorted(COOKIES_DIR.glob("*.json")):
            parsed = parse_cookie_filename(cf)
            if not parsed:
                continue
            platform, account = parsed
            key = f"{platform}_{account}"
            ka_entry = ka_accounts.get(key) or {}
            valid_flag = ka_entry.get("valid")
            if valid_flag is True:
                state = "valid"
                state_label = "有效"
            elif valid_flag is False:
                state = "expired"
                state_label = "已失效"
            else:
                state = "unknown"
                state_label = "未知"

            profile = None
            if platform == "tencent" and tencent_queue_service is not None:
                profile = tencent_queue_service.get_cached_profile(account)

            try:
                file_size = cf.stat().st_size
            except OSError:
                file_size = 0

            accounts.append(
                {
                    "id": key,
                    "platform": platform,
                    "platform_label": PLATFORM_LABELS.get(platform, platform),
                    "account": account,
                    "nickname": (profile or {}).get("nickname") or ("知止集" if (platform == "tencent" and account == "main") else ""),
                    "fans_count": (profile or {}).get("fans_count"),
                    "feeds_count": (profile or {}).get("feeds_count"),
                    "avatar_url": (profile or {}).get("avatar_url"),
                    "state": state,
                    "state_label": state_label,
                    "valid": valid_flag,
                    "state_updated_at": _mtime_iso(cf),
                    "state_size_bytes": file_size,
                    "state_mode": _mode_octal(cf),
                    "last_keepalive_at": ka_entry.get("checked_at"),
                    "last_keepalive_status": ka_entry.get("status") or "未巡检",
                    "busy": is_account_locked(platform, account),
                    "can_open_studio": platform in STUDIO_OPEN_PLATFORMS,
                    "can_qr_login": platform in QR_LOGIN_PLATFORMS,
                }
            )

    return {
        "total": len(accounts),
        "valid_count": sum(1 for a in accounts if a["state"] == "valid"),
        "expired_count": sum(1 for a in accounts if a["state"] == "expired"),
        "unknown_count": sum(1 for a in accounts if a["state"] == "unknown"),
        "last_keepalive_at": keepalive_data.get("updated_at"),
        "last_keepalive_source": keepalive_data.get("source"),
        "accounts": accounts,
        "supported_qr_platforms": [
            {"platform": p, "label": PLATFORM_LABELS.get(p, p)} for p in QR_LOGIN_PLATFORMS
        ],
    }


def launch_studio_detached(platform: str, account: str = "main", *, drafts: bool = False) -> dict[str, Any]:
    """Launch sau_open.py in a fully detached session so restarting console/Orca never closes Chrome."""
    if platform not in STUDIO_OPEN_PLATFORMS:
        raise ValueError(f"不支持打开后台的平台: {platform}")
    if not is_safe_identifier(account):
        raise ValueError("非法账号别名")

    cookie_file = COOKIES_DIR / f"{platform}_{account}.json"
    if not cookie_file.exists():
        raise FileNotFoundError(f"未找到 {platform}/{account} 的登录态文件，请先扫码登录。")

    import sys
    python_bin = sys.executable
    cmd = [str(python_bin), str(SAU_OPEN_BIN), platform, "--account", account]
    if platform == "tencent" and drafts:
        cmd.append("--drafts")

    env = os.environ.copy()

    proc = subprocess.Popen(
        cmd,
        cwd=str(SAU_OPEN_BIN.parent),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )
    return {
        "launched": True,
        "pid": proc.pid,
        "platform": platform,
        "account": account,
        "drafts": bool(drafts),
        "detached": True,
        "message": f"已独立进程拉起 {PLATFORM_LABELS.get(platform, platform)}（{account}）{'草稿箱' if drafts else '创作者后台'}（PID {proc.pid}）",
    }


class KeepaliveManager:
    """Async background runner for on-demand keepalive/check requests."""

    def __init__(self, tencent_queue_service=None) -> None:
        self._lock = threading.Lock()
        self._running = False
        self._started_at: str | None = None
        self._finished_at: str | None = None
        self._target: str = "all"
        self._last_result: dict[str, Any] | None = None
        self._last_error: str | None = None
        self._tencent_queue = tencent_queue_service

    def status(self) -> dict[str, Any]:
        persisted = load_keepalive_status()
        with self._lock:
            return {
                "running": self._running,
                "target": self._target,
                "started_at": self._started_at,
                "finished_at": self._finished_at,
                "last_error": self._last_error,
                "last_result": self._last_result,
                "persisted": persisted,
            }

    def trigger(self, platform: str | None = None, account: str | None = None) -> tuple[bool, dict[str, Any]]:
        if platform and not is_safe_identifier(platform):
            raise ValueError("非法平台名称")
        if account and not is_safe_identifier(account):
            raise ValueError("非法账号名称")

        with self._lock:
            if self._running:
                return False, self.status()
            self._running = True
            self._started_at = datetime.now().astimezone().isoformat(timespec="seconds")
            self._finished_at = None
            self._last_error = None
            self._target = f"{platform}/{account}" if (platform and account) else (platform or "all")

        def _worker():
            try:
                res = asyncio.run(
                    run_keepalive(
                        platform_filter=platform,
                        account_filter=account,
                        source="console",
                        lock_timeout=5.0,
                    )
                )
                if self._tencent_queue is not None and (not platform or platform == "tencent"):
                    self._tencent_queue.invalidate(account)
                with self._lock:
                    self._last_result = res
            except Exception as exc:
                with self._lock:
                    self._last_error = f"{type(exc).__name__}: {str(exc)[:180]}"
            finally:
                with self._lock:
                    self._running = False
                    self._finished_at = datetime.now().astimezone().isoformat(timespec="seconds")

        thread = threading.Thread(target=_worker, name="sau-keepalive-worker", daemon=True)
        thread.start()
        return True, self.status()
