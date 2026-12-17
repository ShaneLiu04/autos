# AutOS runtime

**English** · [简体中文](README.zh-CN.md) · [Product demos](../README.md)

AutOS is licensed under [Apache-2.0](../LICENSE). See [NOTICE](../NOTICE) for attribution. Optional external backends, model weights and dependencies retain their own licenses.

## Choose a workspace

**Recommended:** `npm ci` followed by `npm run system` opens the shared [workspace service](http://127.0.0.1:7667/). Start `npm run desktop -- --system` separately to target the same origin from Electron. See [system configuration](../docs/system.md) for directory grants, memory, web snapshots and the control center. `node server/index.js --system` uses your configured folders instead of staging examples.

Start in `agentic-os/` with Node.js 22.13 or newer. Run `npm ci` before using the desktop, Studio or Office exports. The commands below run separate example profiles bound to loopback. You do not need to run every service.

`npm run tour` starts all web examples in one process. Port 7660 directs you to the shared travel and approval workspace on 7663. If the Java adapter is absent, the travel editor is still available, without the task queue. Media indexing runs one background batch at a time. Stop the tour before starting a standalone service on the same port.

- `npm run studio` → [7666](http://127.0.0.1:7666/): bilingual Markdown editor, local writing proposals and Word export. [Prepare the writer and media tools](../docs/studio.md).
- `npm run media` → [7665](http://127.0.0.1:7665/): search images and speech, play clips and cite frames. Install `media/requirements.txt` in the repository’s `.venv`, then run `../scripts/prepare-media.py` with that interpreter. [Media limits](../docs/autos-media-design.md).
- `npm run canvas` → [7664](http://127.0.0.1:7664/): saved queries, live charts, source inspection and slide export. The table format uses a date column, optional project column and numeric fields with units. [Example sources](canvas-examples/).
- `npm run tasks` → [7663](http://127.0.0.1:7663/): Java-backed approval queue. Open a travel document first. The Java worker must survive a Node restart to continue a paused job.
- `npm run examples` → [7660](http://127.0.0.1:7660/): local travel workspace. `npm start` uses your configured directory. `npm run demo` initializes the legacy demo at `/index.html`.
- `npm run desktop` starts the Electron intent panel. `Ctrl+Alt+J` opens it. `Ctrl+O` selects a file, `Ctrl+T` opens tasks and `Esc` clears the grant. Type `Open Studio` to open the running Studio.

For your own data, run `node server/index.js --studio`, `--media`, `--canvas` or `--craft` without `--examples`. Assign each profile a separate `AGENTICOS_DATA` directory outside its `AGENTICOS_WORKSPACE`. The directory is an indexing grant. Use a dedicated folder; derived content is stored locally in plaintext. Example profiles disable remote text model endpoints. Do not enable `--enable-models` with sensitive files.

## Optional Java runtime integration

The Java adapters use the production classes from a compatible local backend (not bundled). Set `$runtime` to its root. The adapter discovers the package containing `craft/CraftEngine.class` under `backend/target/classes` and compiles the two worker sources against it. You need JDK 17 and Maven. If `CraftEngineHelpersTest` has already run in that build, the preparation script can use its resolved classpath and exclude test classes. Otherwise generate the runtime classpath:

```powershell
$runtime = 'D:\AutOS-Runtime'
$cp = Join-Path $env:TEMP 'autos-runtime.txt'
mvn.cmd -f "$runtime\backend\pom.xml" compile dependency:build-classpath "-Dmdep.outputFile=$cp" "-DincludeScope=runtime"
python ../scripts/prepare-craft.py $runtime --classpath $cp
```

Rebuild after moving the checkout or updating dependencies. This enables local Office/PDF extraction, rank fusion and the real collaborative Craft Engine budget-check scenario. It does not run the full Spring Boot stack or a remote agent cluster.

## Run checks

```powershell
npm run check
npm test
# Strict mode: fail rather than skip missing Java adapters.
$env:AUTOS_REQUIRE_CRAFT='1'
npm test
..\.venv\Scripts\python.exe -m unittest discover -s media
```

The Python media tests require prepared weights. The original Python kernel tests run separately with `python -m pytest` in the repository root. Reproducible demo scripts live under [scripts/demos](../scripts/demos/); they rebuild the checked-in recordings using temporary workspaces. The A02 recording needs an interactive Windows desktop and classic Notepad. The other browser recordings use Chrome and Playwright.
