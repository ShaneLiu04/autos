import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { validateExternalUrl, isPrivateIp } from './security.js';

// Real OS adapter boundary. Disabled by default; never fabricates success.
// Arguments are passed directly to spawn (no shell), so URLs with & | etc. cannot inject commands.
const APP_WHITELIST = {
  计算器: process.platform === 'win32' ? 'calc.exe' : 'gnome-calculator',
  记事本: process.platform === 'win32' ? 'notepad.exe' : 'gedit',
  设置: process.platform === 'win32' ? 'ms-settings:' : 'gnome-control-center',
  浏览器: process.platform === 'win32' ? 'msedge.exe' : 'xdg-open',
  终端: process.platform === 'win32' ? 'wt.exe' : 'xterm',
  文件管理器: process.platform === 'win32' ? 'explorer.exe' : 'nautilus',
  邮件: process.platform === 'win32' ? 'msedge.exe' : 'thunderbird',
};

function spawnDetached(exe, args = []) {
  spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, shell: false }).unref();
}

export class OsAdapter {
  constructor(opts = {}) {
    this.launchEnabled = opts.launchEnabled ?? process.env.AGENTICOS_OS_ADAPTER === '1';
    this.openUrlEnabled = opts.openUrlEnabled ?? process.env.AGENTICOS_ALLOW_OPEN_URL === '1';
    this.httpAllowPrivate = opts.httpAllowPrivate ?? process.env.AGENTICOS_HTTP_ALLOW_PRIVATE === '1';
  }

  manifest() {
    return [
      {
        id: 'os.launch_app',
        description: '白名单打开本地应用',
        supported: this.launchEnabled,
        requiresConfirm: false,
        reason: this.launchEnabled ? null : 'OS adapter 未启用（设置 AGENTICOS_OS_ADAPTER=1 后按白名单启动）',
      },
      {
        id: 'os.open_url',
        description: '使用系统默认浏览器打开 URL',
        supported: this.openUrlEnabled,
        requiresConfirm: false,
        reason: this.openUrlEnabled ? null : '未启用（设置 AGENTICOS_ALLOW_OPEN_URL=1）',
      },
      { id: 'io.workspace_write', description: '工作区沙箱文件写入', supported: true, requiresConfirm: true },
      { id: 'http.fetch', description: '受控 HTTP(S) 抓取（SSRF 防护）', supported: true, requiresConfirm: false },
    ];
  }

  launchApp(appName) {
    const app = String(appName || '').trim();
    if (!this.launchEnabled) {
      return { supported: false, executed: false, app, reason: 'OS adapter disabled; no process was launched' };
    }
    const cmd = APP_WHITELIST[app];
    if (!cmd) return { supported: true, executed: false, app, reason: `app not in whitelist: ${app}` };
    try {
      const platform = os.platform();
      if (platform === 'win32') {
        if (cmd.endsWith(':')) spawnDetached('rundll32.exe', ['url.dll,FileProtocolHandler', cmd]);
        else spawnDetached(cmd, []);
      } else if (platform === 'darwin') {
        spawnDetached('open', ['-a', cmd]);
      } else {
        spawnDetached(cmd, []);
      }
      return { supported: true, executed: true, app, command: cmd };
    } catch (err) {
      return { supported: true, executed: false, app, reason: `spawn failed: ${err.message}` };
    }
  }

  openUrl(rawUrl) {
    if (!this.openUrlEnabled) return { supported: false, executed: false, reason: 'open-url adapter disabled' };
    const check = validateExternalUrl(rawUrl);
    if (!check.ok) return { supported: true, executed: false, reason: check.reason };
    try {
      const platform = os.platform();
      const href = check.url.href;
      if (platform === 'win32') spawnDetached('rundll32.exe', ['url.dll,FileProtocolHandler', href]);
      else spawnDetached(platform === 'darwin' ? 'open' : 'xdg-open', [href]);
      return { supported: true, executed: true, url: href };
    } catch (err) {
      return { supported: true, executed: false, reason: err.message };
    }
  }

  async httpFetch(rawUrl, { maxBytes = 20000, timeoutMs = 8000 } = {}) {
    const check = validateExternalUrl(rawUrl, { allowPrivate: this.httpAllowPrivate });
    if (!check.ok) {
      const e = new Error(`URL rejected: ${check.reason}`);
      e.code = 'EURL';
      throw e;
    }
    // DNS-aware SSRF guard with connection pinning (eliminates TOCTOU / DNS rebinding):
    // resolve all addresses, validate each, then connect to the validated IP via a pinned lookup.
    let pinnedIp = null;
    if (!this.httpAllowPrivate) {
      try {
        if (net.isIP(check.url.hostname.replace(/^\[|\]$/g, ''))) {
          const literal = check.url.hostname.replace(/^\[|\]$/g, '');
          if (isPrivateIp(literal)) {
            const e = new Error(`URL rejected: private-address (${literal})`);
            e.code = 'EURL';
            throw e;
          }
          pinnedIp = literal;
        } else {
          const resolved = await dns.lookup(check.url.hostname, { all: true, verbatim: true });
          if (!resolved.length) {
            const e = new Error('URL rejected: no-dns-records');
            e.code = 'EURL';
            throw e;
          }
          for (const rec of resolved) {
            if (isPrivateIp(rec.address)) {
              const e = new Error(`URL rejected: private-address-resolved (${rec.address})`);
              e.code = 'EURL';
              throw e;
            }
          }
          pinnedIp = resolved[0].address;
        }
      } catch (err) {
        if (err.code === 'EURL') throw err;
        const e = new Error(`URL rejected: dns-resolution-failed (${err.code || err.message})`);
        e.code = 'EURL';
        throw e;
      }
    }
    return await new Promise((resolve, reject) => {
      const mod = check.url.protocol === 'https:' ? https : http;
      const options = {
        hostname: check.url.hostname.replace(/^\[|\]$/g, ''),
        port: check.url.port || (check.url.protocol === 'https:' ? 443 : 80),
        path: `${check.url.pathname}${check.url.search}`,
        method: 'GET',
        headers: { host: check.url.host, 'user-agent': 'AgenticOS-http-fetch' },
        timeout: timeoutMs,
      };
      if (pinnedIp) {
        const family = net.isIP(pinnedIp) === 6 ? 6 : 4;
        options.lookup = (hostname, opts, cb) => cb(null, pinnedIp, family);
      }
      const req = mod.request(options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          resolve({ status: res.statusCode, url: check.url.href, text: '', note: 'redirect-not-followed' });
          return;
        }
        let total = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            chunks.push(chunk.subarray(0, Math.max(0, maxBytes - (total - chunk.length))));
            req.destroy();
            resolve({ status: res.statusCode, url: check.url.href, text: Buffer.concat(chunks).toString('utf8'), truncated: true });
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve({ status: res.statusCode, url: check.url.href, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('timeout', () => {
        req.destroy(new Error('timeout'));
      });
      req.on('error', (err) => reject(err));
      req.end();
    });
  }
}
