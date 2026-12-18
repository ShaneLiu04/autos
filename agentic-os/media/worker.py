"""Offline A05 worker. Frames and speech are independent evidence on one media clock."""
from functools import lru_cache
import base64
import io
import json
import math
import os
from pathlib import Path
import sys
import time

os.environ.update(HF_HUB_OFFLINE="1", TOKENIZERS_PARALLELISM="false",
                  OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1", OMP_NUM_THREADS="1")
import av
import numpy as np
from PIL import Image, ImageOps
from speech import converter, transcribe

ROOT = Path(os.environ.get("AUTOS_MEDIA_ROOT") or Path(__file__).resolve().parents[1] / "build" / "media")
VISION = ROOT / "vision"
WEIGHTS = VISION / "onnx/model_quantized.onnx"
MAX_SECONDS = 1800
LABELS = ("城市街道", "建筑物", "海岸沙滩", "高山湖泊", "树林小径", "灯塔", "山峰",
          "草原", "沙漠", "热气球", "夜晚的城市", "田野", "室内会议", "人物", "动物",
          "交通工具", "桥梁", "花卉", "食物", "文字资料", "屏幕截图", "运动场", "河流", "瀑布")


_cooperate = False
_provider = None


def checkpoint():
    if _cooperate:
        print('{"checkpoint":true}', flush=True)
        if sys.stdin.buffer.readline().strip() != b"continue":
            raise SystemExit(1)


def models():
    return {"vision": WEIGHTS.is_file(), "asr": (ROOT/"asr/model.bin").is_file()}


@lru_cache(maxsize=2)
def runtime(kind):
    global _provider
    from tokenizers import Tokenizer
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = min(4, os.cpu_count() or 1)
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    graph = WEIGHTS.with_name(kind+".onnx")
    model = str(graph if graph.exists() else WEIGHTS)
    device = os.getenv("AUTOS_VISION_DEVICE", "cpu").lower()
    preferred = {"cuda": "CUDAExecutionProvider", "directml": "DmlExecutionProvider"}.get(device)
    providers = ["CPUExecutionProvider"]
    if preferred in ort.get_available_providers():
        providers.insert(0, preferred)
    try:
        session = ort.InferenceSession(model, options, providers=providers)
    except Exception:
        if len(providers) == 1:
            raise
        session = ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])
    _provider = session.get_providers()[0]
    tokenizer = Tokenizer.from_file(str(VISION/"tokenizer.json"))
    tokenizer.enable_truncation(max_length=52)
    tokenizer.enable_padding()
    config = json.loads((VISION/"preprocessor_config.json").read_text(encoding="utf8"))
    return session, tokenizer, np.float32(config["image_mean"]), np.float32(config["image_std"])


def unit(vector):
    norm = np.linalg.norm(vector)
    if not np.isfinite(norm) or norm <= 0:
        raise ValueError("Invalid CLIP output")
    return vector / norm


def infer(texts, images):
    checkpoint()
    session, tokenizer, mean, std = runtime("image" if images else "text")
    encoded = tokenizer.encode_batch(texts or ["图像"])
    pixels = [((np.asarray(im.resize((224, 224), Image.Resampling.BICUBIC), dtype=np.float32)
                / 255 - mean) / std).transpose(2, 0, 1) for im in images]
    inputs = {"input_ids": np.array([t.ids for t in encoded], dtype=np.int64),
              "attention_mask": np.array([t.attention_mask for t in encoded], dtype=np.int64),
              "pixel_values": np.stack(pixels) if pixels else np.zeros((1, 3, 224, 224), np.float32)}
    result = session.run(["image_embeds" if images else "text_embeds"],
                         {arg.name:inputs[arg.name] for arg in session.get_inputs()})[0]
    return np.stack([unit(v) for v in result])


def encode_text(texts):
    return infer(texts, []).round(6).tolist()


@lru_cache(maxsize=1)
def label_vectors():
    return infer(list(LABELS), [])


def scene(start, end, vectors):
    center = unit(np.mean(vectors, axis=0))
    scores = label_vectors() @ center
    return {"start": round(start, 3), "end": round(end, 3),
            "label": LABELS[int(scores.argmax())] if scores.max() >= .22 else "未分类画面",
            "vector": center.round(6).tolist()}


def timeline(frames, duration):
    """Detect sampled shot boundaries; never stretch one vector across a long take."""
    scenes, group = [], []
    start = 0
    for second, vector in frames:
        if group and (second - start >= 12 or float(group[-1] @ vector) < .78):
            scenes.append(scene(start, second, group))
            start, group = second, []
        group.append(vector)
    if group and duration > start:
        scenes.append(scene(start, duration, group))
    return scenes


def frames(container, stream, duration):
    stream.codec_context.thread_count = 2
    origin = (container.start_time or 0) / av.time_base
    # At most 240 samples, timestamped from decoder PTS rather than frame numbers.
    interval = max(1, math.ceil(duration / 240))
    target, batch, stamps = 0, [], []
    for frame in container.decode(stream):
        if frame.time is None:
            continue
        position = frame.time - origin
        if position >= duration:
            break
        if position + .001 < target:
            continue
        batch.append(frame.to_image().convert("RGB").resize((224,224),Image.Resampling.BICUBIC))
        stamps.append(max(0,position))
        target = (math.floor((position+.001)/interval)+1)*interval
        if len(batch)==2:
            yield from zip(stamps, infer([],batch))
            batch, stamps = [], []
    if batch:
        yield from zip(stamps, infer([],batch))


def inspect_media(path, kind, separate_speech=False):
    flags = models()
    if _cooperate and flags["vision"] and kind in ("image", "video") and not label_vectors.cache_info().currsize:
        # Compute reusable label vectors before loading the frame encoder.
        # Splitting the passes keeps both graphs out of memory at the same time.
        label_vectors()
        runtime.cache_clear()
    scenes, cues, warnings = [], [], []
    duration = 0
    if kind=="image":
        if not flags["vision"]:
            raise RuntimeError("Vision model missing")
        with Image.open(path) as im:
            if im.width*im.height>40_000_000:
                raise ValueError("Image too large")
            pixels = ImageOps.exif_transpose(im).convert("RGB")
            scenes = [scene(0,0,infer([], [pixels]))]
    else:
        options = {"protocol_whitelist":"none",
                   "format_whitelist":"mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,flac,ogg"}
        with open(path,"rb") as file, av.open(file,container_options=options) as media:
            duration = (media.duration or 0) / av.time_base
            if not 0 < duration <= MAX_SECONDS:
                raise ValueError("Unsupported duration")
            has_audio = bool(media.streams.audio)
            if kind=="video" and media.streams.video:
                stream = media.streams.video[0]
                if stream.codec_context.width*stream.codec_context.height > 4096*2160:
                    raise ValueError("Unsupported resolution")
                if flags["vision"]:
                    scenes = timeline(frames(media,stream,duration), duration)
                else:
                    warnings.append("视觉模型未安装")
        if has_audio and flags["asr"] and separate_speech:
            return {"kind":kind,"duration":round(duration,3),"scenes":scenes,"speech":[],
                    "warnings":warnings,"needsSpeech":True}
        if has_audio and flags["asr"]:
            try:
                # Never require both visual and speech models to fit in the indexer together.
                runtime.cache_clear()
                checkpoint()
                cues = transcribe(path, str(ROOT/"asr"),duration,checkpoint)
                for cue in cues:
                    cue["text"] = converter().convert(cue["text"])
                    for field in ["start","end"]:
                        cue[field] = round(cue[field],3)
            except Exception as exc:
                warnings.append("人声转写失败："+type(exc).__name__)
                print("ASR failure:",type(exc).__name__,str(exc)[:150],file=sys.stderr,flush=True)
        elif has_audio:
            warnings.append("语音模型未安装")
    return {"kind":kind,"duration":round(duration,3),"scenes":scenes,"speech":cues,"warnings":warnings}


def poster(path, kind, start):
    if kind == "image":
        with Image.open(path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
    else:
        with open(path,"rb") as source, av.open(source,container_options={
            "protocol_whitelist":"none","format_whitelist":"mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"
        }) as container:
            stream = container.streams.video[0]
            stream.codec_context.thread_count = 2
            origin = (container.start_time or 0)/av.time_base
            container.seek(int((start+origin)*av.time_base))
            for frame in container.decode(stream):
                if frame.time is not None and frame.time-origin >= start-.001:
                    image = frame.to_image()
                    break
            else:
                raise ValueError("No frame")
    image.thumbnail((960,540))
    output = io.BytesIO()
    image.save(output,format="JPEG",quality=88)
    return {"jpeg":base64.b64encode(output.getvalue()).decode(), "ratio":image.width/image.height}


def main():
    global _cooperate
    for raw in sys.stdin.buffer:
        try:
            msg = json.loads(raw)
            _cooperate = msg.get("cooperate", False)
            started = time.process_time()
            if msg["op"]=="query":
                result = encode_text([msg["text"]])[0]
            elif msg["op"]=="index":
                result = inspect_media(msg["path"],msg["kind"],msg.get("separateSpeech", False))
            elif msg["op"]=="poster":
                result = poster(msg["path"],msg["kind"],msg["start"])
            elif msg["op"]=="subtitles":
                from speech import subtitles
                result = subtitles(msg["text"],MAX_SECONDS)
            else:
                raise ValueError("Unknown operation")
            usage = {"cpuMs": round((time.process_time()-started)*1000),
                     "provider": _provider, "graphs": runtime.cache_info().currsize}
            print(json.dumps({"result":result,"usage":usage},ensure_ascii=True,allow_nan=False),flush=True)
        except Exception as exc:
            print(json.dumps({"error":type(exc).__name__}),flush=True)


if __name__=="__main__":
    main()
