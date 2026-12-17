# Offline AutOS contract check

Use Node 22.13+ with `node:sqlite` and FTS5 (trigram tokenizer). From the repository root on Windows:

```powershell
node distribution/contracts.mjs
```

For the console guest, package `distribution/contracts.mjs` as `/contracts.mjs` alongside `/opt/autos/package.json` and `/opt/autos/server/*.js`. In the unprivileged serial shell run:

```sh
node /contracts.mjs
```

The script resolves the server modules from its own URL, independent of the shell directory. No HTTP service, network, Java, model, npm install or test runner is required by the check. The server's Markdown path must be independent of `docx`: if `manuscript.js` loads that package unconditionally, a development machine with dependencies installed can pass while the bare guest fails at A08 with `WorkspaceError` code `EXPORT`. Do not skip approval or substitute a mock exporter.

The check creates one `autos-contracts-*` directory under `TMPDIR` or `TEMP`, falling back to `/state/home` in the guest. The parent must exist, be writable and support hard links. Workspace, SQLite data and export destination are separate subdirectories. It ignores the running service's workspace and database, closes its own handles and removes only its temporary tree in `finally`, including on assertion failure.

## Expected output
Require exit code 0 and these stdout lines in order (Node warnings on stderr are separate):

```text
AUTOS CONTRACT A01 revision OK
AUTOS CONTRACT A03 queued-cancelled OK
AUTOS CONTRACT A04 offline-recall OK
AUTOS CONTRACT A08 markdown OK
AUTOS CONTRACT SQLite readback OK
AUTOS CONTRACTS PASS
```

A failed assertion, import, export or cleanup produces a nonzero exit and no final `AUTOS CONTRACTS PASS`. For example, a missing unconditional `docx` import during approval leaves A04 as the last successful marker.

- A01 edits one budget amount, checks the total and exact remaining text (including CRLF and spaces), restores the revision and compares original file bytes.
- A03 submits against that revision, reopens the queue, retries the same key and cancels before the first tick. Any worker launch fails the check. No Java execution is claimed.
- A04 asks for Orchid with offline indexing and the Java bridge unavailable, pins the intent and checks source evidence again after reopening.
- A08 rejects a preview, checks consumed and ungranted approvals, grants and approves exactly one Markdown file, checks its bytes, then revokes and verifies a fresh approval is denied without changing the output.
- A separate read-only SQLite connection verifies revision history, queued/cancelled transitions, pinned intent, revoked permission and audit outcomes.

Restart here means closing and recreating the runtime and database connection in one process. This is not a reboot, display-session, HTTP or cross-upgrade persistence test.
