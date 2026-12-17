# Creation Studio · A06

[English overview](../README.md) · [中文说明](../README.zh-CN.md) · [Local recording script](../scripts/demos/06-studio.py)

Studio finds unfinished passages and opens the relevant section for review. It is a section editor, not an image generator or a general desktop automation agent.

## First run

Run these commands in the repository root. Use a 64-bit Node.js installation with a supported `node-llama-cpp` native CPU binary. The local writer never downloads a backend or model during a request.

```powershell
npm.cmd --prefix agentic-os ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-writer.py
.\.venv\Scripts\python.exe scripts\prepare-writer.py --verify
npm.cmd --prefix agentic-os run studio
```

`--verify` does not use the network. `scripts/prepare-writer.py` uses the public Qwen model at revision `9217f5db79a29953eb74d5343926648285ec7e67` and checks the SHA-256 of the Q4_K_M weights. The weights are not included in Git. Use [the upstream model terms](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) and check third-party licensing separately.

Visit [Studio](http://127.0.0.1:7666/). The example profile stages the [drafts and writing samples](../agentic-os/studio-examples/) plus three A05 assets under `agentic-os/build/studio-examples/`, without replacing existing staged files. Its database is `~/.autos/studio-examples/cognitive.db`. Reinstalling packages or restarting the server does not clear revisions. In the desktop panel enter `Open Studio` or `咔哒一下` to open the service. The desktop panel does not transfer its temporary file grant.

## Your own workspace

```powershell
$env:AGENTICOS_WORKSPACE='D:\Writing\Sources'
$env:AGENTICOS_DATA='D:\Writing\LocalState'
node agentic-os/server/index.js --studio
```

Use a new data folder for each source root. The application indexes that directory, so do not grant an entire home directory. This is single-user, local, plaintext storage. Studio and the [associated canvas](http://127.0.0.1:7666/canvas.html) use the same source list, index, grants and clips. Opening a different port normally opens a different profile.

- Add a UTF-8 Markdown file up to 1 MiB. Use ATX headings (`#`, `##`, etc.). Draft markers such as `[continue]`, `TODO`, `待续`, empty sections and dangling punctuation bring files to the top of the list. Files without a marker are still available. The editor changes bodies, not heading structure.
- Put `.md` or `.txt` examples in `style/Field notes/`, `style/Work/` or another named subdirectory. Each folder is one profile. Choose the profile explicitly. Statistics are computed across its samples; a bounded excerpt of the first alphabetical sample guides generation. Chinese characters and English words use different counting conventions. A preference is a hint, not a guarantee of tone.
- **Continue** inserts at the end of the selection, or at the end of the section. A trailing placeholder such as `[continue]` is replaced. **Rewrite** replaces the selected text or the entire current section. **Save edits** commits a manual section edit. Use `Ctrl+S` to save and `Ctrl+Enter` to request a proposal.
- Proposals live in service memory for up to 15 minutes, at most 20 per service. There is one generation slot. `Esc` interrupts the worker or discards a pending proposal. The model receives bounded context, not desktop screenshots. Each generation uses a separate CPU process with a 90-second timeout. Missing weights or model errors do not trigger a cloud fallback.
- **Approve** checks source revision, section, style fingerprint and protected text on both sides of a selection. It appends a revision in SQLite. **Undo** appends a return to the previous state. New source bytes create a separate lineage. Old revisions are not automatically rebased onto a replaced file.
- For timed media, first prepare A05 with `.\.venv\Scripts\python.exe scripts\prepare-media.py`. Use **Canvas**, search `树林里的视频说了什么`, select a result and click `引用到画布`. Return via **Studio** and attach the citation. Images can also be attached directly. Arrange assets with the arrow buttons. If an asset becomes unavailable, detach its placeholder before exporting.
- When writing with attachments, the local model receives a bounded excerpt of their labels and time-overlapping speech or subtitles, in attachment order. It does not receive raw video or image pixels. Removing a citation or changing an attached source invalidates the pending proposal. The [Chinese clip recording](../scripts/demos/06-clip.py) demonstrates a human-authored ending, not a transcript rewritten by a model.
- **Word** embeds editable text, supported image stills, citations and timestamps. **Markdown** adds source notes rather than embedding binary files. Word image rendering needs the media Python environment, not the CLIP weights. Existing exports cannot be recalled. Revocation prevents subsequent use but is not secure erasure of previous work or backups.

## What the recordings prove

Run `python scripts/demos/06-studio.py` with Chrome, Playwright and Pillow after preparing the writer and media environment. The script uses temporary source and data directories, real input events and real local inference. It checks that discarding cannot change a revision, restarts the server with a new browser context, compares the unedited Markdown prefix and suffix verbatim, opens the downloaded DOCX archive, and verifies the selected image and text. Captions condense waiting; these GIFs are not latency measurements. The included final sentence is a manual edit. Generated wording may vary by runtime and hardware.

## Interaction references

The [Open Skydive quick start](https://valen-team.github.io/open-skydive/start/quickstart/) describes local actions, review and rechecking a target before committing. [Opensky’s engineering article](https://saadkamal.github.io/opensky/inside-opensky/) describes a fast local path and interruptible handoff. In AutOS these ideas apply to document revisions: local operations skip inference, proposals identify one target, the user can stop, and accepting an obsolete proposal fails. See [source comparison and independent adaptations](skydive-engineering.md).
