"""Single, local image/utterance comparison. No source path and no output files."""
import io
import json
import sys
from PIL import Image, ImageOps
from worker import LABELS, infer, runtime

if __name__ == '__main__':
    query = json.loads(sys.stdin.buffer.readline(2048))
    data = sys.stdin.buffer.read(4194305)
    if not isinstance(query, str) or not 0 < len(query) <= 128 or len(data) > 4194304:
        raise SystemExit(2)
    with Image.open(io.BytesIO(data), formats=['JPEG', 'PNG']) as image:
        if image.width * image.height > 16_000_000:
            raise SystemExit(2)
        image.thumbnail((1024, 1024))
        pixels = ImageOps.exif_transpose(image).convert('RGB')
    vectors = infer([query, *LABELS], [])
    runtime.cache_clear()
    scores = vectors @ infer([], [pixels])[0]
    labels = [LABELS[i] for i in scores[1:].argsort()[::-1][:3]]
    print(json.dumps(dict(score=float(scores[0]), labels=labels), allow_nan=False))
