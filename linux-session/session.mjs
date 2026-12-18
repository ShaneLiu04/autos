import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const entry = fileURLToPath(import.meta.url);
const commands = ['terminal', 'focus', 'logout'];

export function settings(env) {
  const data = env.AGENTICOS_DATA;
  const workspace = env.AGENTICOS_WORKSPACE || path.join(env.HOME, 'AutOS');
  const port = Number(env.PORT || 7664);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid PORT');
  for (const dir of [data, workspace]) {
    if (!dir || !path.isAbsolute(dir)) throw Error('Absolute directories required');
    fs.mkdirSync(dir, {recursive:true, mode:0o700});
  }
  const [a,b] = [data,workspace].map(dir => fs.realpathSync(dir) + path.sep);
  if (a.startsWith(b) || b.startsWith(a)) throw Error('Keep data and workspace separate');
  return {
    data, workspace, url:`http://127.0.0.1:${port}/`,
    env:{...env, PORT:String(port), AGENTICOS_WORKSPACE:workspace, AGENTICOS_DATA:data,
      AGENTICOS_DB:'', AGENTICOS_AUTH:'1', AGENTICOS_SEED_DEMO:'0'}
  };
}

export function healthy(url, timeout = 1500, profile='autos_canvas') {
  return new Promise(resolve => {
    const req = http.get(url, {method:'HEAD', signal:AbortSignal.timeout(timeout)}, res => {
      res.resume();
      resolve(res.statusCode === 200 && res.headers['x-autos-profile'] === profile
        && /^text\/html\b/i.test(res.headers['content-type'] || ''));
    });
    req.on('error', () => resolve(false));
  });
}

export function openboxConfig() {
  const keys = {'C-A-t':'terminal', 'C-A-j':'focus', 'C-A-Delete':'logout'};
  const bindings = Object.entries(keys).map(([key, action]) =>
    `<keybind key="${key}"><action name="Execute"><command>node ${entry} ${action}</command></action></keybind>`);
  return `<?xml version="1.0"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <focus><focusNew>yes</focusNew></focus>
  <keyboard>
    ${bindings.join('\n    ')}
    <keybind key="A-Tab"><action name="NextWindow"/></keybind>
    <keybind key="A-F4"><action name="Close"/></keybind>
  </keyboard>
  <mouse><context name="Client">
    <mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind>
  </context><context name="Titlebar">
    <mousebind button="Left" action="Drag"><action name="Move"/></mousebind>
    <mousebind button="Left" action="DoubleClick"><action name="ToggleMaximize"/></mousebind>
  </context></mouse>
</openbox_config>`;
}

export class Session {
  children = new Set();
  failures = new Map();
  misses = 0;
  stopping = false;
  constructor(config, launch = spawn) {
    this.config = config;
    this.launch = launch;
  }

  child(cmd, args, options = {}) {
    if (this.stopping) throw Error('Session closing');
    const proc = this.launch(cmd, args, {env:this.config.env, stdio:'inherit', ...options});
    this.children.add(proc);
    proc.once('error', err => console.error(`${cmd}: ${err.message}`));
    proc.done = new Promise(resolve => proc.once('close', code => {
      this.children.delete(proc);
      resolve(code);
    }));
    return proc;
  }

  start(role, ...args) {
    const recent = (this.failures.get(role) || []).filter(t => Date.now()-t < 60000);
    if (recent.length >= 5) throw Error(`${role} repeatedly exited`);
    this.failures.set(role, [...recent, Date.now()]);
    const proc = this[role] = this.child(...args);
    proc.done.then(() => { if (this[role] === proc) this[role] = null; });
    return proc;
  }

  async terminate(proc) {
    if (!this.children.has(proc)) return;
    proc.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (this.children.has(proc)) proc.kill('SIGKILL');
    }, 3000);
    await proc.done;
    clearTimeout(timer);
  }

  async shutdown() {
    this.stopping = true;
    await Promise.all([...this.children].map(p => this.terminate(p)));
  }

  async tick(rc) {
    if (this.stopping) return;
    const {url, data} = this.config;
    const system=this.config.env.AUTOS_SESSION_MODE==='system';
    if (!this.wm) this.start('wm', 'openbox', ['--config-file', rc]);
    if (!this.service) {
      if (this.browser) await this.terminate(this.browser);
      if (this.stopping) return;
      // Never adopt another listener on this port, even another canvas.
      const service = this.start('service', process.execPath,
        [path.join(path.dirname(entry),'../agentic-os/server/index.js'), system?'--system':'--canvas'],
        {stdio:['ignore','pipe','inherit']});
      this.misses = 0;
      let output = '';
      service.stdout.setEncoding('utf8').on('data', chunk => {
        output = (output + chunk).slice(-4096);
        if (!service.listening && output.includes(url.slice(0,-1))) {
          service.listening = true;
          if (this.service === service) this.misses = 0;
        }
      });
    }
    const service = this.service;
    // TCG can stall a probe for several seconds while translating a new process.
    const ready = service.listening && await healthy(url,
      this.config.env.AUTOS_TCG === '1' ? 30000 : 1500,system?'autos_system':'autos_canvas');
    if (this.stopping || service !== this.service) return;
    if (!ready) {
      if (++this.misses >= (service.listening ? 3 : this.config.env.AUTOS_TCG==='1'?120:30)) await this.terminate(service);
      return;
    }
    this.misses = 0;
    if (this.config.env.AUTOS_XTERM_CANVAS === '1') {
      if (!this.browser) this.start('browser', 'xterm', [
        '-T','AutOS Canvas - terminal client','-geometry','80x23+24+24',
        '-bg','#102338','-fg','#e2f4ff','-e','node','/usr/lib/autos/terminal.mjs',url
      ]);
      return;
    }
    if (!this.browser) this.start('browser', 'chromium', [
      `--user-data-dir=${path.join(data,'browser')}`, '--no-first-run',
      '--disable-background-mode', '--ozone-platform=x11', '--start-maximized', `--app=${url}`
    ]);
  }

  async control(command) {
    if (this.stopping) return;
    if (command === 'terminal') {
      this.child('xterm', [], {cwd:this.config.workspace});
    } else if (command === 'logout' && !this.dialog) {
      this.dialog = this.child('xmessage', ['-center','-buttons','Cancel:1,Log out:0',
        '-default','Cancel','Log out of AutOS? Unsaved terminal work will be lost.']);
      const code = await this.dialog.done;
      this.dialog = null;
      if (code === 0) this.stopping = true;
    } else if (command === 'focus' && this.browser) {
      const browser = this.browser;
      if (this.config.env.AUTOS_XTERM_CANVAS === '1') {
        this.child('xdotool', ['search','--onlyvisible','--all','--pid',String(browser.pid),
          '--name','^AutOS Canvas','windowactivate']);
        return;
      }
      const list = this.child('wmctrl', ['-lp'], {stdio:['ignore','pipe','inherit']});
      let windows = '';
      list.stdout.setEncoding('utf8').on('data', text => { windows += text; });
      await list.done;
      if (this.stopping || this.browser !== browser) return;
      for (const line of windows.split('\n')) {
        const [id,,pid] = line.trim().split(/\s+/);
        if (/^0x[\da-f]+$/i.test(id) && Number(pid) === browser.pid) {
          this.child('wmctrl', ['-ia', id]);
          break;
        }
      }
    }
  }
}

async function main() {
  if (process.platform !== 'linux' || process.getuid() === 0 || !process.env.DISPLAY) {
    throw Error('Requires an unprivileged Linux X11 session');
  }
  if (process.argv.length > 2) {
    const command = process.argv[2];
    if (!commands.includes(command)) throw Error('Unknown session action');
    net.connect(process.env.AUTOS_SOCKET).end(command);
    return;
  }
  process.umask(0o077);
  const config = settings(process.env);
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'autos-'));
  const rc = path.join(dir, 'rc.xml');
  const socket = config.env.AUTOS_SOCKET = path.join(dir, 'control');
  const session = new Session(config);
  const server = net.createServer(client => {
    let action = '';
    client.setTimeout(2000, () => client.destroy());
    client.on('error', () => client.destroy());
    client.on('data', chunk => { action += chunk; if (action.length > 16) client.destroy(); });
    client.on('end', () => {
      if (commands.includes(action)) session.control(action).catch(console.error);
    });
  });
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) {
    process.on(signal, () => { session.stopping = true; });
  }
  try {
    fs.writeFileSync(rc, openboxConfig());
    await new Promise((resolve,reject) => server.once('error',reject).listen(socket,resolve));
    while (!session.stopping) {
      await session.tick(rc);
      await delay(1000);
    }
  } finally {
    server.close();
    await session.shutdown();
    fs.rmSync(dir, {recursive:true, force:true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === entry) await main();
