import contextlib
import importlib
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

SAU_DIR = Path(__file__).resolve().parents[1] / "src-tauri" / "operations" / "social-auto-upload"


class SauMcpBackendPlatformGuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        (self.root / "cookies").mkdir()
        for name in ("douyin_main.json", "xiaohongshu_main.json", "tencent_main.json"):
            (self.root / "cookies" / name).write_text("{}", encoding="utf-8")

        self.prev_env = os.environ.get("STRATA_SAU_DATA")
        os.environ["STRATA_SAU_DATA"] = str(self.root)
        if str(SAU_DIR) not in sys.path:
            sys.path.insert(0, str(SAU_DIR))
        for mod in ("sau_mcp_backend", "conf"):
            sys.modules.pop(mod, None)
        self.backend = importlib.import_module("sau_mcp_backend")

    def tearDown(self):
        for mod in ("sau_mcp_backend", "conf"):
            sys.modules.pop(mod, None)
        if self.prev_env is None:
            os.environ.pop("STRATA_SAU_DATA", None)
        else:
            os.environ["STRATA_SAU_DATA"] = self.prev_env
        self.tmp.cleanup()

    def _make_fakes(self, platform):
        fake_lock = mock.MagicMock(side_effect=lambda *a, **kw: contextlib.nullcontext())
        fake_douyin_works = types.ModuleType("sau_console.douyin_works")
        fake_douyin_works.fetch_works = mock.MagicMock(
            return_value={
                "works": [
                    {"title": "pub", "status": "已发布", "views": 10},
                    {"title": "sched", "status": "定时发布", "views": 0},
                ]
            }
        )
        fake_tencent_queue = types.ModuleType("sau_console.tencent_queue")
        fake_service = mock.MagicMock()
        fake_service.fetch_queue.return_value = {
            "auth_valid": True,
            "posts_available": True,
            "published": [{"title": "pub-1", "read_count": 5}],
            "scheduled": [{"title": "sched-1", "read_count": 0}],
            "drafts": [{"title": "draft-1", "read_count": 0}],
        }
        fake_tencent_queue.TencentQueueService = mock.MagicMock(return_value=fake_service)
        fake_cmd = types.ModuleType(f"sau_commands.{platform}")
        return fake_lock, fake_douyin_works, fake_tencent_queue, fake_cmd

    def _run_with_fakes(self, tool, platform, account="main"):
        fake_lock, fake_douyin_works, fake_tencent_queue, fake_cmd = self._make_fakes(platform)
        with mock.patch.object(self.backend, "account_file_lock", fake_lock), \
             mock.patch.object(self.backend.importlib, "import_module", return_value=fake_cmd), \
             mock.patch.dict(sys.modules, {
                 "sau_console.douyin_works": fake_douyin_works,
                 "sau_console.tencent_queue": fake_tencent_queue,
             }):
            return self.backend.run(tool, {"platform": platform, "account": account}), fake_douyin_works, fake_tencent_queue

    def test_douyin_list_drafts_and_unknown_tool_are_rejected_without_fetching_works(self):
        for tool in ("list_drafts", "unknown_tool"):
            with self.subTest(tool=tool):
                fake_lock, fake_douyin_works, fake_tencent_queue, fake_cmd = self._make_fakes("douyin")
                with mock.patch.object(self.backend, "account_file_lock", fake_lock), \
                     mock.patch.object(self.backend.importlib, "import_module", return_value=fake_cmd), \
                     mock.patch.dict(sys.modules, {
                         "sau_console.douyin_works": fake_douyin_works,
                         "sau_console.tencent_queue": fake_tencent_queue,
                     }):
                    with self.assertRaises(self.backend.Invalid):
                        self.backend.run(tool, {"platform": "douyin", "account": "main"})
                fake_douyin_works.fetch_works.assert_not_called()
                fake_tencent_queue.TencentQueueService.assert_not_called()

    def test_non_tencent_platform_does_not_fall_through_to_tencent_queue(self):
        for tool in ("list_works", "list_scheduled", "list_drafts"):
            with self.subTest(tool=tool):
                fake_lock, fake_douyin_works, fake_tencent_queue, fake_cmd = self._make_fakes("xiaohongshu")
                with mock.patch.object(self.backend, "account_file_lock", fake_lock), \
                     mock.patch.object(self.backend.importlib, "import_module", return_value=fake_cmd), \
                     mock.patch.dict(sys.modules, {
                         "sau_console.douyin_works": fake_douyin_works,
                         "sau_console.tencent_queue": fake_tencent_queue,
                     }):
                    with self.assertRaises(self.backend.Invalid):
                        self.backend.run(tool, {"platform": "xiaohongshu", "account": "main"})
                fake_douyin_works.fetch_works.assert_not_called()
                fake_tencent_queue.TencentQueueService.assert_not_called()

    def test_douyin_and_tencent_supported_tools_still_succeed(self):
        res, dy, _ = self._run_with_fakes("list_works", "douyin")
        self.assertEqual([i["title"] for i in res["items"]], ["pub", "sched"])
        dy.fetch_works.assert_called_once_with("main")

        res, dy, _ = self._run_with_fakes("list_scheduled", "douyin")
        self.assertEqual([i["title"] for i in res["items"]], ["sched"])
        dy.fetch_works.assert_called_once_with("main")

        for tool, title in (("list_works", "pub-1"), ("list_scheduled", "sched-1"), ("list_drafts", "draft-1")):
            with self.subTest(tool=tool):
                res, _, tq = self._run_with_fakes(tool, "tencent")
                self.assertEqual([i["title"] for i in res["items"]], [title])
                tq.TencentQueueService.assert_called_once()


if __name__ == "__main__":
    unittest.main()
