# AutOS, Open Skydive and Opensky: source comparison

AutOS is an independent desktop research project. This comparison concerns the two public implementations below, not OpenAI's internal implementation. We inspected the source at the pinned commits, not just the project pages. Neither reference implementation is bundled, installed or executed by AutOS.

## Open Skydive · Valen Team

Reviewed [cc2df15](https://github.com/Valen-Team/open-skydive/tree/cc2df15feb91a208e3a26856192dd4387dd3fad4) · [Apache-2.0](https://github.com/Valen-Team/open-skydive/blob/cc2df15feb91a208e3a26856192dd4387dd3fad4/LICENSE) · [user documentation](https://valen-team.github.io/open-skydive/).

The [session controller](https://github.com/Valen-Team/open-skydive/blob/cc2df15feb91a208e3a26856192dd4387dd3fad4/src/session.mjs#L268-L312) separates the current task from conversation history and clears pending work when interrupted. Its [review flow](https://github.com/Valen-Team/open-skydive/blob/cc2df15feb91a208e3a26856192dd4387dd3fad4/src/session.mjs#L375-L417) resolves a specific pending decision, not any future operation. [Local commands](https://github.com/Valen-Team/open-skydive/blob/cc2df15feb91a208e3a26856192dd4387dd3fad4/src/local.mjs) and short-lived follow-ups keep common interactions cheap.

AutOS applies those ideas to content rather than screen coordinates:

- **A01:** a budget preview is read-only. The UI shows the proposed cost and total before the user commits. The service recomputes the change against the original hash, version and intent. Dismissal writes no revision. The existing direct programmatic edit API remains available; this is not a blanket guarantee for arbitrary API callers.
- **A03:** confirmation covers the actual names, amounts, limit, source and Java plan. Replacing a plan or deciding in another tab invalidates the old prompt. A rejected plan must not enter the engine's replan branch. See [queue](../agentic-os/server/tasks.js) and [tests](../agentic-os/tests/tasks.test.js).
- **A06:** a new proposal for a section retires its older review token. An older tab cannot approve that stale candidate. See [Studio tests](../agentic-os/tests/studio.test.js).

## Opensky · Saad Kamal and contributors

Reviewed [4283454](https://github.com/saadkamal/opensky/tree/4283454d73fbd5906810eba85300636d83fa2001) · [MIT](https://github.com/saadkamal/opensky/blob/4283454d73fbd5906810eba85300636d83fa2001/LICENSE) · [engineering notes](https://saadkamal.github.io/opensky/inside-opensky/).

The [command recognizer](https://github.com/saadkamal/opensky/blob/4283454d73fbd5906810eba85300636d83fa2001/app/commands.js) normalizes aliases, while [conversation routing](https://github.com/saadkamal/opensky/blob/4283454d73fbd5906810eba85300636d83fa2001/app/conversation.js) requires an explicit follow-up instead of guessing. The [turn handler](https://github.com/saadkamal/opensky/blob/4283454d73fbd5906810eba85300636d83fa2001/app/chat-completions.js#L81-L121) cancels the previous turn and checks it again after asynchronous work.

- **A02:** `Budget limit 3000` followed by `Actually 3600` is local. A bare number, a different operation, a new file grant or a gap longer than 15 seconds cannot silently reuse the old operation. `Stop` clears the grant. See [desktop context](../agentic-os/desktop/context.js).
- **A04–A05:** a replacement question or explicit stop supersedes the pending query, not the last saved view. Slow providers can finish work internally, but stale results cannot publish a new canvas or overwrite its saved plan. `Esc` also pauses media when no query or dialog is active. See [canvas tests](../agentic-os/tests/canvas.test.js).

## Reproduce the comparison

Use `npm.cmd --prefix agentic-os run tour` after setup. The tour is local and uses separate sample directories. The browser recordings use real input events with English captions and highlights; A02 uses native keyboard events and captures only the two demo windows. The GIFs intentionally shorten wait times. No latency or accuracy comparison with either upstream project is implied.

Run the numbered scripts in [scripts/demos](../scripts/demos/) sequentially with the setup documented in the [runtime guide](../agentic-os/README.md). A05 finishes real background indexing before it starts Chrome. It refuses to record the sample as a success if the speech cues are missing.
