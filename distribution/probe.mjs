import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';

const mode = process.argv[2];
const base = 'http://127.0.0.1:7664';
// TCG can spend more than a keep-alive window compiling a single operation.
function request(path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + path, {agent:false, headers, method:body ? 'POST' : 'GET'}, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', part => { text += part; });
      res.on('error', reject);
      res.on('end', () => resolve({status:res.statusCode, headers:res.headers, text}));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
const db = new DatabaseSync(':memory:');
console.log(`AUTOS runtime=${process.version} uid=${process.getuid()} sqlite=${db.prepare('select sqlite_version() v').get().v}`);
db.close();
assert.notEqual(process.getuid(), 0);
let page;
for (let n = 0; n < 60; n++) {
  try {
    page = await request('/');
    break;
  } catch (err) {
    if (n === 59) throw err;
    await delay(250);
  }
}
assert.equal(page.status, 200);
assert.equal(page.headers['x-autos-profile'], 'autos_canvas');
assert.match(page.text, /canvas\.js/);
console.log('AUTOS GET / 200 autos_canvas');
const cookies = page.headers['set-cookie'].map(c => c.split(';')[0]);
const headers = {
  cookie: cookies.join('; '),
  'x-matrix-csrf': cookies.find(c => c.startsWith('autos_canvas_csrf=')).split('=')[1],
  'content-type': 'application/json'
};
async function canvas(body) {
  const method = body ? 'POST' : 'GET';
  const r = await request('/api/canvas', headers, body);
  const result = JSON.parse(r.text);
  assert.equal(r.status, 200, JSON.stringify(result.error));
  console.log(`AUTOS ${method} /api/canvas ${r.status} ${body?.action ?? 'state'} indexed=${result.stats.indexed} folders=${result.folders.length}`);
  return result;
}
const intent = 'Orchid';
if (mode === 'autos-seed') {
  fs.writeFileSync(`${process.env.AGENTICOS_WORKSPACE}/Orchid.md`, '# Orchid\nOrchid launch checklist\n', {flag:'wx'});
}
let state = await canvas();
if (mode === 'ask') {
  const result = await canvas({action: 'ask', intent: process.argv.slice(3).join(' ')});
  console.log(JSON.stringify(result.surface.sections, null, 2));
}
if (mode === 'autos-seed' || mode === 'autos-recall') {
  for (let n = 0; !state.stats.indexed && n < 30; n++) {
    await delay(500);
    state = await canvas();
  }
  assert.ok(state.sources.some(s => s.name === 'Orchid.md' && s.allowed));
  const saved = state.folders.find(f => f.name === intent);
  if (mode === 'autos-seed') assert.equal(saved, undefined);
  else assert.ok(saved);
  const result = await canvas(saved ? {action:'recall', id:saved.id} : {action:'ask', intent});
  assert.match(JSON.stringify(result.surface.sections), /Orchid/);
  const folder = saved ?? (await canvas({action:'pin'})).folders.find(f => f.name === intent);
  console.log(`AUTOS ${saved ? 'RESTORED' : 'PINNED'} ${folder.id}`);
}
