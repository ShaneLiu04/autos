# A08 · Reviewed batch exports

Create a dedicated, user-owned local directory **before** starting the server. Use a
filesystem supporting hard links (for example NTFS or ext4). The directory must
not contain or be inside the indexed workspace or application data directory.
Do not share write access to it or its parents with untrusted processes.

Construct `new ExportControl(canvas, studio, {directory, dataDir})` once per
workspace. `directory` comes only from trusted launch configuration. The
SQLite database parent is automatically protected; also pass `dataDir` when
state is stored separately. Missing, linked, overlapping and inaccessible
directories disable the grant. `close()` invalidates pending previews; call it
before closing the shared Canvas database.

## Control endpoint contract
Use the same trusted local request checks as Studio. `await control.state()`
returns `{directory, granted, documents, events}`. `directory` is a path or
`null`. Documents contain only `id`, `name`, `version` and `hash`. Events
are newest first, limited to 50; `time` is Unix milliseconds.

Pass a single JSON object to `await control.command(body)`. Extra fields are
rejected, including client-supplied paths, filenames and approval flags.

1. `{"action":"preview","ids":["…","…"],"formats":["md","docx"]}` returns
   `{batch, token, expires, directory, documents, files}`. Display the exact
   reviewed list. This needs no write grant. Select 1–20 distinct Markdown
   drafts and one or both formats. Output names are generated server-side.
2. `{"action":"reject","token":"…"}` consumes the preview without writing.
   Request a new preview before trying again.
3. `{"action":"grant"}` acknowledges only the configured directory and returns
   `{granted:true}`. It does not approve any batch.
4. `{"action":"approve","token":"…"}` consumes the preview even on failure.
   With a valid grant, success returns `{batch, files, directory, bytes}`.
   Files are in draft order, then requested format order. A changed selection
   needs a new preview. Clear the old token whenever the selection changes.
5. `{"action":"audit"}` returns a **string** of newline-terminated JSON
   records, oldest first, for this workspace. Send directly as
   `application/x-ndjson` or wrap once as `{jsonl}` in a JSON transport.
   Records include action, outcome, batch ID where applicable, and metadata
   such as reviewed names, hashes, versions and output sizes. They omit draft
   bodies, preview tokens, attachment text and raw exceptions. Treat paths
   and document names as private. Protect the SQLite database and audit copy.
6. `{"action":"revoke"}` returns `{granted:false}`. This persists even if the
   directory disappeared, cancels previous reviews and blocks publication
   until a fresh grant. Already exported files remain untouched.

Map `WorkspaceError` to HTTP 409 (`{error:err.message, code:err.code}`).
`INVALID` covers malformed commands and Studio validation; `DIRECTORY`,
`DENIED`, `EXPIRED`, `STALE`, `EXISTS`, `LIMIT` and `EXPORT` describe other
blocked operations. Refresh state and re-preview; never retry approval
automatically. Unexpected server/database errors should use a generic 500.

## Publication and limits
Only 32 unconsumed previews are held in memory, for five minutes apiece.
SQLite holds one permission per workspace, bound to the real directory
identity and a revocation generation. The full SQLite journal is independent
of recent receipts. A preview does not reserve filenames.

Studio renders the reviewed versions in memory (64 MiB aggregate output
limit). The controller rechecks the whole batch, including source access,
index identity, attachments, hashes and versions, before staging and before
publishing. Each temporary file is exclusively created and flushed in the
destination. Hard links publish complete files without replacing existing
entries. On ordinary failure the controller attempts to remove its own
staging files and outputs, checking file identity before unlinking.

Atomic visibility is **per file**, not a filesystem transaction covering
the batch and SQLite. A process crash can leave `.autos-*.tmp` files or a
partial batch. Inspect the directory and journal before retrying. Portable
Node path checks cannot exclude concurrent hostile parent-directory swaps.

Run from `agentic-os`: `node --test tests/export-control.test.js tests/studio.test.js tests/canvas.test.js`.
