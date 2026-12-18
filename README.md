<p align="center"><img src="docs/assets/autos.svg" width="72" alt="AutOS"></p>
<h1 align="center">AutOS · AI-Native Agentic OS</h1>
<p align="center"><strong>Give your desktop a goal. Keep the evidence behind every decision.</strong></p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#quick-start">Quick start</a> · <a href="#product-tour">Demos</a> ·
  <a href="#build-a-capability">SDK</a> · <a href="#architecture">Architecture</a> ·
  <a href="#linux">Linux</a> · <a href="#contributing">Contribute</a>
</p>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-00796b" alt="Apache 2.0"></a>
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-315573" alt="Node.js 22.13+">
  <img src="https://img.shields.io/badge/Windows-native_desktop-315573" alt="Windows desktop">
  <img src="https://img.shields.io/badge/Linux-experimental-52677b" alt="Linux experimental">
</p>

**AutOS is a local-first operating environment for work that spans applications.** Ask for a project review, inspect a chart down to its source row, and keep a watch on the metric. If the data changes, the system can bring you a draft for review while the original decision stays tied to the evidence you saw.

![A project review becomes an editable briefing. After a restart, one changed CSV row is reviewed and updated in place.](docs/demos/15-board.gif)

**Watch the number change from 86.4% to 91.2%.** The board hides the outdated result until the user reviews the new row. Their note, layout and release criterion survive the restart. A better number does not grant permission to ship.

Skydive-style desktop interaction raises a useful design question: when software already exposes structured data, why make an agent recover it from pixels? AutOS separates **what a tool can do** from **how you work with its results**. The same source can feed a chart, a document, a standing goal and a decision record. The runtime checks the source version and the user's permission at each handoff.

AutOS runs above an existing OS. The Windows host is the primary desktop experience; Linux builds are experimental. This is an independent project, not an OpenAI product.

## Quick start

From the repository root on Windows, with Node.js 22.13+ and npm:

```powershell
npm.cmd --prefix agentic-os ci
npm.cmd --prefix agentic-os run native
```

After installation, [Start-AutOS.cmd](Start-AutOS.cmd) launches the same session. Electron starts a local service on a free loopback port. **The first walkthrough needs no API key, model weights or Java runtime.** Home and the command menu support English; several tools still use Chinese labels. Use the exact sample commands below.

### Your first project review

1. On Home, select **Review Xingzhou** or enter `分析星舟项目进展`. Select the September dip and verify `69.8%` in [the sample CSV](agentic-os/canvas-examples/实验室/回归测试.csv).
2. Press `Ctrl+K`, choose **Work board**, and select `加入当前查询来源`. Check the source list before confirming. This adds source references, not a frozen copy of the query's date filter.
3. Select September on the board and click `关联此行`. The matching [review minutes](agentic-os/canvas-examples/会议/评审纪要.md) are a suggestion. Select the lines that actually support your decision, write a short rationale and save the checkpoint.
4. Return to the board. Add a note, type `brief`, and drag the dotted handle to arrange the briefing. `演示画布` hides editing controls. Press `Esc` to return.

**Two ways in.** `Ctrl+Alt+J` opens the Windows panel from another application (`Ctrl+Alt+K` is the fallback). `Ctrl+K` inside the workspace brings up destinations, pending reviews and authorized extensions. Use the arrows and Enter to select, or Esc to close. Search text does not silently become an extension call.

<details>
<summary><strong>Choose your environment:</strong> browser, your own files, local models or Java</summary>

- **Browser:** run `npm --prefix agentic-os run system` instead of `run native`, then open [Home](http://127.0.0.1:7667/). To attach the Windows panel to this service, run `npm --prefix agentic-os run desktop -- --system` separately. The two launch modes use separate example stores. Links to port 7667 in this guide refer to the web profile only.
- **Your files:** set `AGENTICOS_WORKSPACE` and `AGENTICOS_DATA` to separate, non-nested absolute directories before starting the native host. For the web host use `node agentic-os/server/index.js --system` without `--examples`. Choosing a source folder authorizes indexing. Start with a small, dedicated folder, not your home directory.
- **Local models:** stop the host and run only the preparation steps you need. The first downloads require internet access. For speech alone use `--asr-only` on the media command.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-media.py
.\.venv\Scripts\python.exe scripts\prepare-writer.py
```

- **Optional Java runtime:** budget approvals and enhanced Office/PDF ingestion require a compatible, separately built backend. [Adapter setup](agentic-os/README.md) · [Model and workspace settings](docs/system.md)
- **Minimal sample:** `node agentic-os/server/index.js --examples` runs the [travel editor](http://127.0.0.1:7660/) without npm dependencies. This is a standalone example, not the unified desktop.

</details>

## Product tour

### Follow a goal after you close the window

Enter `持续关注星舟项目首条命中率低于90%`. With the bundled data, the latest value is 86.4%, so confirming this rule produces a draft immediately. You choose the source, threshold, lifetime and trigger budget. Save a review preference if you want the next draft to put evidence first.

![While Chrome is closed a local measurement crosses a threshold. After restart the user reviews one draft and records a decision.](docs/demos/16-17-goals.gif)

The recording uses a separate latency fixture. Chrome exits before P95 changes from **184 to 236 ms**. The test reads SQLite before reopening the UI: one draft exists and the board is untouched. After a service restart, the same draft awaits review. Approving it creates an independent note; an optional decision is recorded in the same transaction. [Run the experiment](scripts/demos/16-17-goals.py) · [Goal lifecycle](docs/roadmap.md#standing-goals)

### Find the decision affected by a correction

December's corrected value is not a new month. The original 184 ms and corrected 236 ms refer to the same observation. AutOS flags the linked decision, shows the **unchanged 200 ms rule** beside it and lets a reviewer append a new judgment. A read-only historical view never replays a job.

![Compare the original and revised evidence, then follow a measurement back to two decisions](docs/demos/12-13-history.gif)

Only explicitly selected facts count as dependencies. A shared project and month suggest a connection, not causation. [Evidence rules](docs/roadmap.md#evidence-history) · [Reproduce the recording](scripts/demos/12-13-history.py)

### Speak, select and revise without losing context

<details>
<summary><strong>Compare two reports without uploading them</strong> · Windows panel, no model needed</summary>

Press `Ctrl+Shift+O` and select [baseline](docs/metrics-baseline.md) and [current](docs/metrics-current.md) in order. Within 15 seconds, enter `regressions only`. Latency rose while throughput fell. `unmatched only` separates changed units, additions and missing values. Press `Alt+5` to compare the release decisions, then `Alt+4` to return to numbers. The same two snapshots support both views. [Supported formats](docs/roadmap.md#metric-reports)

For a passage from another app, use `Ctrl+Shift+V`. On supported Windows controls, explicitly request the previous window's selection within 30 seconds. Review it or paste plain text. Use A alone for search, A and B for comparison, or send A as an **unsaved** board draft. `Esc` clears the grant. [Selection handoff](docs/roadmap.md#windows-selection-handoff)

</details>

<details>
<summary><strong>Check an image by voice</strong> · local Whisper and Chinese CLIP</summary>

![A spoken description is reviewed before matching an image. A revised description changes the score.](docs/demos/21-visual.gif)

Use `Ctrl+I` for a JPEG or PNG. Hold `F8` to speak, review the final transcript, then press Enter. A partial transcript is a preview, not a command. Editing the description retires the previous match. In system mode you can carry the reviewed **text only** into a discovery preview. The image is not subscribed or indexed. The demo uses a synthetic microphone. Similarity is not a probability or open-ended visual question answering.

[Native guide](docs/native-desktop.md) · [Voice and image recording](scripts/demos/21-visual.py)

</details>

<details>
<summary><strong>Bring new footage to an interview brief</strong> · authorized folder, seven-day watch</summary>

![Discover a forest scene in an incoming video, review its matching speech and add two references to the board](docs/demos/18-20-activity.gif)

Enter `订阅画面：绿色树林里的小路`, select a folder and a brief, then add a new file. In the sample, visual matching locates **00:07–00:14**. Whisper independently identifies what was said in that interval. Review the original before both references are added together. No automatic upload or continuous screen capture.

[Watch rules](docs/roadmap.md#activity-runtime) · [Original video](agentic-os/media-examples/C001.mp4) · [Media search demo](docs/demos/05-media.gif) · [Reproduce discovery](scripts/demos/18-20-activity.py)

</details>

<details>
<summary><strong>Turn evidence into an editable deliverable</strong> · Studio, Word and PowerPoint</summary>

![Propose a change to one passage and keep the rest of the draft intact](docs/demos/06-writing.gif)

In Studio, choose *A Light Across the Bay → The night crossing → Field notes*. Review a rewrite, edit it or discard it before saving. The source stays intact. A pinned query follows changes; an export captures a specific revision.

[Writing guide](docs/studio.md) · [Word](docs/demos/06-field-notes.docx) · [Markdown](docs/demos/06-field-notes.md) · [PowerPoint](docs/demos/04-brief.pptx) · [Slides with media](docs/demos/05-evidence.pptx) · [Chinese document with timecode](docs/demos/06-clip.docx)

More recordings: [editing and undo](docs/demos/01-workspace.gif) · [Windows handoff](docs/demos/02-intent.gif) · [budget approval](docs/demos/03-tasks.gif) · [source review](docs/demos/04-sources.gif) · [briefing](docs/demos/04-brief.gif) · [clip citations](docs/demos/05-evidence.gif) · [multilingual editing](docs/demos/06-sources.gif) · [speech to document](docs/demos/06-clip.gif)

</details>

Recordings use isolated sample data. Some show earlier navigation. Captions and pointer markers were added, file pickers may be omitted and waits are shortened. These are workflow demonstrations, not speed or accuracy benchmarks.

## Build a capability

**An extension supplies a transformation. AutOS supplies the permission check, renderer and review step.** In **能力中心**, install the [quality-check example](agentic-os/public/quality.autos.json), grant `实验室/回归测试.csv` and use `Ctrl+K` to select it. You can also enter `运行能力：检查检索质量` in the global panel. Rows below 75% appear with line numbers. Pin the result, restart, then revoke the grant. The old card becomes unavailable.

![Install, authorize, invoke and uninstall a capability on the native desktop](docs/demos/21-22-native.gif)

Try an external package without installing it:

```sh
node agentic-os/scripts/sdk.mjs validate sdk/examples/follow-up.autos.json
node agentic-os/scripts/sdk.mjs run sdk/examples/follow-up.autos.json sdk/examples/review.md
```

The sample returns the two unchecked items on lines 3 and 5. API 1 supports bounded CSV/TSV comparisons, text extraction and time-stamped speech cues. It does **not** run third-party scripts. [SDK contract](sdk/README.md) · [Speech example](sdk/examples/interview.autos.json) · [Native desktop recording](scripts/demos/21-22-native.py)

## Architecture

**Four runtimes share one task.** Intent resolves scope and corrections. Content prepares authorized evidence. Agent coordinates bounded execution and review. Surface binds results to components that can trigger another action. If a request is superseded, its late response cannot replace the active view.

[![Intent, Content, Agent and Surface runtimes and their feedback paths](docs/assets/runtime.svg)](docs/assets/runtime.svg)

### Reuse work without freezing the answer

- **Content:** in the [five-source offline check](scripts/measure-cache.mjs), editing one CSV invalidated one parse. Four sources were reused and the chart picked up the new value.
- **Layout:** the viewer cache stores compatible component order separately from the evidence. A briefing can reuse the arrangement while verifying new rows.
- **Inference:** in a [local CPU writer run](docs/writer-cache.md), changing a prompt's final word reused 187 prefix tokens and evaluated 7 new input tokens. The model still generated an answer. Set `AUTOS_KV_CACHE=1` to opt in.

[![Content ingestion, retrieval, evidence checks and cache lifetime](docs/assets/content.svg)](docs/assets/content.svg)

[Content design](docs/autos-content-design.md) · [Media pipeline](docs/autos-media-design.md) · [Interaction research](docs/skydive-engineering.md) · [Artwork source](scripts/readme-art.py)

## What runs locally

- **Data:** local services listen on loopback. SQLite stores indexes, notes, goals and revisions in plaintext. Use a trusted single-user machine; this is not an encrypted vault.
- **Consent:** temporary selections are not silently indexed. Deleting or revoking a source removes dependent checkpoints, including attached board snapshots. Independent notes and previously exported copies remain. [Export policy](docs/export-control.md) · [Web snapshots](docs/web-sources.md)
- **Compute:** foreground requests can defer or interrupt media indexing. Under memory pressure the system can release the worker and retry the file from the beginning. CPU is the tested path. GPU/NPU performance, continuous video understanding and general autonomous execution are not established.
- **Continuity:** the local service must be running to observe changes. It does not work while powered off. A paused Java task survives a Node restart only if its worker is still alive.

## Product direction

The next release is about making these workflows feel like one product. The priorities are a consistent command language and visual system, smoother transitions between speech, selection and media, and a broader SDK with explicit access boundaries. **The test is whether a user can change tools without losing evidence, edits or control.**

[Engineering roadmap](docs/roadmap.md) · [Reproduce the board demo](scripts/demos/15-board.py) · [Sample provenance](docs/media-fixtures.md)

## Linux

The web examples remain user-space applications. A separate experimental [Linux image](docs/linux-image.md) boots the local Node and SQLite runtime on x86-64 QEMU. The acceptance run exercises a fresh virtual disk, a saved query across reboot, an upgrade and a deliberately failing trial with rollback. No physical disk or host bootloader is modified.

The [X11 session](docs/linux-session.md) runs in Openbox. The [A21 disk trial](docs/native-desktop.md#linux-x11) boots an installed X11 system, verifies native app switching and capability persistence, then tests upgrade and rollback. It uses a light xterm client in Xvfb. Earlier [Chromium guest validation](docs/linux-graphics.md) and the serial image are separate tests, not a bare-metal graphical installer. See [cross-platform contracts](docs/linux-contracts.md) and [acceptance results](docs/acceptance.zh-CN.md). Image binaries are local build products, not part of the Apache-licensed source package.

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
