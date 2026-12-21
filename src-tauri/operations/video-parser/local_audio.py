"""Optional local speech recognition and two-stem separation, without a server."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import wave

ROOT = Path.home() / ".config/video-parser/models"
MODELS = {
    "speech": ("asr-models", "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
               "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e",
               ("model.int8.onnx", "tokens.txt")),
    "stems": ("source-separation-models", "sherpa-onnx-spleeter-2stems-fp16",
              "d54561979bd2e08a51e7dbd99ac36bb47564e089eefd403636dbca93e811bba2",
              ("vocals.fp16.onnx", "accompaniment.fp16.onnx")),
}


def ready(kind):
    return all((ROOT / kind / file).is_file() for file in MODELS[kind][3])


def install(kind, cached=None):
    if ready(kind):
        return
    tag, name, digest, files = MODELS[kind]
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as scratch:
        archive = Path(cached or Path(scratch) / "download")
        if not cached:
            url = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/{tag}/{name}.tar.bz2"
            subprocess.run(["curl", "-q", "--proto", "=https", "-fsSL", "--max-time", "600",
                            "--max-filesize", "180000000", "-o", str(archive), url],
                           check=True, timeout=620, capture_output=True)
        with archive.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != digest:
                raise ValueError("Model archive checksum mismatch")
        staged = Path(scratch) / kind
        staged.mkdir()
        with tarfile.open(archive, "r:bz2") as package:
            for file in (*files, "LICENSE") if kind == "speech" else files:
                entry = package.getmember(name + "/" + file)
                if not entry.isfile():
                    raise ValueError("Invalid model archive")
                with package.extractfile(entry) as src, (staged / file).open("xb") as out:
                    shutil.copyfileobj(src, out)
        target = ROOT / kind
        backup = Path(scratch) / "previous"
        if target.exists():
            target.rename(backup)
        try:
            staged.rename(target)
        except Exception:
            if backup.exists() and not target.exists():
                backup.rename(target)
            raise


def decode(path, dest, channels, rate):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                    "-i", str(path), "-vn", "-ac", str(channels), "-ar", str(rate),
                    "-f", "s16le", str(dest)], check=True, timeout=180, capture_output=True)


def stamp(ms):
    sec, ms = divmod(ms, 1000)
    minutes, sec = divmod(sec, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{sec:02},{ms:03}"


def transcribe(path, folder):
    import numpy as np
    import sherpa_onnx as so
    model, tokens = (str(ROOT / "speech" / f) for f in MODELS["speech"][3])
    engine = so.OfflineRecognizer.from_sense_voice(model=model, tokens=tokens, num_threads=2, use_itn=True)
    lines, subtitles = [], []
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        pcm = Path(tmp) / "speech.pcm"
        decode(path, pcm, 1, 16000)
        with pcm.open("rb") as stream:
            while block := stream.read(16000 * 2 * 12):
                samples = np.frombuffer(block, dtype="<i2").astype("float32") / 32768
                if len(samples) < 1600 or np.max(abs(samples)) < 0.004:
                    continue
                segment = engine.create_stream()
                segment.accept_waveform(16000, samples)
                engine.decode_stream(segment)
                text = segment.result.text.strip()
                if text:
                    start = stamp((stream.tell() - len(block)) // 32)
                    end = stamp(stream.tell() // 32)
                    lines.append(text)
                    subtitles.append(f"{len(lines)}\n{start} --> {end}\n{text}\n")
        if not lines:
            return dict(status="failed", reason="未识别出语音")
        txt, srt = folder / "transcript.txt", folder / "transcript.srt"
        for dest, data in ((txt, lines), (srt, subtitles)):
            target = Path(tmp) / dest.name
            target.write_text("\n".join(data), encoding="utf-8")
            target.replace(dest)
    return dict(status="ok", engine="SenseVoice", transcript_txt=str(txt),
                transcript_srt=str(srt), text_preview="\n".join(lines)[:300])


def separate(path, folder):
    import numpy as np
    import sherpa_onnx as so
    from contextlib import ExitStack
    config = so.OfflineSourceSeparationConfig()
    config.model.num_threads = 2
    config.model.spleeter.vocals, config.model.spleeter.accompaniment = (
        str(ROOT / "stems" / file) for file in MODELS["stems"][3])
    if not config.validate():
        raise ValueError("Invalid Spleeter configuration")
    engine = so.OfflineSourceSeparation(config)
    names = ("vocals", "background")
    saved = {}
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        pcm = Path(tmp) / "music.pcm"
        decode(path, pcm, 2, 44100)
        if not pcm.stat().st_size:
            return dict(status="no_audio", reason="未找到音轨")
        with ExitStack() as stack, pcm.open("rb") as stream:
            outputs = [stack.enter_context(wave.open(str(Path(tmp) / (n + ".wav")), "wb")) for n in names]
            for output in outputs:
                output.setparams((2, 2, 44100, 0, "NONE", ""))
            while block := stream.read(44100 * 4 * 10):
                samples = np.frombuffer(block, dtype="<i2").reshape(-1, 2).T.astype("float32") / 32768
                # Pad the final STFT window, then trim each stem to the original duration.
                result = engine.process(44100, np.ascontiguousarray(np.pad(samples, ((0, 0), (0, 4096)))))
                if len(result.stems) != 2 or result.sample_rate != 44100:
                    raise ValueError("Unexpected stem format")
                for output, stem in zip(outputs, result.stems):
                    frames = np.asarray(stem.data).T[:samples.shape[1]]
                    output.writeframes((np.clip(frames, -1, 1) * 32767).astype("<i2").tobytes())
        for name in names:
            dest = folder / (name + ".wav")
            (Path(tmp) / dest.name).replace(dest)
            saved[name] = dict(file=str(dest), filename=dest.name, size=dest.stat().st_size)
    return dict(status="ok", engine="Spleeter", stems=saved)


def run(kind, path, folder):
    if not ready(kind):
        return dict(status="skipped", reason="请在视频解析页下载本地音频模型，或启动 AudioSmith。")
    try:
        return (transcribe if kind == "speech" else separate)(path, Path(folder))
    except Exception:
        return dict(status="failed", reason="本地音频处理失败，请检查音轨、磁盘空间和模型。")
