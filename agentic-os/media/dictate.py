"""One microphone turn over pipes. Audio never needs a filesystem path."""
import io
import json
import sys
from speech import _decode, converter, recognize_audio

if __name__ == "__main__":
    clip = sys.stdin.buffer.read(1048577)
    if len(clip) > 1048576 or not clip.startswith(b"\x1a\x45\xdf\xa3"):
        raise SystemExit(2)
    samples = _decode(io.BytesIO(clip), 16)
    cues = recognize_audio(samples, sys.argv[1], 16)
    print(json.dumps(converter().convert(" ".join(cue["text"] for cue in cues))))
