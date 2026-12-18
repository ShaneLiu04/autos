// Explicitly a terminal client of Canvas, not a substitute browser binary.
import http from 'node:http';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2];
if (base !== 'http://127.0.0.1:7664/') throw Error('Unexpected guest URL');
function request(path, headers = {}, data) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + path, {headers, agent:false, method:data?'POST':'GET'}, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', part => {text += part;});
      res.on('error', reject);
      res.on('end', () => res.statusCode === 200 ? resolve({text,headers:res.headers}) :
        reject(Error(`${path}: HTTP ${res.statusCode}`)));
    });
    req.on('error', reject);
    req.end(JSON.stringify(data));
  });
}
const home = await request('');
const profile=home.headers['x-autos-profile'];
if (!['autos_canvas','autos_system'].includes(profile)) throw Error('AutOS profile required');
const cookies = home.headers['set-cookie'].map(line => line.split(';')[0]);
const headers = {
  cookie:cookies.join('; '), 'content-type':'application/json',
  'x-matrix-csrf':cookies.find(c => c.startsWith(profile+'_csrf=')).split('=')[1]
};
const api = async body => JSON.parse((await request('api/canvas', headers, body)).text);
// Keep terminal control sequences out of workspace-derived strings.
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const marker = path.join(process.env.AGENTICOS_DATA, 'terminal-folder');
const rl = readline.createInterface({input:process.stdin,output:process.stdout,prompt:'  > '});
let state = await api();
let selected, evidence = '', message = '', list = false;
const results = () => state.surface?.sections.flatMap(s => s.items).filter(i => i.line && i.hash) ?? [];

async function recall(folder) {
  if (!folder) throw Error('Use :list to select a saved search.');
  state = await api({action:'recall',id:folder.id});
  selected = folder.id;
  fs.writeFileSync(marker,selected,{mode:0o600});
}

function draw() {
  const rows = results();
  const title = evidence ? 'Evidence' : selected ? `Saved ${selected}` :
    rows.length ? 'Results' : state.stats.indexed ? 'Indexed' : 'Ready';
  process.stdout.write(`\x1b]0;AutOS Canvas - ${title}\x07\x1b[2J\x1b[H`);
  console.log('\x1b[1;36m  AutOS / Canvas\x1b[0m   X11 terminal client   |   local HTTP 200');
  console.log(`  ${state.stats.indexed} indexed   ${state.folders.length} pinned   ${selected?'Recalled':'Search'}: ${clean(state.surface?.intent).slice(0,42)}\n`);
  if (list) {
    state.folders.forEach((f,i) => console.log(`  ${i+1}. ${clean(f.name).slice(0,65)}`));
  } else if (state.surface) {
    for (const [i,row] of rows.slice(0,8).entries()) {
      console.log(`  ${i+1}. ${clean(row.source).slice(0,23)}:${row.line}   ${clean(row.label).slice(0,38)}`);
    }
    if (!rows.length) console.log('  No matching lines.');
  } else {
    console.log('  Type a query to search your authorized workspace.');
    for (const src of state.sources.filter(s => s.allowed).slice(0,6)) console.log('  + '+clean(src.name).slice(0,68));
  }
  if (evidence) console.log('\n  Source: '+clean(evidence).slice(0,205));
  if (message) console.log('\n  '+clean(message).slice(0,74));
  console.log('\n  Type to search  |  :pin  :list  :open N  :show N  :reset');
  console.log('  Ctrl+Alt+T Terminal   Ctrl+Alt+J Canvas\n');
  rl.prompt(true);
}

async function command(line) {
  evidence = message = '';
  list = line === ':list';
  if (line === ':pin') {
    if (!state.surface) throw Error('Search before pinning.');
    const previous = new Set(state.folders.map(f => f.id));
    state = await api({action:'pin'});
    await recall(state.folders.find(f => !previous.has(f.id)) ??
      state.folders.find(f => f.name === state.surface.intent));
  } else if (/^:open \d+$/.test(line)) {
    await recall(state.folders[Number(line.slice(6))-1]);
  } else if (/^:show \d+$/.test(line)) {
    const row = results()[Number(line.slice(6))-1];
    if (!row) throw Error('Choose a numbered result.');
    const params = new URLSearchParams({id:row.id,hash:row.hash,line:row.line});
    const item = JSON.parse((await request('api/canvas/evidence?'+params,headers)).text);
    evidence = `${item.name}:${item.line}  ${item.text.split(/\r?\n/)[item.line-1]}`;
  } else if (line && !list) {
    if (line.startsWith(':') && line !== ':reset') throw Error('Unknown command.');
    state = await api(line === ':reset' ? {action:'reset'} : {action:'ask',intent:line});
    selected = undefined;
    fs.rmSync(marker,{force:true});
  }
}
const saved = fs.existsSync(marker) && fs.readFileSync(marker,'utf8');
if (saved && state.folders.some(f => f.id === saved)) await recall({id:saved});
draw();
let queue = Promise.resolve();
rl.on('line', line => {
  queue = queue.then(() => command(line.trim())).catch(err => {message = err.message;}).then(draw);
});
setInterval(() => {
  queue = queue.then(async () => {
    const next = await api();
    if (next.version !== state.version || next.stats.indexed !== state.stats.indexed) {
      state = next;
      evidence = '';
      draw();
    }
  }).catch(err => {message = err.message; draw();});
}, 1500);
