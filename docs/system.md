# AutOS System · One workspace, one set of grants

Run from the repository root with Node 22.13+ and installed npm dependencies. `system` is a single-origin alternative to `tour`: one SQLite database, one content index, one source policy, and a single active workspace. It is not a migration of the old example stores. Old standalone profiles remain available.

```powershell
npm.cmd --prefix agentic-os run system
# Optional: open the Windows intent panel in a second terminal.
npm.cmd --prefix agentic-os run desktop -- --system
```

Open [Home](http://127.0.0.1:7667/). An intent opens the appropriate local view. If another desktop instance already owns the shortcut, quit it first. `--system` selects the shared origin for the native panel. The command bar still grants a local file snapshot separately; a panel grant does not silently add files to the index.

The launcher copies missing examples to `agentic-os/build/system-examples`, stores state in `~/.autos/system-examples`, and prepares an empty batch target at `agentic-os/build/sample-exports`. The target is not authorized by default. The Java queue is shown only when the local adapter has been built. A05 media and A06 writing models are optional. “Manual editor” and degraded sources indicate what is actually available.

## Own workspace

Create dedicated source, state and export directories first. Do not place one inside another. Use a new data directory for each root. Avoid pointing the indexer at your home folder, downloaded software or credentials.

```powershell
$env:AGENTICOS_WORKSPACE='D:\Projects\Selected'
$env:AGENTICOS_DATA='D:\Projects\State'
$env:AUTOS_EXPORT_DIR='D:\Projects\Deliverables'
$env:AUTOS_WEB_URLS='["https://www.example.com/"]'
$env:AUTOS_KV_CACHE='1'
node agentic-os/server/index.js --system
```

The last three settings are optional. Web access and background writes require a separate decision in the [control center](http://127.0.0.1:7667/control.html). These settings apply to this shell session. Do not enable remote model endpoints on private content unless the transfer is authorized.

## What to try

1. **Provenance.** Ask `分析星舟项目过去半年的进展`. Open a chart point to verify the original line. In Controls, add an operator-configured Web source by approving its exact address. Refresh deliberately. Failed updates keep an explicitly dated, stale snapshot until the next successful refresh or revocation. A query does not initiate an HTTP search.
2. **Memory.** In Controls → Personalization, put the timeline first. Repeat the query and restart the service. A compatible viewer reuses the component order, not a cached answer. Change one CSV and inspect the updated plot. The service tracks content loads from the persisted cache separately from layout hits and writer token usage. Running the filesystem poll is not counted as a cache hit.
3. **Publication.** Preview two Markdown files, reject them, and verify that the destination is still empty. Grant that directory, review a fresh preview, then approve it. Confirm the output filenames and download the JSONL ledger. Revoke and verify the next write is blocked. Revocation cannot recall exported copies. The batch policy controls server-side writes, not user-initiated browser downloads.
4. **Forgetting.** Clearing the viewer cache removes layout entries only. Clearing KV terminates the model worker. Forgetting personalization clears the last query, pinned folders, citations, layout and style preferences, focus and pending reviews. It preserves local drafts, content indexes, existing directory permissions and the audit log. A draft referring to a now-missing clip requires explicit detachment before another export.

## Implementation choices

- AutOS's `src/autos/cache/viewer.py` separates a view's shape from its data. AutOS extends that boundary to a per-root SQLite layout cache of 64 entries, keyed by renderer version, mode, route and compatible model context. Only validated component permutations are saved. Content hashes and grants are checked independently; clearing a layout does not remove evidence.
- Java runtime's `MultiLevelCacheService` and `QueryIntentCacheService` informed the memory/SQLite cache-aside split. No Redis server is required. The Java planner and rank fusion are still separate optional integrations, not substitutes for a measured model cache.
- Open Skydive's specific review identity and Opensky's interruptible turns informed the expiring export manifest and rejection of late results. See [source comparison](skydive-engineering.md).
- `canvas_identity` follows a file across a rename within the same workspace when the filesystem exposes a stable device, inode and creation time. Where unavailable, it falls back to path identity. A move to another volume is not a guaranteed rename. A withdrawn source stays excluded at its prior path and by known identity. The original A01 ledger remains path-scoped.

## Verification

```powershell
node scripts/measure-cache.mjs
python scripts/verify-control.py
node distribution/contracts.mjs
node --test linux-session/session.test.mjs
```

Use Chrome and Python Playwright for the control-center check. These checks use temporary data; there is no screen recording. For real-model testing, run [writer cache measurements](writer-cache.md) separately from the VM tests. See [batch transaction boundaries](export-control.md), [approved web sources](web-sources.md), [Linux session](linux-session.md), [guest graphics](linux-graphics.md), [cross-platform contracts](linux-contracts.md) and [boot and recovery](linux-image.md).
