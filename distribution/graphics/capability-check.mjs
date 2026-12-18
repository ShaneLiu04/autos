// Runs inside the disposable non-root X11 guest. Only the generated Orchid file is used.
import assert from 'node:assert/strict';
const base='http://127.0.0.1:7664/';
const home=await fetch(base);
assert.equal(home.headers.get('x-autos-profile'),'autos_system');
const jar=home.headers.getSetCookie().map(entry=>entry.split(';')[0]);
const headers={cookie:jar.join('; '),'content-type':'application/json',
  'x-matrix-csrf':jar.find(s=>s.startsWith('autos_system_csrf=')).split('=')[1]};
async function call(body) {
  const res=await fetch(base+'api/extensions',{headers,method:body?'POST':'GET',body:JSON.stringify(body)});
  assert.equal(res.status,200);
  return res.json();
}
const manifest={api:1,id:'guest.orchid',title:'Orchid notes',version:'1.0.0',command:'show orchid',
  permission:'snapshot.read',input:'lines',labels:[],filter:{contains:'Orchid'},unit:'',view:'list',trigger:'manual'};
const first=process.argv[2]==='first';
const state=await call(first?{action:'install',manifest,confirm:true}:undefined);
const [{id,revision,status}]=state.extensions;
const doc=state.sources.find(s=>s.name==='Orchid.md');
assert.equal(status,first?'disabled':'ready');
if(first) await call({action:'grant',id,revision,source:doc.id,hash:doc.hash,confirm:true});
const {preview}=await call({action:'run',id,revision});
assert.equal(preview.rows[0].label,'Orchid');
if(first) await call({action:'pin',id,revision,token:preview.token,confirm:true});
const board=await (await fetch(base+'api/board',{headers})).json();
assert.equal(board.cards[0].rows[0].label,'Orchid');
console.log('A21 SYSTEM PASS',process.argv[2],revision);
