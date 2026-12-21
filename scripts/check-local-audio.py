"""Run with the bundled Python and two cached release archives, without network."""
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import wave

ops = Path(__file__).resolve().parents[1] / 'src-tauri/operations'
os.environ['PATH'] = str(ops / 'runtime') + os.pathsep + os.environ['PATH']
sys.path.insert(0, str(ops / 'video-parser'))
import local_audio as audio

with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    audio.ROOT = root / 'models'
    speech, music = sys.argv[1:]
    try:
        audio.install('speech', music)
        raise AssertionError("wrong digest accepted")
    except ValueError:
        assert not audio.ready('speech')
    audio.install('speech', speech)
    audio.install('stems', music)
    sample = root / 'zh.wav'
    with tarfile.open(speech) as archive, sample.open('wb') as output:
        shutil.copyfileobj(archive.extractfile(audio.MODELS['speech'][1] + '/test_wavs/zh.wav'), output)
    result = audio.transcribe(sample, root)
    assert result['status'] == 'ok', result
    assert '-->' in (root / 'transcript.srt').read_text(encoding='utf-8')
    print(result['text_preview'])
    assert audio.separate(sample, root)['status'] == 'ok'
    with wave.open(str(sample)) as original:
        duration = original.getnframes() / original.getframerate()
    for name in ('vocals.wav', 'background.wav'):
        with wave.open(str(root / name)) as track:
            assert abs(track.getnframes() / track.getframerate() - duration) < 0.001
    print("Offline transcription, timed subtitles and two stems passed")
