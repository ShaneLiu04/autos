import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {EventEmitter, once} from 'node:events';
import {PassThrough} from 'node:stream';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Session, settings, healthy, openboxConfig} from './session.mjs';
import {stage} from './stage.mjs';

const build = fileURLToPath(new URL('../build/linux-session/', import.meta.url));
fs.mkdirSync(build,{recursive:true});
function temp(t) {
  const dir = fs.mkdtempSync(path.join(build,'test-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
}

test('stage only a fresh root, never overwrite a session', t => {
  const root = temp(t);
  const fresh = path.join(root,'overlay');
  for (const dir of [undefined,'.',root,path.parse(root).root]) assert.throws(() => stage(dir));
  for (const prefix of ['/usr/../etc','/usr;true','C:\\','/','/opt/a b']) {
    assert.throws(() => stage(fresh,prefix));
  }
  stage(fresh,'/opt/autos');
  assert.throws(() => stage(fresh));
  const read = name => fs.readFileSync(path.join(fresh,'opt/autos',name),'utf8');
  assert.match(read('share/xsessions/autos.desktop'), /^Exec=\/opt\/autos\/bin\/autos-session$/m);
  assert.match(read('bin/autos-session'), /flock -n -F .* node \/opt\/autos\/lib\/autos\/linux-session\/session.mjs/);
  assert.match(openboxConfig(), /C-A-Delete/);
});

let pid = 100;
function fake(cmd,args,opts) {
  const p = Object.assign(new EventEmitter(),{cmd,args,opts,pid:++pid,stdout:new PassThrough()});
  p.kill = () => p.emit('close',null);
  return p;
}
function config(root,port) {
  return settings({HOME:root,USERPROFILE:root,TMP:root,TEMP:root,TMPDIR:root,
    SystemRoot:process.env.SystemRoot, PATH:process.env.PATH, AGENTICOS_DATA:path.join(root,'data'), PORT:port});
}
async function listen(t) {
  const srv = http.createServer((req,res) => res.end('wrong service'));
  srv.listen(0,'127.0.0.1');
  await once(srv,'listening');
  t.after(() => srv.close());
  return srv;
}

test('reject unhealthy profiles, unsafe settings and repeated startup failures', async t => {
  const srv = await listen(t);
  const root = temp(t);
  const c = config(root,srv.address().port);
  assert.throws(() => config(root,80));
  assert.throws(() => settings({...c.env,AGENTICOS_WORKSPACE:root}));
  assert.equal(await healthy(c.url),false);
  const s = new Session(c,fake);
  await s.tick();
  s.service.stdout.write(c.url);
  for(let i=0;i<3;i++) await s.tick();
  assert.equal(s.service,null);
  assert.ok(!s.browser);
  for(let i=0;i<4;i++) {
    await s.tick();
    await s.terminate(s.service);
  }
  await assert.rejects(s.tick(),/repeatedly/);
  await s.shutdown();
});

test('system session stages capability examples and uses a separate home for each account',async t=>{
  const root=temp(t);
  const overlay=path.join(root,'staged');
  stage(overlay);
  assert.ok(fs.existsSync(path.join(overlay,'usr/lib/autos/agentic-os/public/quality.autos.json')));
  const srv=await listen(t);
  const port=srv.address().port;
  await new Promise(resolve=>srv.close(resolve));
  const profiles=['one','two'].map(name=>settings({HOME:path.join(root,name),PORT:port,
    AGENTICOS_DATA:path.join(root,name,'state'),AUTOS_SESSION_MODE:'system',SystemRoot:process.env.SystemRoot,
    PATH:process.env.PATH,TMP:root,TEMP:root}));
  for (const c of profiles) {
    const s=new Session(c,(cmd,...args)=>cmd===process.execPath?spawn(cmd,...args):fake(cmd,...args));
    try {
      await s.tick();
      for(let i=0;i<200&&!s.service.listening;i++) await delay(50);
      await s.tick();
      assert.ok(s.browser);
      const response=await fetch(c.url);
      assert.equal(response.headers.get('x-autos-profile'),'autos_system');
      const jar=response.headers.getSetCookie().map(s=>s.split(';')[0]);
      const headers={cookie:jar.join('; '),'x-matrix-csrf':jar.find(v=>v.startsWith('autos_system_csrf=')).split('=')[1],
        'content-type':'application/json'};
      const api=async body=>(await fetch(c.url+'api/extensions',{method:body?'POST':'GET',headers,body:JSON.stringify(body)})).json();
      assert.equal((await api()).extensions.length,0);
      const manifest=await (await fetch(c.url+'quality.autos.json')).json();
      assert.equal((await api({action:'install',manifest,confirm:true})).extensions[0].status,'disabled');
    } finally {await s.shutdown();}
  }
});

test('real --canvas restarts, native handoff, browser restore and confirmed logout', async t => {
  const root = temp(t);
  const srv = await listen(t);
  const c = config(root,srv.address().port);
  await new Promise(resolve => srv.close(resolve));
  const source = path.join(c.workspace,'note.txt');
  fs.writeFileSync(source,'local note');
  const overlay = path.join(root,'image');
  stage(overlay);
  const staged = await import(pathToFileURL(path.join(overlay,'usr/lib/autos/linux-session/session.mjs')));
  const s = new staged.Session(c,(cmd,...rest) => cmd === process.execPath ? spawn(cmd,...rest) : fake(cmd,...rest));
  t.after(() => s.shutdown());
  async function ready() {
    await s.tick();
    const proc = s.service;
    for(let i=0;i<200 && !proc.listening;i++) {
      assert.equal(proc.exitCode,null);
      await delay(50);
    }
    assert.ok(proc.listening);
    assert.ok(await healthy(c.url));
    await s.tick();
    assert.ok(s.browser.args.includes(`--app=${c.url}`));
    assert.equal((await fetch(`${c.url}api/canvas`)).status,401);
    const page = await fetch(c.url);
    const cookie = page.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
    assert.match(await page.text(), /canvas\.js/);
    const state = await fetch(`${c.url}api/canvas`,{headers:{cookie}});
    assert.equal(state.status,200);
    assert.ok(await state.json());
  }
  try {
    await ready();
    const db = path.join(c.data,'cognitive.db');
    const identity = fs.statSync(db).ino;
    const original = s.browser;
    await s.terminate(s.service);
    await ready();
    assert.equal(fs.statSync(db).ino,identity);
    assert.equal(fs.readFileSync(source,'utf8'),'local note');
    const browser = s.browser;
    assert.notEqual(browser,original);
    await s.terminate(browser);
    await s.tick();
    assert.notEqual(s.browser,browser);
    const count = s.children.size;
    await s.control('terminal;whoami');
    assert.equal(s.children.size,count);
    await s.control('terminal');
    assert.equal([...s.children].at(-1).opts.cwd,c.workspace);
    const focus = s.control('focus');
    const list = [...s.children].at(-1);
    list.stdout.write(`0x11 0 42 other\n0x22 0 ${s.browser.pid} ours\n`);
    list.emit('close',0);
    await focus;
    assert.deepEqual([...s.children].at(-1).args,['-ia','0x22']);
    for(const code of [1,0]) {
      const logout = s.control('logout');
      s.dialog.emit('close',code);
      await logout;
      assert.equal(s.stopping,code === 0);
    }
  } finally {
    await s.shutdown();
  }
  await s.tick();
  assert.equal(s.children.size,0);
  assert.equal(await healthy(c.url),false);
});
