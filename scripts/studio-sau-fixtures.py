"""Run the packaged backend with the real account checks and no platform traffic."""
import hashlib
import json
from pathlib import Path
import sys
from unittest.mock import patch
import requests
import sau_cli
from conf import BASE_DIR
from sau_console import tencent_queue

backend = {"__name__": "studio_fixture"}
exec(Path("../studio/backend.py").read_text(encoding="utf-8"), backend)
media = BASE_DIR / "sample.mp4"
media.write_bytes(b"fixture")
digest = hashlib.sha256(media.read_bytes()).hexdigest()
calls = []


def fake_cli(argv):
    calls.append(argv[1])
    if argv[1] == "upload-video":
        copy = Path(argv[argv.index("--file") + 1])
        assert copy != media and copy.read_bytes() == media.read_bytes()
    return 0


def publish(expected):
    sys.argv = ["backend", "douyin", "demo", "publish", "", json.dumps([["file", expected]]),
                "douyin", "upload-video", "--account", "demo", "--file", str(media), "--title", "测试"]
    return backend["main"]()


with patch.object(sau_cli, "main", fake_cli):
    try:
        publish("0" * 64)
        raise AssertionError("Changed media was accepted")
    except ValueError:
        pass
    assert calls == ["check"]
    assert publish(digest)["manual"]
    assert calls == ["check", "check", "upload-video"]


def response(url, **kwargs):
    data = {"list": [], "totalCount": 0}
    if url == tencent_queue._API_AUTH_DATA:
        data = {"finderUser": {"uniqId": "fixture", "nickname": "演示账号"}}
    elif url == tencent_queue._API_POST_LIST:
        data = {"list": [{"objectId": "42", "readCount": 100, "createTime": 1700000000}], "totalCount": 1}
    result = requests.Response()
    result.status_code = 200
    result._content = json.dumps({"errCode": 0, "data": data}).encode()
    return result


with requests.Session() as client, patch.object(client, "post", response), patch.object(
    tencent_queue.TencentQueueService, "_build_session", return_value=client
):
    backend["official_daily"] = lambda *args: []
    sys.argv = ["backend", "tencent", "demo", "sync", "fixture", str(BASE_DIR / "covers")]
    result = backend["main"]()
    assert result["items"][0]["metrics"]["阅读"] == 100
    sys.argv[4] = "wrong"
    try:
        backend["main"]()
        raise AssertionError("Mismatched identity was accepted")
    except ValueError:
        pass
