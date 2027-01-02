"""Only return the fields needed by Studio queries."""
import argparse
import asyncio
import importlib

from sau_console.security import SAFE_IDENTIFIER_RE
from sau_console.locks import account_file_lock

from conf import BASE_DIR as ROOT


class Invalid(Exception):
    pass


def select(rows, fields):
    return [{k: row[k] for k in fields.split() if isinstance(row.get(k), (str, int, float, bool))}
            for row in rows]


def run(name, args):
    if name == "list_accounts":
        from sau_console.accounts import list_accounts
        data = list_accounts()
        rows = select(data["accounts"], "platform account state valid last_keepalive_at last_keepalive_status busy")
        return dict(accounts=rows, total=len(rows), last_keepalive_at=data.get("last_keepalive_at"))
    p, account = args["platform"], args["account"]
    if not SAFE_IDENTIFIER_RE.fullmatch(p) or not SAFE_IDENTIFIER_RE.fullmatch(account):
        raise Invalid("invalid alias")
    state = ROOT / "cookies" / f"{p}_{account}.json"
    if state.resolve() != state or not state.is_file():
        raise Invalid("saved account required")
    with account_file_lock(p, account, owner="mcp"):
        module = importlib.import_module("sau_commands." + p.replace("-", "_"))
        if name == "check_account":
            parser = argparse.ArgumentParser()
            module.register(parser.add_subparsers(dest="platform"))
            parsed = parser.parse_args([p, "check", f"--account={account}"])
            valid = asyncio.run(module.run(parsed)) == 0
            return dict(platform=p, account=account, valid=bool(valid))
        if name == "list_inspirations":
            result = asyncio.run(getattr(module, f"list_{p}_inspirations")(
                account, keyword=args.get("keyword", ""), limit=args.get("limit", 20)))
            rows = select(result["items"], "title creator source category heat topic match_key active")
            return dict(items=rows, count=len(rows))
        if p == "douyin":
            if name not in ("list_works", "list_scheduled"):
                raise Invalid("douyin drafts unavailable" if name == "list_drafts" else "unsupported tool")
            from sau_console.douyin_works import fetch_works
            rows = fetch_works(account)["works"]
            if name == "list_scheduled":
                rows = [r for r in rows if r.get("status") == "定时发布"]
            return dict(scope="visible works only", items=select(rows, "title date visibility status views"))
        if p != "tencent":
            raise Invalid("unsupported platform")
        if name not in ("list_works", "list_scheduled", "list_drafts"):
            raise Invalid("unsupported tool")
        from sau_console.tencent_queue import TencentQueueService
        queue = TencentQueueService().fetch_queue(account)
        key = {"list_works": "published", "list_scheduled": "scheduled", "list_drafts": "drafts"}[name]
        if not queue.get("auth_valid") or (key != "drafts" and not queue.get("posts_available")):
            raise Invalid("queue unavailable")
        return dict(scope="recent console snapshot", items=select(
            queue[key], "title short_title status_label create_time_str effective_time_str collection_name read_count"))
