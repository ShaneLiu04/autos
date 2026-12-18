"""Offline speech and independent SRT/WebVTT cues, in media seconds."""

import html
import math
import os
import re
from functools import lru_cache
from itertools import chain
from pathlib import Path

# Apply before faster-whisper imports CTranslate2 (including via its VAD).
# The Windows MKL path can reserve hundreds of MiB for a small INT8 model.
if os.name == "nt":
    os.environ.setdefault("CT2_USE_MKL", "0")

_RATE = 16000


@lru_cache(maxsize=1)
def converter():
    from opencc import OpenCC
    return OpenCC("t2s")


_STAMP = r"(?:\d{2,6}:)?[0-5]\d:[0-5]\d[.,]\d{3}"
_TIMING = re.compile(rf"({_STAMP})\s+-->\s+({_STAMP})(?:\s+.*)?")


def _seconds(stamp):
    *hours, minutes, seconds = stamp.replace(",", ".").split(":")
    return (int(hours[0]) * 3600 if hours else 0) + int(minutes) * 60 + float(seconds)


def subtitles(text: str, max_seconds: float) -> list[dict]:
    """Parse blank-line separated cues, ignoring metadata and optional IDs."""
    if not text or not math.isfinite(max_seconds) or max_seconds <= 0:
        return []
    result = []
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    for block in re.split(r"\n[ \t]*\n", text):
        lines = block.strip().splitlines()
        if not lines or lines[0].split()[0] in ("WEBVTT", "NOTE", "STYLE", "REGION"):
            continue
        index = 0 if "-->" in lines[0] else 1
        if len(lines) <= index + 1:
            continue
        match = _TIMING.fullmatch(lines[index].strip())
        if not match:
            continue
        start, end = map(_seconds, match.groups())
        end = min(end, max_seconds)
        body = " ".join(line.strip() for line in lines[index + 1:])
        body = html.unescape(re.sub(r"<[^<>]*>", "", body)).strip()
        if body and start < end:
            result.append(dict(start=start, end=end, text=body, origin="subtitle"))
    return sorted(result, key=lambda cue: cue["start"])


def _decode(source, seconds):
    """Read one audio track from a local handle, never a URL or playlist."""
    import av
    import numpy as np

    limit = int(seconds * _RATE)
    options = {
        "protocol_whitelist": "none",
        "format_whitelist": "wav,mp3,flac,ogg,aac,aiff,asf,avi,matroska,webm,"
                            "mov,mp4,m4a,3gp,3g2,mj2,mpeg,mpegts,flv",
        "probesize": "4194304", "analyzeduration": "5000000",
    }
    with av.open(source, container_options=options) as media:
        if not media.streams.audio:
            return np.empty(0, dtype=np.float32)
        audio = np.zeros(limit, dtype=np.float32)
        stream = media.streams.audio[0]
        stream.codec_context.thread_count = 1
        resampler = av.AudioResampler(format="flt", layout="mono", rate=_RATE)
        origin = (media.start_time or 0) / av.time_base
        cursor = decoded = 0
        # A final None flushes delayed samples at EOF.
        for frame in chain(media.decode(stream), (None,)):
            for chunk in resampler.resample(frame):
                # Preserve track delays and gaps without trusting PTS as a work limit.
                if chunk.pts is not None:
                    position = round((chunk.time - origin) * _RATE)
                    if abs(position - cursor) > _RATE // 20:
                        cursor = position
                if cursor >= limit:
                    return audio
                size = min(chunk.samples, limit - cursor, limit - decoded)
                skip = max(0, -cursor)
                if skip < size:
                    audio[cursor + skip:cursor + size] = chunk.to_ndarray()[0, skip:size]
                cursor += size
                decoded += size
                if decoded >= limit or cursor >= limit:
                    return audio[:max(cursor, 0)]
        return audio[:max(cursor, 0)]


@lru_cache(maxsize=1)
def _model(directory):
    # Without tokenizer.json faster-whisper can fall back to a Hub lookup.
    for filename in ("model.bin", "tokenizer.json", "config.json"):
        if not (directory / filename).is_file():
            raise FileNotFoundError(directory / filename)
    from faster_whisper import WhisperModel

    return WhisperModel(str(directory), device="cpu", compute_type="int8",
                        cpu_threads=3, local_files_only=True)


def _cues(segment, duration):
    words = segment.words
    if not words:
        start, end = max(0, segment.start), min(duration, segment.end)
        if start < end and segment.text.strip():
            yield dict(start=start, end=end, text=segment.text.strip(), origin="speech")
        return
    first = 0
    for i, word in enumerate(words):
        if i + 1 < len(words) and words[i + 1].start - word.end < 0.8:
            continue
        start, end = max(0, words[first].start), min(duration, word.end)
        text = "".join(w.word for w in words[first:i + 1]).strip()
        if start < end and text:
            yield dict(start=start, end=end, text=text, origin="speech")
        first = i + 1


def transcribe(path: str, model_dir: str, max_seconds: float, checkpoint=None) -> list[dict]:
    """Recognize up to one hour. Invalid media returns []; model errors propagate."""
    if not math.isfinite(max_seconds) or max_seconds <= 0 or not path:
        return []
    for location in (path, model_dir):
        if str(location).replace("\\", "/").startswith("//") or "://" in str(location):
            return []
    import av
    import numpy as np

    try:
        if not os.path.isfile(path):
            return []
        with open(path, "rb") as source:
            audio = _decode(source, min(max_seconds, 3600))
    except (av.FFmpegError, OSError, ValueError):
        return []
    return recognize_audio(audio, model_dir, max_seconds, checkpoint)


def recognize_audio(audio, model_dir, max_seconds, checkpoint=None):
    """Shared offline VAD and inference for decoded 16 kHz mono samples."""
    if not len(audio) or max(audio.max(), -audio.min()) < 0.001:
        return []

    from faster_whisper.vad import get_speech_timestamps

    language = os.getenv("AUTOS_ASR_LANGUAGE", "").strip().lower() or "zh"
    spans = get_speech_timestamps(audio, min_speech_duration_ms=120,
                                  min_silence_duration_ms=650, speech_pad_ms=200,
                                  max_speech_duration_s=25)
    result = []
    for span in spans:
        if checkpoint:
            checkpoint()
        clip = audio[span["start"]:span["end"]]
        # Whisper yields lazily. Commit only complete spans so a failed alignment
        # cannot leave duplicated partial words in the fallback transcript.
        for beam in (3, 1):
            try:
                stream, _ = _model(Path(model_dir)).transcribe(
                    clip, language=None if language == "auto" else language,
                    word_timestamps=beam > 1, condition_on_previous_text=False,
                    temperature=0, beam_size=beam,
                )
                segments = list(stream)
                break
            except MemoryError:
                if beam == 1:
                    raise
                if checkpoint:
                    checkpoint()
        for segment in segments:
            for cue in _cues(segment, len(clip) / _RATE):
                offset = span["start"] / _RATE
                cue["start"] = float(cue["start"] + offset)
                cue["end"] = float(min(max_seconds, cue["end"] + offset))
                result.append(cue)
    return result
