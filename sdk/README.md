# AutOS capability SDK · API 1

A capability is a declarative `.autos.json` file. The runtime owns input selection, parsing, rendering, review and withdrawal. The file cannot supply JavaScript, HTML, shell commands, paths, network endpoints, credentials or a background process. This is a small data transformation API, not a sandbox for arbitrary code.

## Build your first capability

Copy [the checklist example](examples/follow-up.autos.json), choose a unique dotted ID and a command, and change `filter.contains` to the literal text you want to find. No changes to the shell or service are needed.

From the repository root, with Node.js 22.13+:

```sh
node agentic-os/scripts/sdk.mjs validate sdk/examples/follow-up.autos.json
node agentic-os/scripts/sdk.mjs run sdk/examples/follow-up.autos.json sdk/examples/review.md
```

The local CLI reads the explicit example input, prints a structured result and does not install or grant anything. The sample produces two items, from lines 3 and 5.

1. Start `npm --prefix agentic-os run native` or the `system` profile. Put a copy of the sample Markdown in your chosen workspace. In **能力中心** choose **导入能力包**, select the JSON and review its declaration.
2. Confirm installation, then separately select and grant the indexed file version. Run `运行能力：列出待办` via the global panel or Home. Invoking an installed extension outside its grant does not choose a new file.
3. Review the result and pin it to the work board. The board stores a reference, not a result copy. Only the latest preview for the capability is accepted, for up to two minutes. Changes to the file invalidate the grant. Re-grant explicitly to use a different version.
4. Revoke or uninstall. The old card becomes unavailable, no subscription survives uninstall, and installing the same ID again does not inherit access.

## Contract

All keys are required. Unknown keys and unknown API versions are rejected. A workspace supports up to 24 capabilities. Import UTF-8 JSON of at most 16 KiB. IDs and commands must be unique in that workspace.

- `api`: `1`. `id`: lowercase dotted names such as `team.release-check`. `version`: three numeric components. `title` and `command`: short plain text. The reserved `运行能力：` or `run extension:` prefix prevents ambiguity with system actions.
- `permission`: `snapshot.read` only. `trigger`: `manual` or `change-notice`. A notice asks for a new grant on Home; it never grants access or runs a changed file.
- `input: "csv"` or `"tsv"`: one header row, up to four label columns in `labels`, a numeric `filter` with `column`, `operator` (`lt`, `gt`, `eq`) and `value`. Set `unit` for display only. `view` is `bars` or `table`. The [quality check](../agentic-os/public/quality.autos.json) matches values below 75. Values must be plain decimal numerals and use JavaScript number precision. No formula evaluation or multiline cells. Bar lengths show absolute magnitudes; values retain their signs.
- `input: "lines"`: Markdown or plain text, including flat CSV/TSV as raw lines. `input: "speech"`: time-aligned utterances from the existing local ASR index. Both use `filter.contains`, `view: "list"`, `labels: []`, `unit: ""`. [Interview example](examples/interview.autos.json) matches a place name in speech, not file names or adjacent subtitle files. For CLI testing supply a JSON array with `origin: "speech"`, numeric `start`, `end` and string `text`. No model weights or raw media are handed to the package.
- Results include the matching lines (or time ranges), a total count and at most 60 displayed rows. Text inputs are bounded to 1 MiB and 10,000 lines. The built-in viewer uses text nodes rather than executing markup. Exported application artifacts or notes you independently create are not recalled by revoking an extension.

## Runtime and validation

[Evaluator](../agentic-os/server/extension-kit.js) · [Workspace grants](../agentic-os/server/extensions.js) · [Renderer](../agentic-os/public/extension-view.js) · [Contract tests](../agentic-os/tests/extensions.test.js)

`node --test agentic-os/tests/extensions.test.js agentic-os/tests/media.test.js` exercises compatibility, changing sources, replacement of stale previews, grant isolation, board capacity rollback and speech timing. `python scripts/demos/21-22-native.py --check` exercises two real Electron launches on Windows, using an isolated profile and a synthetic CSV.
