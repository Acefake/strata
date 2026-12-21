"""Real-time in-memory web QR login manager for Tencent and other SAU QR platforms."""
from __future__ import annotations

import asyncio
from utils import yybox_login as login_wait
import base64
import importlib
import os
import secrets
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from playwright.async_api import async_playwright

from sau_console.config import COOKIES_DIR, PLATFORM_LABELS, QR_LOGIN_PLATFORMS
from sau_console.locks import AccountLockBusy, account_file_lock
from sau_console.security import is_safe_identifier, sanitize_log_line
from sau_keepalive import save_keepalive_status


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _decode_data_url(data_url: str) -> tuple[bytes, str] | None:
    if not data_url or not data_url.startswith("data:image/") or "," not in data_url:
        return None
    header, encoded = data_url.split(",", 1)
    ctype = header.split(";")[0].replace("data:", "", 1).strip() or "image/png"
    try:
        return base64.b64decode(encoded), ctype
    except Exception:
        return None


def _cleanup_qr_files(platform: str, account: str, tracked_paths: set[Path]) -> None:
    for p in list(tracked_paths):
        try:
            if p.exists():
                p.unlink()
        except OSError:
            pass
    tracked_paths.clear()
    # Also clean any stray qrcode png left by upstream uploader in cookies/
    if COOKIES_DIR.exists():
        prefix = f"{platform}_{account}_"
        for f in COOKIES_DIR.glob(f"{prefix}*qrcode*.png"):
            try:
                f.unlink()
            except OSError:
                pass


@dataclass
class QRLoginSession:
    session_id: str
    platform: str
    account: str
    status: str = "starting"  # starting | waiting_scan | scanned | succeeded | failed | cancelled | timeout
    message: str = "正在启动无头浏览器获取登录二维码..."
    created_at: str = field(default_factory=_now_iso)
    updated_at: str = field(default_factory=_now_iso)
    qr_version: int = 0
    qr_token: str = ""
    qr_bytes: bytes | None = None
    qr_content_type: str = "image/png"
    cancel_requested: bool = False
    tracked_files: set[Path] = field(default_factory=set)

    def to_public_dict(self) -> dict[str, Any]:
        has_qr = self.qr_bytes is not None and self.status in ("waiting_scan", "scanned")
        return {
            "session_id": self.session_id,
            "platform": self.platform,
            "platform_label": PLATFORM_LABELS.get(self.platform, self.platform),
            "account": self.account,
            "status": self.status,
            "message": sanitize_log_line(self.message),
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "qr_version": self.qr_version,
            "has_qr": has_qr,
            "qr_url": (
                f"/api/login/sessions/{self.session_id}/qr?v={self.qr_version}&k={self.qr_token}"
                if has_qr
                else None
            ),
        }


class QRLoginManager:
    """Manages interactive QR login sessions with in-memory QR delivery and strict temp cleanup."""

    def __init__(self, tencent_queue_service=None) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, QRLoginSession] = {}
        self._tencent_queue = tencent_queue_service

    def _prune_old_sessions(self) -> None:
        if len(self._sessions) <= 20:
            return
        done_ids = [
            sid
            for sid, sess in self._sessions.items()
            if sess.status in ("succeeded", "failed", "cancelled", "timeout")
        ]
        for sid in done_ids[:-10]:
            self._sessions.pop(sid, None)

    def _update_qr(self, sess: QRLoginSession, raw_bytes: bytes, content_type: str = "image/png", disk_path: str | None = None) -> None:
        with self._lock:
            sess.qr_bytes = raw_bytes
            sess.qr_content_type = content_type
            sess.qr_version += 1
            sess.qr_token = secrets.token_urlsafe(12)
            if sess.status == "starting":
                sess.status = "waiting_scan"
                sess.message = "请使用手机扫码登录（二维码过期会自动刷新）"
            sess.updated_at = _now_iso()
            if disk_path:
                p = Path(disk_path)
                sess.tracked_files.add(p)
                # Delete temporary QR file immediately since bytes are already held in memory
                try:
                    if p.exists():
                        p.unlink()
                except OSError:
                    pass

    def _set_state(self, sess: QRLoginSession, status: str, message: str, *, clear_qr: bool = False) -> None:
        with self._lock:
            sess.status = status
            sess.message = message
            sess.updated_at = _now_iso()
            if clear_qr:
                sess.qr_bytes = None
                sess.qr_token = ""

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            sess = self._sessions.get(session_id)
            return sess.to_public_dict() if sess else None

    def get_qr_image(self, session_id: str, token: str | None = None) -> tuple[bytes, str] | None:
        with self._lock:
            sess = self._sessions.get(session_id)
            if not sess or not sess.qr_bytes:
                return None
            if token and sess.qr_token and token != sess.qr_token:
                return None
            return sess.qr_bytes, sess.qr_content_type

    def cancel_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            sess = self._sessions.get(session_id)
            if not sess:
                return None
            sess.cancel_requested = True
            if sess.status in ("starting", "waiting_scan", "scanned"):
                sess.status = "cancelled"
                sess.message = "已取消扫码登录"
                sess.qr_bytes = None
                sess.qr_token = ""
                sess.updated_at = _now_iso()
            return sess.to_public_dict()

    def start_session(self, platform: str, account: str = "main") -> dict[str, Any]:
        platform = str(platform or "").strip().lower()
        account = str(account or "main").strip()
        if platform not in QR_LOGIN_PLATFORMS:
            raise ValueError(f"当前网页扫码暂不支持平台: {platform}")
        if not is_safe_identifier(account):
            raise ValueError("账号别名只能包含字母、数字、下划线或短横线")

        with self._lock:
            # Reuse/reject if an active session already runs for the same platform+account
            for existing in self._sessions.values():
                if (
                    existing.platform == platform
                    and existing.account == account
                    and existing.status in ("starting", "waiting_scan", "scanned")
                ):
                    return existing.to_public_dict()

            self._prune_old_sessions()
            sid = secrets.token_hex(8)
            sess = QRLoginSession(session_id=sid, platform=platform, account=account)
            self._sessions[sid] = sess

        thread = threading.Thread(
            target=self._run_session_thread,
            args=(sess,),
            name=f"sau-qr-{platform}-{account}",
            daemon=platform != "bilibili",
        )
        thread.start()
        return sess.to_public_dict()

    def _run_session_thread(self, sess: QRLoginSession) -> None:
        cookie_file = COOKIES_DIR / f"{sess.platform}_{sess.account}.json"
        cookie_file.parent.mkdir(parents=True, exist_ok=True)
        try:
            with account_file_lock(sess.platform, sess.account, timeout=3.0, owner="qr_login"):
                if sess.platform == "bilibili":
                    from uploader.bilibili_uploader.runtime import scan
                    scan(self, sess, cookie_file)
                elif sess.platform == "tencent":
                    asyncio.run(self._run_tencent_qr_login(sess, cookie_file))
                else:
                    asyncio.run(self._run_generic_qr_login(sess, cookie_file))
        except AccountLockBusy as exc:
            self._set_state(sess, "failed", str(exc), clear_qr=True)
        except Exception as exc:
            if not sess.cancel_requested:
                self._set_state(sess, "failed", f"登录流程异常: {type(exc).__name__}: {str(exc)[:160]}", clear_qr=True)
        finally:
            _cleanup_qr_files(sess.platform, sess.account, sess.tracked_files)
            with self._lock:
                if sess.status not in ("waiting_scan", "scanned"):
                    sess.qr_bytes = None
                    sess.qr_token = ""

    async def _run_tencent_qr_login(self, sess: QRLoginSession, cookie_file: Path) -> None:
        """Tencent Channels QR login with in-memory QR capture, iframe expiry refresh, and atomic 0600 save."""
        from uploader.tencent_uploader.main import (
            TENCENT_LOGIN_URL, TENCENT_HOME_URL,
            _build_launch_kwargs,
            _extract_tencent_qrcode_src,
            _is_tencent_login_completed,
            _is_tencent_qrcode_expired,
            _is_tencent_qrcode_scanned,
            _refresh_tencent_qrcode,
            cookie_auth,
        )

        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(**_build_launch_kwargs(headless=True))
            context = await browser.new_context()
            try:
                page = await context.new_page()
                await page.goto(TENCENT_LOGIN_URL, timeout=60000, wait_until="domcontentloaded")

                last_src = ""
                # Wait up to 20s for initial QR code
                for _ in range(10):
                    if sess.cancel_requested:
                        return
                    try:
                        src = await _extract_tencent_qrcode_src(page)
                        decoded = _decode_data_url(src)
                        if decoded:
                            last_src = src
                            self._update_qr(sess, decoded[0], decoded[1])
                            break
                    except Exception:
                        await asyncio.sleep(1.5)

                if not last_src:
                    self._set_state(sess, "failed", "未能获取到视频号登录二维码，请稍后重试", clear_qr=True)
                    return

                deadline = time.monotonic() + 300  # 5 minutes max
                last_refresh_check = time.monotonic()
                while time.monotonic() < deadline:
                    if sess.cancel_requested:
                        return

                    if await _is_tencent_login_completed(page):
                        self._set_state(sess, "scanned", "扫码成功，正在校验并安全保存登录态...", clear_qr=True)
                        await login_wait.ready(context, "tencent")
                        tmp_file = cookie_file.with_name(f".{cookie_file.name}.tmp.{os.getpid()}")
                        try:
                            await context.storage_state(path=str(tmp_file))
                            os.chmod(tmp_file, 0o600)
                            os.replace(tmp_file, cookie_file)
                            os.chmod(cookie_file, 0o600)
                        finally:
                            if tmp_file.exists():
                                try:
                                    tmp_file.unlink()
                                except OSError:
                                    pass

                        if await login_wait.verify(browser, cookie_file, TENCENT_HOME_URL,
                                                   'button.weui-desktop-btn:has-text("发表视频")', cookie_auth):
                            save_keepalive_status(
                                [
                                    {
                                        "platform": "tencent",
                                        "account": sess.account,
                                        "valid": True,
                                        "status": "qr_login_refreshed",
                                        "checked_at": _now_iso(),
                                    }
                                ],
                                source="qr_login",
                                merge_existing=True,
                            )
                            if self._tencent_queue is not None:
                                self._tencent_queue.invalidate(sess.account)
                            self._set_state(sess, "succeeded", "微信视频号登录成功，会话已保存到本机。", clear_qr=True)
                            return
                        self._set_state(sess, "failed", "扫码流程结束，但登录后校验未通过，请重试", clear_qr=True)
                        return

                    # Check scanned tip (main page & qrconnect iframe)
                    scanned = await _is_tencent_qrcode_scanned(page)
                    if not scanned:
                        for fr in page.frames:
                            if "open.weixin.qq.com/connect/qrconnect" in (fr.url or ""):
                                try:
                                    tip = fr.locator('text=扫描成功, text=已扫码, text=请在微信中点击确认').first
                                    if await tip.count() and await tip.is_visible():
                                        scanned = True
                                        break
                                except Exception:
                                    pass
                    if scanned and sess.status != "scanned":
                        self._set_state(sess, "scanned", "已扫码，请在手机微信上点击确认登录")

                    # Check expired QR (main page & qrconnect iframe)
                    expired = await _is_tencent_qrcode_expired(page)
                    iframe_expired_btn = None
                    if not expired:
                        for fr in page.frames:
                            if "open.weixin.qq.com/connect/qrconnect" in (fr.url or ""):
                                try:
                                    for sel in (
                                        'text=二维码已过期',
                                        'text=已失效',
                                        'a:has-text("刷新")',
                                        'button:has-text("刷新")',
                                    ):
                                        loc = fr.locator(sel).first
                                        if await loc.count() and await loc.is_visible():
                                            expired = True
                                            iframe_expired_btn = loc
                                            break
                                except Exception:
                                    pass

                    if expired:
                        self._set_state(sess, "waiting_scan", "二维码已过期，正在自动刷新...")
                        try:
                            if iframe_expired_btn is not None:
                                await iframe_expired_btn.click(timeout=4000)
                            else:
                                await _refresh_tencent_qrcode(page)
                            await asyncio.sleep(1.5)
                        except Exception:
                            await page.reload(wait_until="domcontentloaded", timeout=30000)
                            await asyncio.sleep(2.5)
                        try:
                            new_src = await _extract_tencent_qrcode_src(page)
                            decoded = _decode_data_url(new_src)
                            if decoded:
                                last_src = new_src
                                self._update_qr(sess, decoded[0], decoded[1])
                                self._set_state(sess, "waiting_scan", "二维码已自动刷新，请使用微信扫码")
                        except Exception:
                            pass
                    elif time.monotonic() - last_refresh_check >= 6.0:
                        # Detect silent QR src rotation (e.g. iframe auto-refreshed)
                        last_refresh_check = time.monotonic()
                        try:
                            cur_src = await asyncio.wait_for(_extract_tencent_qrcode_src(page), 0.25 if login_wait.enabled() else None)
                            if cur_src and cur_src != last_src:
                                decoded = _decode_data_url(cur_src)
                                if decoded:
                                    last_src = cur_src
                                    self._update_qr(sess, decoded[0], decoded[1])
                        except Exception:
                            pass

                    await asyncio.sleep(login_wait.delay(2.0))

                self._set_state(sess, "timeout", "等待扫码登录超时（5 分钟），请重新发起", clear_qr=True)
            finally:
                try:
                    await context.close()
                except Exception:
                    pass
                try:
                    await browser.close()
                except Exception:
                    pass

    async def _run_generic_qr_login(self, sess: QRLoginSession, cookie_file: Path) -> None:
        """Delegate QR login to other SAU uploaders that support qrcode_callback."""
        platform_map = {
            "douyin": ("uploader.douyin_uploader.main", "douyin_cookie_gen"),
            "xiaohongshu": ("uploader.xiaohongshu_uploader.main", "xiaohongshu_cookie_gen"),
            "kuaishou": ("uploader.ks_uploader.main", "get_ks_cookie"),
            "weibo": ("uploader.weibo_uploader.main", "weibo_cookie_gen"),
            "baijiahao": ("uploader.baijiahao_uploader.main", "baijiahao_cookie_gen"),
            "alipay": ("uploader.alipay_uploader.main", "alipay_cookie_gen"),
            "hupu": ("uploader.hupu_uploader.main", "hupu_cookie_gen"),
        }
        mod_name, fn_name = platform_map[sess.platform]
        mod = importlib.import_module(mod_name)
        cookie_gen = getattr(mod, fn_name)

        async def _on_qr(payload: dict) -> None:
            if sess.cancel_requested:
                raise asyncio.CancelledError("user cancelled")
            disk_path = payload.get("image_path")
            data_url = payload.get("image_data_url") or ""
            decoded = _decode_data_url(data_url)
            if decoded:
                self._update_qr(sess, decoded[0], decoded[1], disk_path=disk_path)
            elif disk_path and Path(disk_path).is_file():
                raw = Path(disk_path).read_bytes()
                self._update_qr(sess, raw, "image/png", disk_path=disk_path)

        try:
            result = await cookie_gen(
                str(cookie_file),
                qrcode_callback=_on_qr,
                headless=True,
            )
        except asyncio.CancelledError:
            self._set_state(sess, "cancelled", "已取消扫码登录", clear_qr=True)
            return

        ok = bool(result.get("success")) if isinstance(result, dict) else bool(result)
        if ok and cookie_file.exists():
            os.chmod(cookie_file, 0o600)
            save_keepalive_status(
                [
                    {
                        "platform": sess.platform,
                        "account": sess.account,
                        "valid": True,
                        "status": "qr_login_refreshed",
                        "checked_at": _now_iso(),
                    }
                ],
                source="qr_login",
                merge_existing=True,
            )
            self._set_state(sess, "succeeded", f"{PLATFORM_LABELS.get(sess.platform, sess.platform)} 登录成功，Cookie 已按 0600 权限落盘！", clear_qr=True)
        else:
            msg = result.get("message", "登录失败或超时") if isinstance(result, dict) else "登录失败"
            self._set_state(sess, "failed", str(msg), clear_qr=True)
