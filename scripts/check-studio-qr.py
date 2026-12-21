"""Run the stdin cancellation protocol against an isolated fake QR provider."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

qr = Path(__file__).resolve().parents[1] / 'src-tauri/operations/studio/qr.py'
with tempfile.TemporaryDirectory() as tmp:
    package = Path(tmp) / 'sau_console'
    package.mkdir()
    (package / '__init__.py').touch()
    (package / 'config.py').write_text("QR_LOGIN_PLATFORMS = ['test']")
    (package / 'qr_login.py').write_text("""
class QRLoginManager:
    cancelled = False
    def start_session(self, platform, alias):
        return {'session_id': '123'}
    def cancel_session(self, sid):
        assert sid == '123'
        self.cancelled = True
    def get_session(self, sid):
        return dict(status='cancelled' if self.cancelled else 'starting', has_qr=False)
""")
    result = subprocess.run(
        [sys.executable, '-E', '-S', '-c', qr.read_text(encoding='utf-8'), 'test', 'sample'],
        input=b'cancel\n', capture_output=True, cwd=tmp, timeout=10, check=True)
    assert json.loads(result.stdout.splitlines()[-1])['status'] == 'cancelled'
print('QR cancellation OK')
