"""Generate the desktop updater manifest from the two release installers."""

import hashlib
import json
import re
import sys
from pathlib import Path


def asset(path, release):
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "filename": path.name,
        "url": f"{release}/{path.name}",
        "size": path.stat().st_size,
        "sha256": digest,
    }


version, directory = sys.argv[1:]
if not re.fullmatch(r"\d+\.\d+\.\d+", version):
    raise SystemExit("Invalid release version")
root = Path(directory)
base = "https://github.com/Acefake/strata/releases"
release = f"{base}/download/v{version}"
manifest = {
    "version": version,
    "release_page_url": f"{base}/tag/v{version}",
    "notes": "桌面更新支持校验安装包并复用已下载的文件。Apple 芯片 Mac 支持自动下载 PKG。旧版 Mac 如未显示安装按钮，请点击「手动下载」安装一次。",
    "platforms": {
        "windows": asset(root / f"Strata-{version}-Windows-x64-setup.exe", release),
        # Legacy macos clients unpack unknown file types as tar archives.
        "macos-arm64": asset(root / f"Strata-{version}-macOS-arm64.pkg", release),
    },
}
(root / "latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
