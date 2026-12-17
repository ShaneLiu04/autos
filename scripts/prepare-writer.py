"""Download an optional CPU writer, or verify the installed model without network access."""
import argparse
import hashlib
import os
from pathlib import Path

repo = "Qwen/Qwen2.5-0.5B-Instruct-GGUF"
revision = "9217f5db79a29953eb74d5343926648285ec7e67"
filename = "qwen2.5-0.5b-instruct-q4_k_m.gguf"
checksum = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
folder = Path(__file__).resolve().parents[1] / "agentic-os/build/writer"
parser = argparse.ArgumentParser()
parser.add_argument("--verify", action="store_true", help="only verify the local file")
if not parser.parse_args().verify:
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    from huggingface_hub import hf_hub_download
    hf_hub_download(repo_id=repo, filename=filename, revision=revision, local_dir=folder, token=False)
with (folder / filename).open("rb") as stream:
    if hashlib.file_digest(stream, "sha256").hexdigest() != checksum:
        raise SystemExit("Wrong SHA-256: do not use this model")
print(f"Verified {repo}@{revision[:10]} — CPU Q4_K_M")
