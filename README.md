<p align="center"><img src="docs/assets/autos.svg" width="76" alt="AutOS"></p>
<h1 align="center">AutOS · AI-Native Agentic OS</h1>
<p align="center">
  <strong>Pick up the work, not the window.</strong><br>
  An open-source, local-first Agentic OS that understands your work, not just your commands.
</p>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-00796b" alt="Apache-2.0"></a>
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-315573" alt="Node.js 22.13+">
  <img src="https://img.shields.io/badge/desktop-Windows-315573" alt="Windows desktop">
  <img src="https://img.shields.io/badge/inference-local_CPU-00796b" alt="Local CPU inference">
</p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#quick-start">Quick start</a> · <a href="#product-tour">Demos</a> ·
  <a href="#architecture">Architecture</a> · <a href="#linux">Linux</a> · <a href="#contributing">Contribute</a>
</p>

![Three AutOS workspaces captured from the running product: a live project chart, a video timeline and a draft under review](docs/assets/hero.png)

**AutOS makes the task, not the application, the unit of work.** A desktop agent can click through windows. AutOS gives the work a life beyond those windows: a question you can reopen, evidence you can verify, a background job that can wait for your decision, and edits you can undo.

For example, ask for a project review. The same evidence becomes a chart, a timeline or an editable presentation. A saved question follows the next spreadsheet update, but a citation stays bound to the exact version you reviewed.

AutOS explores **Skydive-style interaction at the OS layer**. Its main runtime works above an existing operating system. It also includes an experimental Linux session and bootable VM builds. This is an independent project, not an OpenAI product.

## Where AutOS is going

Today, a shared workspace connects authorized sources, saved queries and editable views. Some workflows still require separate views or an optional Java engine. [A01–A10 validation notes](docs/acceptance.zh-CN.md) document the tested boundaries.

**Next: one request across the desktop.** Select a source, ask for a comparison, then say “only show regressions.” The goal is to change the view without losing the evidence or silently widening access. This is a design target, not a shipped voice workflow.

The [A11–A22 roadmap](docs/roadmap.md) treats intent as a process, knowledge as a file system, the interface as a runtime, memory as system state, and intelligence as a schedulable resource.

## Quick start

From the repository root, with **Node.js 22.13+** and npm:

```sh
npm --prefix agentic-os ci
npm --prefix agentic-os run system
```

Open [Home](http://127.0.0.1:7667/). Enter **分析星舟项目过去半年的进展** (“Review the last six months of Project Xingzhou”). Click the September dip, verify **69.8%** in the original CSV and open the meeting notes from that month. This path works without an API key, model download or Java service.

The [shared system profile](docs/system.md) puts the canvas, editor, local media, budget workspace and optional approval queue on one origin. Visit [Controls](http://127.0.0.1:7667/control.html) to inspect reuse, change your preferred view, approve an individual web page, or preview a batch export. Existing recordings show earlier milestone builds; the current navigation has changed.

![A project review, from a natural-language request to the spreadsheet row and a related decision](docs/demos/04-sources.gif)

**Try the desktop shortcut.** In another terminal, run `npm --prefix agentic-os run desktop -- --system`. Press `Ctrl+Alt+J`, type `Open Studio` and hit Enter. The Windows panel uses `Ctrl+Alt+K` if the default is occupied. Home, Controls and Studio support English and Chinese; the other interfaces primarily use Chinese.

**Speak, review, then run.** After [local speech setup](docs/roadmap.md#local-dictation), set `AUTOS_ASR_LANGUAGE=en` before starting the desktop. Select a file with `Ctrl+O`, hold `F8` while saying “Open the current file,” then release. Review or edit the transcript and press Enter. Audio stays local. This is push-to-talk, not continuous listening.

**Bring selected text into AutOS.** Select text in a supported Windows edit control and summon the panel with `Ctrl+Alt+J`. Press `Ctrl+Shift+V` and click `从上一窗口导入选中文字` within 30 seconds. The button requests one selection for preview. Review it before granting access. If the control is unsupported, paste plain text instead.

**Compare two apps without saving files.** Use [temporary selection](docs/roadmap.md#temporary-selections) A for local search, or fill B as well before confirming to compare two passages or spreadsheet ranges. Opening the preview revokes the previous source. AutOS does not monitor the clipboard or index the selected text.

**Spot a regression without uploading either report.** In the Windows panel press `Ctrl+Shift+O`, select the [baseline](docs/metrics-baseline.md) first and the [current report](docs/metrics-current.md) second. Choose `只看退化项` or type `regressions only` within 15 seconds. Latency rose and throughput fell. Expand either result to see both original lines. `unmatched only` isolates the changed unit, added metric and missing metric.

**See what changed in the decision.** Press `Alt+5` and expand `发布决定`. The team went from expanding the pilot to pausing it for review. Choose `全部章节` to see that the test environment stayed the same, even though the section moved. Press `Alt+4` to return to the figures. Both views use the same two local snapshots. Press `Esc` when finished to clear them.

The desktop offers actions based on the current grant and file structure. Metric comparison requires explicit tables with matching names, units and directions. Text comparison matches unique headings; it does not infer why the decision changed. For a [single before/after table](docs/metrics-example.md), use `Ctrl+O` and `Alt+4`. [Format and validation](docs/roadmap.md#metric-reports).

<details>
<summary><strong>Choose a setup:</strong> minimal demo, local models, your files or the optional Java engine</summary>

- **No install:** run `node agentic-os/server/index.js --examples` alone, then open [the travel workspace](http://127.0.0.1:7660/). Stop it before starting the full tour.
- **Local models:** stop the service, prepare the models you want, then restart it. Python 3.12 and Windows PowerShell were used for the commands below. Downloads are separate from the source tree and checked against pinned hashes.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-media.py
.\.venv\Scripts\python.exe scripts\prepare-writer.py
npm.cmd --prefix agentic-os run system
```

- **Your files:** set `AGENTICOS_WORKSPACE` to a dedicated source folder and `AGENTICOS_DATA` to a separate private folder. Run `node agentic-os/server/index.js --system` without `--examples`. Selecting a workspace authorizes local indexing. Do not point it at an entire home directory.
- **Optional task engine:** the approval queue and enhanced Office/PDF retrieval use a separately built Java runtime. See the [runtime guide](agentic-os/README.md). The workspace and basic project canvas run without it.
- **Already running a demo?** Stop standalone instances first. The tour uses ports 7660 and 7663–7666. On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`.

</details>

## Product tour

### Find a moment by sight. Verify it by sound.

The video has no subtitles or descriptive filename. Ask `树林里的视频说了什么` (“What was said in the forest?”). The image model finds **00:07–00:14**. A separate speech model places the spoken word “library” in the same interval. Click the transcript to listen for yourself.

![Find the forest scene by its pixels, inspect the timeline, then use speech to find it again](docs/demos/05-media.gif)

[Open Media](http://127.0.0.1:7667/canvas.html) · [Original clip with sound](agentic-os/media-examples/C001.mp4) · [How the fixtures were made](docs/media-fixtures.md)

### Finish a draft without giving up the pen

Choose *A Light Across the Bay* → *The night crossing* → *Field notes*. Ask for one sentence about the ferry horn. Compare the proposed text with the original. Edit it, approve it or press `Esc` to discard it. AutOS saves a revision without overwriting the source file.

![Studio discovers an unfinished passage, generates a local proposal and rewrites only the selected sentence](docs/demos/06-writing.gif)

[Open Studio](http://127.0.0.1:7667/studio.html) · [Editable Word file](docs/demos/06-field-notes.docx) · [Markdown export](docs/demos/06-field-notes.md) · [Writing guide](docs/studio.md)

### Explore the other workflows

<details>
<summary><strong>Stay in the current app.</strong> Correct a budget without repeating the whole request.</summary>

![Invoke AutOS from Notepad, authorize one file, adjust the limit and return](docs/demos/02-intent.gif)

Open a trip plan in Notepad. Grant a read-only snapshot with `Ctrl+O`. After checking a ¥3,000 limit, type `Actually 3600` within 15 seconds. The result changes from **¥400 over** to **¥200 left**. `Esc` clears access and returns focus to the original window when Windows permits.

</details>

<details>
<summary><strong>Preview a change.</strong> Move a card, check the difference, reopen and undo.</summary>

![Change one expense, preview the new total and undo it after a restart](docs/demos/01-workspace.gif)

Move the itinerary, then change the hotel budget. The preview shows both the item and total. Dismissing it creates no revision. Undoing the accepted edit keeps the new layout.

</details>

<details>
<summary><strong>Close the window.</strong> Come back to the exact task waiting for approval.</summary>

![Review every budget item before resuming the same Java task across a Node service restart](docs/demos/03-tasks.gif)

Check the amounts, limit and plan before approving. A decision in another window invalidates the pending prompt. The Java worker must stay alive for a paused task to survive a Node restart.

</details>

<details>
<summary><strong>Save the question.</strong> Reopen a project review with fresh figures.</summary>

![Pin an intent, switch projects, reopen the updated view and export a native PowerPoint chart](docs/demos/04-brief.gif)

The saved folder follows the question and date range. The downloaded file captures a specific revision. [Download the editable presentation](docs/demos/04-brief.pptx).

</details>

<details>
<summary><strong>Bring your sources.</strong> Combine clips, charts and writing in editable files.</summary>

![Turn selected frames and current metrics into slides, then withdraw access to the clip](docs/demos/05-evidence.gif)

[Presentation with timed evidence](docs/demos/05-evidence.pptx)

![Restore the last section, arrange illustrations, export to Word and switch languages](docs/demos/06-sources.gif)

![Chinese walkthrough: cite a spoken line in a manuscript and export its source frame](docs/demos/06-clip.gif)

[Chinese Word example with a timestamped frame](docs/demos/06-clip.docx)

</details>

The recordings show real interactions with isolated sample data. Captions and click markers were added, and waits were shortened. The Windows walkthrough captures only the participating windows and omits the system file picker. The sample artwork and narration are synthetic. These are not latency or accuracy benchmarks.

## Architecture

### Four runtimes, one review loop

**Intent** resolves scope and corrections. **Content** finds authorized material. **Agent** selects a bounded operation and pauses when approval is required. **Surface** turns the result into interactive components. A correction can interrupt a pending query; late responses cannot replace the last committed view.

[![AutOS runtime architecture: input, routing, execution, content, interactive views, local inference, storage and review](docs/assets/runtime.svg)](docs/assets/runtime.svg)

### A folder follows an intent. A citation follows a version.

Change a spreadsheet and the saved review can refresh. Replace a video and the old citation must not jump to a different scene. Background processing prepares indexes and summaries; the foreground rechecks the source before opening or exporting evidence.

[![Background indexing feeds live retrieval; local writing can reuse compatible token prefixes.](docs/assets/content.svg)](docs/assets/content.svg)

[Content design](docs/autos-content-design.md) · [Media pipeline](docs/autos-media-design.md) · [Desktop interaction design](docs/skydive-engineering.md) · [Rebuild the graphics](scripts/readme-art.py)

## What runs locally

- **Default:** example workspaces bind to loopback. Local rules handle navigation and supported edits. SQLite stores derived content, task history and revisions in plaintext. This is a single-user environment, not an encrypted vault.
- **Optional:** [Chinese-CLIP](https://huggingface.co/Xenova/chinese-clip-vit-base-patch16) ranks sampled frames, [Whisper](https://huggingface.co/Systran/faster-whisper-tiny) transcribes speech, and [Qwen](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) proposes prose. Retrieval can miss a fast shot, and a model can mishear or invent details. Review before publishing.
- **Control and consent:** [batch export](docs/export-control.md) requires both a directory grant and an approved manifest. [Web snapshots](docs/web-sources.md) require a configured URL and an explicit fetch. Use the ledger to inspect the outcome; granting access is not the same as approving a write.
- **Memory:** content and layout caches are separate. Set `AUTOS_KV_CACHE=1` to opt into the local writer's [measured prefix reuse](docs/writer-cache.md). The writer holds one sequence in memory for up to 120 idle seconds. It does not cache answers.
- **Limits:** remote text models require explicit configuration. Revocation cannot recall a file already downloaded. GPU/NPU scheduling and recovery from a lost Java process are not implemented.

## Linux

The web examples remain user-space applications. A separate experimental [Linux image](docs/linux-image.md) boots the local Node and SQLite runtime on x86-64 QEMU. The acceptance run exercises a fresh virtual disk, a saved query across reboot, an upgrade and a deliberately failing trial with rollback. No physical disk or host bootloader is modified.

The [X11 session](docs/linux-session.md) runs in Openbox. The [graphical guest tests](docs/linux-graphics.md) independently verified native terminal handoff, Chromium rendering and an actual query committed from the browser. The graphical validation ISO and the installable serial system are separate builds. See [cross-platform contracts](docs/linux-contracts.md) and [acceptance results](docs/acceptance.zh-CN.md). Image binaries are local build products, not part of the Apache-licensed source package.

## Contributing

Found a reproducible mismatch between a result and its source? Include the smallest **synthetic** example, the command, the expected result and your OS. Do not attach private documents or credentials. Run the relevant checks from the repository root:

```sh
python -m pip install pytest
python -m pytest
npm --prefix agentic-os test
npm --prefix agentic-os run check
```

The [runtime guide](agentic-os/README.md) covers optional Java integration tests and [the demo scripts](scripts/demos/) reproduce the recordings. If AutOS helps you finish a real task, star this repository or contribute a workflow others can reproduce.

## Design references and license

[Opensky](https://saadkamal.github.io/opensky/) informed our approach to interruptible interaction. AutOS extends that idea across the system: a correction supersedes a pending query, a changed source invalidates its approval, and a job can outlive its window. See the [engineering comparison](docs/skydive-engineering.md) and [AutOS kernel contracts](src/autos).

**[Apache License 2.0](LICENSE)** permits commercial use, modification and redistribution under its terms. Retain applicable notices and mark modified files. See [NOTICE](NOTICE). Separately obtained backends, model weights and third-party materials retain their own licenses.
