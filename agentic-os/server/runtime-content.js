import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const args = fileURLToPath(new URL('../build/craft/java.args', import.meta.url));
const worker = new URL('../build/craft/ContentWorker.class', import.meta.url);

export class RuntimeContent {
  #child;
  #pending = [];
  #queued = 0;
  #closed = false;
  #retryAt = 0;
  #idle;

  get available() {
    return !this.#closed && Date.now()>=this.#retryAt && existsSync(args) && existsSync(worker);
  }

  async rank(query, docs) {
    if (typeof query !== 'string' || query.length > 1024 || !Array.isArray(docs) || docs.length > 4096)
      throw new Error('Invalid Java runtime ranking input');
    const ids = new Set();
    let size = 0;
    const input = docs.map(({id,text}) => {
      if (typeof id !== 'string' || typeof text !== 'string' || ids.has(id) ||
          (size += id.length + text.length) > 2_000_000) throw new Error('Invalid Java runtime document');
      ids.add(id);
      return {id,text};
    });
    return this.#request({query, docs:input});
  }

  async parse(name, bytes) {
    if (typeof name !== 'string' || /[\\/:\0]/.test(name) || !/^.+\.(pdf|docx|xlsx|txt|md|markdown)$/i.test(name))
      throw new Error('Unsupported document name or format');
    if (!Buffer.isBuffer(bytes) || bytes.length > 8 * 1024 * 1024)
      throw new Error('Expected a Buffer up to 8 MiB');
    return this.#request({extension:name.split('.').pop().toLowerCase(), bytes:bytes.toString('base64')});
  }

  #start() {
    // PDFBox 3.0.1 scans large system font collections on first use; Craft's 128 MiB is insufficient.
    const cache = fileURLToPath(new URL('.', worker));
    const child = spawn('java', ['@'+args, '-XX:ActiveProcessorCount=2', '-Xms16m', '-Xmx512m',
      '-XX:ErrorFile='+cache+'hs_err_pid%p.log', '-Dpdfbox.fontcache='+cache, 'ContentWorker'],
      {windowsHide:true, stdio:['pipe','pipe','ignore']});
    const fail = () => {
      if (this.#child === child) {
        this.#retryAt = Date.now()+30_000;
        this.#stop('Java runtime unavailable');
      }
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.once('close', fail);
    createInterface({input:child.stdout}).on('line', line => {
      if (this.#child !== child) return;
      const job = this.#pending[0];
      if (/^\[[0-9.]+s\]\[warning\]/.test(line)) return;
      if (!job) return fail();
      let result;
      try { result = JSON.parse(line); } catch { return fail(); }
      this.#pending.shift();
      this.#queued -= job.size;
      clearTimeout(job.timer);
      if (result === null) job.reject(new Error('Java runtime content processing failed'));
      else job.resolve(result);
      if (!this.#pending.length) this.#idle = setTimeout(() => this.#stop(), 30_000).unref();
    });
    return child;
  }

  #request(payload) {
    if (!this.available) throw new Error('Java runtime unavailable');
    const line = JSON.stringify(payload) + '\n';
    const size = Buffer.byteLength(line);
    if (this.#pending.length >= 32 || this.#queued + size > 24 * 1024 * 1024)
      throw new Error('Java runtime queue full');
    clearTimeout(this.#idle);
    this.#child ??= this.#start();
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => this.#stop('Java runtime timeout'), 20_000);
      this.#pending.push({resolve,reject,timer,size});
      this.#queued += size;
      this.#child.stdin.write(line);
    });
  }

  #stop(message) {
    clearTimeout(this.#idle);
    this.#child?.kill();
    this.#child = undefined;
    this.#queued = 0;
    for (const job of this.#pending.splice(0)) {
      clearTimeout(job.timer);
      job.reject(new Error(message));
    }
  }

  close() {
    this.#closed = true;
    this.#stop('Java runtime unavailable');
  }
}
