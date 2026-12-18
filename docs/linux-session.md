# AutOS X11 session (A09 / A21)

AutOS is a separate display-manager choice. Selecting it starts Openbox, the unified local service and a Chromium app window automatically. Openbox manages native windows and global shortcuts; Chromium renders the workspace. This overlay is not a bootable image, a Wayland compositor or a replacement for another user's desktop. See [X11 slot acceptance](native-desktop.md#linux-x11) for the installed VM workflow.

## Build a guest overlay

From the repository root with Node 22.13+ (including `node:sqlite`):

```sh
node --test linux-session/session.test.mjs
mkdir -p build/linux-session
node linux-session/stage.mjs --stage "$(pwd -P)/build/linux-session/guest" --prefix /usr
```

Use a **new** directory under a trusted existing parent each run. The installer rejects missing/relative staging paths, an existing destination (including `/`), redirected parents and non-plain prefixes. It only writes a new tree; there is no live-install, enable, autologin or default-session operation. `--prefix` is the absolute path **inside** the guest, default `/usr`. For other prefixes configure the guest display manager to scan that prefix's `share/xsessions`.

Have the distribution builder package the contents of `guest/` into an **offline disposable guest image**, preserving these paths and permissions:

- `/usr/share/xsessions/autos.desktop` (0644) — additional greeter entry.
- `/usr/bin/autos-session` (0755) — POSIX launcher. Explicitly set executable mode when importing from Windows.
- `/usr/lib/autos/linux-session/session.mjs`, `/usr/lib/autos/agentic-os/{package.json,server/,public/}`, `/usr/lib/autos/LICENSE` and `/usr/lib/autos/NOTICE` (0644 files, traversable directories). Use root-owned, non-user-writable package files. The builder copies only baseline application source and UI assets. No `node_modules`, models, sample data or personal state. Optional features such as PPTX export require their own target-compatible dependencies.

The guest must provide Xorg with working input/video, a display manager with Xsession support (e.g. LightDM plus greeter), a regular login account with writable persistent home, a session D-Bus, fonts including CJK, `/bin/sh`, `id`, `mkdir`, **util-linux `flock` with `-F`**, `node`, `openbox`, `chromium`, `wmctrl`, `xterm` and `xmessage` on the session PATH. Check actual package splits and binary names on the pinned Alpine release. Use a Chromium launcher that execs the browser in the foreground, with its sandbox enabled. A minimal console-only Alpine image needs those graphical packages and services before this overlay is usable. Do not run the session inside an existing desktop.

## Operation

- `Ctrl+Alt+T`: start native xterm in the workspace. `Alt+Tab` switches windows; `Ctrl+Alt+J` raises the first window reporting this session's Chromium PID through EWMH. Use `Alt+Tab` if a browser wrapper changes the PID.
- `Alt+F4`: close the focused window. The supervisor reopens a closed canvas; terminals are not respawned. `Ctrl+Alt+Delete`: native logout prompt, default **Cancel**. Save edits first. Confirming ends the supervised session so the display manager can show its greeter. No reboot or system-wide process termination.
- Configure absolute `AGENTICOS_WORKSPACE` (default `~/AutOS`) and `AGENTICOS_DATA` (default `${XDG_DATA_HOME:-$HOME/.local/share}/autos`) via the guest login environment. Use separate, private, non-nested directories; selecting a workspace authorizes indexing. The launcher takes a nonblocking directory lock on the data store. The browser profile and `cognitive.db` live there. Preserve both directories across image upgrades. Do not run a separate service against this database.
- `PORT` defaults to 7664 (1024–65535). Each simultaneous account needs a distinct free port. The launcher defaults to `--system`; set `AUTOS_SESSION_MODE=canvas` for the earlier Canvas-only interface. The server binds `127.0.0.1`; the supervisor requires its child's listening announcement and an HTTP 200 HTML response with the expected profile. Authentication stays enabled. Loopback cookies are **not** OS-user isolation: use a trusted single-user guest, never forward the port.
- Checks run roughly once per second. Thirty startup misses or three failed live probes recycle the service; a replacement service gets a fresh browser process. Five launches per role within a minute exhaust the restart budget; the next attempt ends the session. Persistent state returns, not unsaved DOM edits or terminal jobs. Check display-manager session logs for startup errors.
- Openbox uses private per-login configuration and a Unix socket under a mode-0700 temporary directory. The socket accepts only `terminal`, `focus`, `logout`, with no shell arguments or renderer HTTP bridge. This is not isolation from other same-UID or X11 clients. Shutdown signals only tracked direct children (TERM then KILL after three seconds); use normal guest login/session cleanup for detached descendants. No global autostart files or existing Openbox preferences are edited.

## Acceptance

The Node tests use an ephemeral loopback port and a real staged Node server, with simulated X programs. They check stage refusal, unhealthy responses, retry limits, authenticated canvas access, service/database reuse, browser restart, terminal working directory, focus selection and cancel/confirm shutdown. Temporary files are under `build/linux-session/`. Git Bash syntax and XML parsing are static checks only.

**Real VM coverage:** the [graphical guest suite](linux-graphics.md) exercises an unprivileged Openbox session in Xvfb, native xterm handoff, source inspection, service restart, logout and recovery across guest reboot. Its lightweight client talks to the same Canvas API. The chooser is a test program, not a production account login. Passing this test does not verify Chromium, physical display hardware, PAM, or switching between multiple installed desktops.
