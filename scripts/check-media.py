"""Exercise the same stdin and isolated Python invocation as Tauri, without a platform account."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

program = (Path(__file__).resolve().parents[1] / 'src-tauri/operations/media.py').read_text(encoding='utf-8')
def run(mode, source):
    return subprocess.run([sys.executable, '-I', '-X', 'utf8', '-c', program, mode], input=str(source),
                          capture_output=True, encoding='utf-8', timeout=720)

with tempfile.TemporaryDirectory() as root:
    os.environ['YYBOX_ROOT'] = root
    parser = Path(root) / 'video-parser'
    parser.mkdir()
    (parser / 'video_parse.py').write_text('''
import sys, json, subprocess
from pathlib import Path
out = Path(sys.argv[sys.argv.index("--out")+1]) / "clip.mp4"
subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=size=320x240:rate=15","-t","4","-c:v","libx264",str(out)],check=True)
print(json.dumps({"title":"fixture","video":str(out)}))
''')
    for link in ['复制 https://v.douyin.com/example/ 分享', 'https://weixin.qq.com/sph/example']:
        task = run('link',link)
        assert task.returncode == 0, task.stderr
        data=json.loads(task.stdout)
        assert len(data['frames'])==6 and not data['subtitle'] and data['warning']
    for url in ['https://v.douyin.com.example.org/', 'https://douyin.com@localhost/a', 'file:///tmp/clip']:
        assert run('link',url).returncode != 0
    if len(sys.argv)>1:
        task=run('local',sys.argv[1])
        assert task.returncode == 0, task.stderr
        assert '-->' in json.loads(task.stdout)['subtitle']
    print('Media helper OK')
