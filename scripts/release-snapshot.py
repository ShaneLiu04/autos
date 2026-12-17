"""Build a checked, history-free source snapshot. No network, remote changes or pushes."""
from pathlib import Path
import argparse
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8")


def tree(revision, prefix=""):
    entries = git("ls-tree", "-r", "-z", revision, "--", prefix or ".")
    for entry in entries.split("\0"):
        if entry:
            meta, name = entry.split("\t", 1)
            yield name, meta.split()[-1]


def blocked(name):
    lower = name.lower()
    return lower.startswith(("agentic-os/docs/", "docs/idea-original/", "docs/matrix-os/")) or \
        Path(lower).name == "article-full.md"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-index", action="store_true", help="check the staged tree only")
    args = parser.parse_args()
    revision = git("write-tree").strip() if args.check_index else git("rev-parse", "HEAD").strip()
    private = "agentic-os/docs/"
    # Match byte-for-byte copies even when renamed or moved away from the private folder.
    forbidden = set()
    if (ROOT/private).is_dir():
        for source in (ROOT/private).rglob("*"):
            if source.is_file():
                forbidden.add(git("hash-object", "--", str(source.relative_to(ROOT))).strip())
    if subprocess.run(["git","cat-file","-e","2fa68e3^{commit}"],cwd=ROOT,
                      stderr=subprocess.DEVNULL).returncode == 0:
        forbidden.update(oid for _,oid in tree("2fa68e3",private))
    paths = list(tree(revision))
    conflicts = [name for name,oid in paths if blocked(name) or oid in forbidden]
    if conflicts:
        raise SystemExit("Refusing to package private material:\n" + "\n".join(conflicts))
    print(f"Checked {len(paths)} tracked files against {len(forbidden)} private blobs")
    if args.check_index:
        return
    out = ROOT/"build"
    out.mkdir(exist_ok=True)
    destination = out/"AutOS-public.zip"
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        archive = Path(tmp)/destination.name
        git("archive","--format=zip","--prefix=AutOS/",f"--output={archive}",revision)
        with zipfile.ZipFile(archive) as z:
            if z.testzip() or any(blocked(n.removeprefix("AutOS/")) or ".git" in Path(n).parts
                                  for n in z.namelist()):
                raise SystemExit("Snapshot check failed")
        archive.replace(destination)
    print(f"{revision[:12]}: {destination}")


if __name__ == "__main__":
    main()
