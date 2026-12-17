"""Fetch pinned public models to the ignored build directory, or verify existing files offline."""
import argparse
import hashlib
import os
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET","1")
os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"]="1"

root=Path(__file__).resolve().parents[1]/"agentic-os/build/media"
parser=argparse.ArgumentParser()
parser.add_argument("--verify",action="store_true",help="offline: no downloads")
parser.add_argument("--split",action="store_true",help="also extract independent ONNX encoders")
parser.add_argument("--asr-only",action="store_true",help="prepare speech without vision weights")
args=parser.parse_args()
if args.split and args.asr_only:
    parser.error("--split requires vision weights")
for folder,repo,revision,files,digest in [
    ("vision","Xenova/chinese-clip-vit-base-patch16","f26904860903e70e050b8f48255e5f48401816e9",
     ["onnx/model_quantized.onnx","tokenizer.json","preprocessor_config.json","config.json"],
     "a2c2849329eafb24100acec5a9421a39f8cb445296444c5c98855b69e5e7a751"),
    ("asr","Systran/faster-whisper-tiny","d90ca5fe260221311c53c58e660288d3deb8d356",
     ["model.bin","config.json","tokenizer.json","vocabulary.txt"],
     "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1")
]:
    if args.asr_only and folder!="asr":
        continue
    destination=root/folder
    if args.asr_only and args.verify and os.environ.get("AUTOS_ASR_DIR"):
        destination=Path(os.environ["AUTOS_ASR_DIR"])
    if not args.verify:
        from huggingface_hub import snapshot_download
        snapshot_download(repo_id=repo, revision=revision, local_dir=destination,
                          allow_patterns=files, token=False)
    for filename in files:
        if not (destination/filename).is_file():
            raise SystemExit(f"Missing {folder}/{filename}")
    with (destination/files[0]).open("rb") as stream:
        if hashlib.file_digest(stream,"sha256").hexdigest()!=digest:
            raise SystemExit(f"SHA-256 mismatch: {folder}/{files[0]}")
    print(f"Verified {repo}@{revision[:10]}")

if not args.asr_only and (args.split or not args.verify):
    import onnx
    folder=root/"vision/onnx"
    for name, inputs in [("text",["input_ids","attention_mask"]),("image",["pixel_values"])]:
        temporary=folder/f"{name}.tmp.onnx"
        onnx.utils.extract_model(str(folder/"model_quantized.onnx"),str(temporary),
                                 inputs,[name+"_embeds"],infer_shapes=False)
        temporary.replace(folder/f"{name}.onnx")
        print("Extracted",name,"encoder")
