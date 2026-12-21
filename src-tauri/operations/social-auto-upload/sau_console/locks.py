"""Per-account file locking using fcntl.flock to prevent concurrent cookie/browser races."""
from __future__ import annotations

from sau_console import filelock as fcntl
import os
import re
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

_SAFE_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def account_lock_path(platform: str, account: str) -> Path:
    p = _SAFE_RE.sub("_", str(platform).strip().lower()) or "unknown"
    a = _SAFE_RE.sub("_", str(account).strip()) or "main"
    from conf import BASE_DIR
    folder = BASE_DIR / "locks"
    if os.name == "posix" and BASE_DIR == Path.home() / "tools/social-auto-upload":
        folder = Path("/tmp")  # coordinate with the original launchd collector
    return folder / f"sau_{p}_{a}.lock"


def _open(path, flags):
    fd = os.open(path, flags | getattr(os, "O_NOFOLLOW", 0), 0o600)
    if os.name == "posix":
        import stat
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.getuid():
            os.close(fd)
            raise PermissionError("Invalid lock file")
    return fd


class AccountLockBusy(RuntimeError):
    """Raised when an account lock cannot be acquired within the timeout."""


@contextmanager
def account_file_lock(
    platform: str,
    account: str,
    *,
    timeout: float = 0.0,
    poll_interval: float = 0.2,
    owner: str = "",
) -> Iterator[Path]:
    """Acquire an advisory exclusive flock for (platform, account).

    timeout == 0.0 -> non-blocking (raises AccountLockBusy immediately if busy).
    timeout > 0.0  -> waits up to `timeout` seconds before raising AccountLockBusy.
    timeout < 0.0  -> blocks indefinitely until lock is acquired.
    """
    lock_path = account_lock_path(platform, account)
    fd = _open(lock_path, os.O_CREAT | os.O_RDWR)
    try:
        try:
            if os.name == "posix":
                os.fchmod(fd, 0o600)
        except OSError:
            pass

        deadline = None if timeout < 0 else (time.monotonic() + timeout)
        while True:
            try:
                flags = fcntl.LOCK_EX if timeout < 0 else (fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(fd, flags)
                break
            except BlockingIOError:
                if deadline is not None and time.monotonic() >= deadline:
                    raise AccountLockBusy(
                        f"账号 {platform}/{account} 正忙（另一个保活、扫码或发布任务正在运行）"
                    )
                time.sleep(poll_interval)

        try:
            os.ftruncate(fd, 0)
            info = f"pid={os.getpid()} owner={owner or 'sau'} ts={int(time.time())}\n"
            os.write(fd, info.encode("utf-8"))
        except OSError:
            pass

        yield lock_path
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        except OSError:
            pass
        try:
            os.close(fd)
        except OSError:
            pass


def is_account_locked(platform: str, account: str) -> bool:
    """Return True if another process currently holds the account lock."""
    lock_path = account_lock_path(platform, account)
    if not lock_path.exists():
        return False
    fd = _open(lock_path, os.O_RDWR)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fd, fcntl.LOCK_UN)
            return False
        except BlockingIOError:
            return True
    finally:
        os.close(fd)
