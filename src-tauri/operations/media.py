"""Process a native picker selection or one public platform share link."""
import base64
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit


def share_url(text):
    for url in re.findall(r'https?://[^\s<>"，。！？]+', text):
        parsed = urlsplit(url)
        host = parsed.hostname or ''
        if parsed.username or parsed.password or parsed.port or '\\' in url:
            continue
        if (host in ('douyin.com', 'www.douyin.com', 'v.douyin.com', 'iesdouyin.com',
                     'www.iesdouyin.com') or
                host == 'weixin.qq.com' and parsed.path.startswith('/sph/') or
                host == 'channels.weixin.qq.com' and parsed.path.startswith('/finder-preview')):
            return url
    raise ValueError('请粘贴抖音或微信视频号的完整分享链接')


def resolve(text, folder):
    root = Path(os.getenv("STRATA_OPERATIONS", Path.home() / "tools")) / "video-parser"
    if os.getenv("YYBOX_ROOT"):
        override = Path(os.environ["YYBOX_ROOT"]) / "video-parser"
        if override.is_dir():
            root = override
    script = root / 'video_parse.py'
    if not script.is_file():
        raise ValueError('未安装 video-parser，请检查 YYBOX_ROOT')
    task = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(script), share_url(text),
                           '--out', str(folder), '--no-audio', '--no-transcribe'],
                          cwd=root, capture_output=True, timeout=360)
    if task.returncode:
        error = task.stderr.decode(errors='replace')
        if '登录态' in error:
            raise ValueError('视频号登录态缺失或失效，请检查 sph 登录')
        if '受限' in error:
            raise ValueError('平台限制了解析，请稍后重试或使用本地文件')
        if 'TypeError: unsupported operand type' in error or 'SyntaxError' in error:
            raise ValueError('Python 版本过低（需要 Python 3.10+）')
        if '未找到 node' in error:
            raise ValueError('未找到 Node.js，无法解析抖音链接')
        raise ValueError('视频解析失败，请检查分享链接、平台权限及网络')
    result = json.loads(task.stdout)
    path = Path(result['video']).resolve()
    if not path.is_relative_to(folder.resolve()) or not path.is_file():
        raise ValueError('解析器没有返回有效视频')
    return path, str(result.get('title') or result.get('platform') or '视频')[:180]


def ffmpeg(path, *args, seek=()):
    return subprocess.run([os.getenv('YYBOX_FFMPEG', 'ffmpeg'), '-nostdin', '-loglevel', 'error', '-protocol_whitelist',
                           'file,pipe', *seek, '-i', str(path), *args],
                          check=True, capture_output=True, timeout=150).stdout


def transcribe(path, folder):
    try:
        return transcribe_service(path, folder)
    except (OSError, subprocess.SubprocessError, ValueError):
        root = os.getenv("STRATA_OPERATIONS")
        if root and (Path(root) / "video-parser/local_audio.py").is_file():
            sys.path.insert(0, str(Path(root) / "video-parser"))
            import local_audio
            result = local_audio.run("speech", path, folder)
            if result["status"] == "ok":
                return (folder / "transcript.srt").read_text(encoding="utf-8")
        raise ValueError("未能生成字幕")


def transcribe_service(path, folder):
    audio = folder / 'speech.wav'
    ffmpeg(path, '-vn', '-ac', '1', '-ar', '16000', str(audio))
    result = subprocess.run(['curl', '--noproxy', '*', '-fsS', '--max-time', '600',
                             'http://127.0.0.1:3901/v1/audio/transcriptions',
                             '-F', 'file=@speech.wav', '-F', 'response_format=srt'],
                            cwd=folder, capture_output=True, check=True, timeout=610)
    text = result.stdout.decode('utf-8-sig').strip()
    if '-->' not in text:
        raise ValueError('未检测到可转写的语音')
    return text


def analyze(mode, source, folder):
    if mode == 'link':
        path, title = resolve(source, folder)
    else:
        path = Path(source)
        title = path.name
    probe = subprocess.run([os.getenv('YYBOX_PROBE', 'ffprobe'), '-v', 'error', '-protocol_whitelist', 'file,pipe',
                            '-show_streams', '-show_format', '-of', 'json', str(path)],
                           check=True, capture_output=True, timeout=30)
    info = json.loads(probe.stdout)
    duration = float(info['format'].get('duration', 0))
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError('无法读取音视频时长')
    streams = {s['codec_type'] for s in info['streams']
               if not s.get('disposition', {}).get('attached_pic')}
    frames, warnings, subtitle = [], [], ''
    if 'video' in streams:
        count = min(6, math.ceil(duration * 2))
        for i in range(count):
            seconds = (i + .5) * duration / count
            try:
                jpg = ffmpeg(path, '-frames:v', '1', '-vf',
                             'scale=960:960:force_original_aspect_ratio=decrease',
                             '-q:v', '4', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-',
                             seek=('-ss', str(seconds)))
                if jpg:
                    frames.append(dict(seconds=seconds, data=base64.b64encode(jpg).decode()))
            except subprocess.CalledProcessError:
                continue
        if not frames:
            warnings.append('未能提取画面')
    if 'audio' in streams:
        try:
            subtitle = transcribe(path, folder)
        except (subprocess.SubprocessError, ValueError):
            warnings.append('转写未完成，请在视频解析页下载转写模型，或检查 AudioSmith 和语音内容')
    else:
        warnings.append('未找到音轨')
    if not frames and not subtitle:
        raise ValueError('；'.join(warnings))
    return dict(title=title, duration=duration, frames=frames, subtitle=subtitle,
                warning='；'.join(warnings))


if __name__ == '__main__':
    try:
        with tempfile.TemporaryDirectory(prefix='strata-media-') as tmp:
            result = analyze(sys.argv[1], sys.stdin.read(), Path(tmp))
            print(json.dumps(result))
    except FileNotFoundError:
        sys.exit('缺少 FFmpeg、ffprobe 或解析依赖')
    except subprocess.TimeoutExpired:
        sys.exit('处理超时，请稍后重试')
    except ValueError as e:
        sys.exit(str(e)[:200])
    except Exception:
        sys.exit('无法处理此媒体，请检查格式及文件完整性')
