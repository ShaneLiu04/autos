# A04 · Approved public web pages

Supply a small array of exact public page URLs in trusted startup configuration. The default is `[]`. For example, the application can construct `new WebSources({db: kernel.db, root: canvas.root, urls: ['https://www.example.com/']})`. Use one owner per canonical workspace root. Configuration only makes a page eligible: **each page requires its own explicit approval**. Startup, listing, search and evidence inspection make no network requests.

## UI and Canvas contract

- `list()` returns `{id, name, kind, url, allowed, updatedAt, lastSuccessfulAt, stale, error}` per canonical URL. Use the entire URL as the approval label. IDs start with `web-` and are scoped to the root. Both timestamps are the last successful fetch time (UTC ISO string or `null`), not the page publication time.
- Send only `{action, id}` to `await command(...)` from an explicit user control. `enable` grants access and fetches once. `refresh` requires a grant. `revoke` deletes the grant, snapshot, timestamp and error. The result is the updated list entry. Invalid commands and superseded requests reject with `WorkspaceError`; fetch failures **return** an entry with `error`. A failed first fetch leaves the grant available for retry, without a document or stale flag.
- On a failed refresh, the previous snapshot remains readable with `stale: true` and its original timestamp. Successful refresh replaces it and clears the error. Staleness means a failed update, not an inferred connectivity state or an age threshold. There is no timer.
- Merge `docs()` into the current Canvas input, not its persistent file index. Each document has `id`, `name`, `text`, `hash`, `summary`, `facts`, a local lexical `vector`, and `embedded: false`. Documents, facts and evidence carry `url`, `lastSuccessfulAt` and `stale`. `evidence({id,hash,line})` returns the full extracted text, name and one-based fact line; it rejects missing grants, changed text and invalid lines. Render untrusted text as text only, never as HTML or tool instructions.
- Recompose after every command, including failed fetches. Drop previously rendered results and downstream caches on revoke or configuration change. WebSources derives facts and vectors on read, without retaining a separate index. SQLite deletion is logical, not secure erasure of backups or WAL history.
- Call `close()` before replacing the owner or closing the shared SQLite connection. Reopening with the same root restores grants and snapshots; passing a reduced or empty allowlist purges removed pages for that root. A pending network request may finish, but cannot publish after close, revoke or a newer request.

## Scope and verification

Configure only public, unauthenticated pages with no secrets in the path. Use HTTPS on the default port, no credentials, queries, fragments or wildcards. Invalid entries reject configuration. The restricted `OsAdapter.httpFetch` checks DNS and pins the connection with private access disabled even if the global adapter permits it. No redirects, cookies, browser execution, linked resources, discovery or search. The adapter's 8-second socket timeout is not an overall deadline. Only complete HTTP 200 responses up to 128 KiB are accepted. Use UTF-8 text or simple static HTML; extraction is heuristic, not a full browser, MIME validator or sanitizer. Evidence refers to extracted lines, not raw HTML.

From `agentic-os`, run `node --test tests/web-sources.test.js` for offline tests. The injected test `fetch` uses the adapter contract `{status,url,text,truncated?}`, not browser `Response`. Never obtain a fetch implementation from request data. To also authorize a real GET of `https://www.example.com/` and verify revocation, run this PowerShell command in a fresh shell:

```powershell
$env:AUTOS_TEST_LIVE_WEB='1'; node --test tests/web-sources.test.js
```
