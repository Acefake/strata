"""Security helpers: source IP allowlist (loopback + Tailscale) and secret redaction."""
from __future__ import annotations

import ipaddress
import re
from typing import Any

# Allowed source networks: loopback + Tailscale CGNAT (100.64.0.0/10) + Tailscale IPv6 ULA
ALLOWED_NETWORKS = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("fd7a:115c:a1e0::/48"),
)

# Patterns that must never appear unredacted in logs or API responses
_SECRET_LINE_PATTERNS = (
    re.compile(r"(?i)(cookie|set-cookie|authorization|authkey|pass_ticket|sessionid|wxuin|web_session|token|encfilekey)\s*[:=]\s*[^\s,;\"'&}]+"),
    re.compile(r"(?i)([?&](?:token|authkey|pass_ticket|encfilekey|ticket)=)[^&\s\"']+"),
)

_SENSITIVE_KEY_SUBSTRINGS = (
    "cookie",
    "authkey",
    "pass_ticket",
    "sessionid",
    "secret",
    "password",
    "private_key",
    "access_token",
    "refresh_token",
    "encfilekey",
)

SAFE_IDENTIFIER_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$")


def normalize_ip(ip_str: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    raw = (ip_str or "").strip()
    if not raw:
        return None
    # Strip zone index if present (e.g. fe80::1%en0)
    if "%" in raw:
        raw = raw.split("%", 1)[0]
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return None
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        return addr.ipv4_mapped
    return addr


def is_client_ip_allowed(ip_str: str) -> bool:
    """Allow ONLY loopback (127.0.0.0/8, ::1) and Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48)."""
    addr = normalize_ip(ip_str)
    if addr is None:
        return False
    return any(addr in net for net in ALLOWED_NETWORKS)


def classify_client_ip(ip_str: str) -> str:
    addr = normalize_ip(ip_str)
    if addr is None:
        return "invalid"
    if addr.is_loopback:
        return "loopback"
    if addr in ipaddress.ip_network("100.64.0.0/10") or addr in ipaddress.ip_network("fd7a:115c:a1e0::/48"):
        return "tailscale"
    return "blocked"


def is_safe_identifier(value: str) -> bool:
    return bool(value and SAFE_IDENTIFIER_RE.match(value))


def sanitize_log_line(line: str) -> str:
    """Redact any accidental credential/cookie/token strings from process log output."""
    text = str(line or "")
    for pat in _SECRET_LINE_PATTERNS:
        text = pat.sub(lambda m: f"{m.group(1)}=<REDACTED>" if m.lastindex else "<REDACTED>", text)
    return text


def redact_sensitive_payload(obj: Any, _depth: int = 0) -> Any:
    """Recursively strip/redact any sensitive keys before serializing API responses."""
    if _depth > 8:
        return obj
    if isinstance(obj, dict):
        cleaned = {}
        for k, v in obj.items():
            lk = str(k).lower()
            if any(sub in lk for sub in _SENSITIVE_KEY_SUBSTRINGS):
                continue
            cleaned[k] = redact_sensitive_payload(v, _depth + 1)
        return cleaned
    if isinstance(obj, list):
        return [redact_sensitive_payload(item, _depth + 1) for item in obj]
    if isinstance(obj, str) and ("&token=" in obj or "?token=" in obj or "encfilekey=" in obj):
        return sanitize_log_line(obj)
    return obj
