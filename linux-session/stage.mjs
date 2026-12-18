import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Build an overlay only. Never merge into an existing root, even with --prefix.
export function stage(target, prefix = '/usr') {
  if (!target || !path.isAbsolute(target) || target !== path.resolve(target) ||
      !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(prefix)) {
    throw Error('Expected a new absolute stage directory and a plain Linux prefix');
  }
  const parent = path.dirname(target);
  if (target === parent || path.relative(parent, fs.realpathSync(parent))) {
    throw Error('Refusing root or redirected staging parent');
  }
  fs.mkdirSync(target, {mode: 0o755});
  function put(name, content, mode = 0o644) {
    const dest = path.join(target, prefix, name);
    fs.mkdirSync(path.dirname(dest), {recursive:true});
    fs.writeFileSync(dest, content.replace(/\r\n/g, '\n'), {flag:'wx', mode});
  }
  const launcher = `${prefix}/bin/autos-session`;
  const entry = `${prefix}/lib/autos/linux-session/session.mjs`;
  put('share/xsessions/autos.desktop', `[Desktop Entry]
Name=AutOS
Comment=AutOS workspace, capability center and native X11 applications
Type=Application
TryExec=${launcher}
Exec=${launcher}
DesktopNames=AutOS;
`);
  put('bin/autos-session', `#!/bin/sh
set -eu
umask 077
[ "$(id -u)" != 0 ] && [ -n "\${DISPLAY:-}" ] || exit 1
: "\${HOME:?}"
export XDG_CURRENT_DESKTOP=AutOS
export AUTOS_SESSION_MODE="\${AUTOS_SESSION_MODE:-system}"
export AGENTICOS_DATA="\${AGENTICOS_DATA:-\${XDG_DATA_HOME:-$HOME/.local/share}/autos}"
case "$AGENTICOS_DATA" in /*) ;; *) exit 1 ;; esac
mkdir -p "$AGENTICOS_DATA"
exec flock -n -F "$AGENTICOS_DATA" node ${entry}
`, 0o755);
  put('lib/autos/linux-session/session.mjs', fs.readFileSync(new URL('./session.mjs', import.meta.url), 'utf8'));
  // Ship the baseline canvas, never the checkout's data, dependencies or models.
  const app = new URL('../agentic-os/', import.meta.url);
  const copy = name => put(`lib/autos/agentic-os/${name}`, fs.readFileSync(new URL(name, app),'utf8'));
  copy('package.json');
  copy('public/quality.autos.json');
  for (const dir of ['server','public']) {
    for (const item of fs.readdirSync(new URL(`${dir}/`,app), {withFileTypes:true})) {
      if (item.isFile() && /^[\w-]+\.(js|html|css)$/.test(item.name)) copy(`${dir}/${item.name}`);
    }
  }
  put('lib/autos/LICENSE', fs.readFileSync(new URL('../LICENSE',import.meta.url),'utf8'));
  put('lib/autos/NOTICE', fs.readFileSync(new URL('../NOTICE',import.meta.url),'utf8'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, target, option, prefix, ...extra] = process.argv.slice(2);
  if (flag !== '--stage' || (option !== undefined && (option !== '--prefix' || !prefix)) || extra.length) {
    throw Error('Usage: node stage.mjs --stage NEW_ABSOLUTE_DIR [--prefix /usr]');
  }
  stage(target, prefix);
}
