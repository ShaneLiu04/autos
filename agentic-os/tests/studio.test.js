import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Kernel} from '../server/kernel.js';
import {Canvas} from '../server/canvas.js';
import {Studio} from '../server/studio.js';

const original='# Crossing\r\n\r\n## Before\r\nKeep  this.\r\n\r\n## Now\r\nWe saw the harbor.\r\n\r\n[continue]\r\n\r\n## Later\r\nUnchanged!\r\n';
async function setup(t,generate=async()=> 'We stayed until the last boat left.') {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autos-studio-'));
  fs.mkdirSync(path.join(dir,'style','Travel'),{recursive:true});
  const file=path.join(dir,'field.md');
  fs.writeFileSync(file,original);
  fs.writeFileSync(path.join(dir,'style','Travel','log.md'),'I write short notes. I carry a map.');
  const kernel=new Kernel({workspaceDir:dir,dbPath:':memory:',llmOptions:{offline:true}});
  const canvas=new Canvas(kernel,{bridge:{available:false,close(){}}});
  await canvas.scan();
  const writer={name:'test',generate};
  const studio=new Studio(canvas,writer);
  t.after(()=>{studio.close();canvas.close();kernel.db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {styles,drafts}=studio.library();
  assert.equal(drafts.length,1);
  const doc=await studio.command({action:'open',id:drafts[0].id});
  const base={id:doc.id,version:1,section:doc.sections[1].id};
  const proposal={...base,action:'propose',start:0,end:doc.sections[1].text.length,
    style:styles[0].id,instruction:'Continue',mode:'continue',requestId:randomUUID()};
  return {canvas,studio,writer,file,doc,base,proposal};
}

test('proposal, discard, one approval, restart and undo keep the original and other sections byte-exact',async t=>{
  const {studio,canvas,writer,base,proposal,file}=await setup(t);
  const p=await studio.command(proposal);
  assert.equal(studio.library().current.version,1);
  await studio.command({action:'discard',token:p.token});
  await assert.rejects(studio.command({...base,action:'apply',token:p.token,text:p.after}));
  const next=await studio.command({...proposal,requestId:randomUUID()});
  const approve={...base,action:'apply',token:next.token,text:next.after};
  const done=await studio.command(approve);
  assert.equal(done.version,2);
  const expected=original.replace('[continue]','We stayed until the last boat left.');
  assert.equal((await studio.export({...base,version:2,format:'md'})).toString(),expected);
  await assert.rejects(studio.command(approve));
  const reopened=new Studio(canvas,writer);
  assert.equal(reopened.library().current.version,2);
  assert.equal(reopened.library().current.focus,base.section);
  assert.equal(reopened.library().current.style,proposal.style);
  const undone=await reopened.command({...base,version:2,action:'undo'});
  assert.equal(undone.version,3);
  assert.equal((await reopened.export({...base,version:3,format:'md'})).toString(),original);
  assert.equal(fs.readFileSync(file,'utf8'),original);
  reopened.close();
});

test('a stale tab cannot turn a replaced file into an accidental version-one edit',async t=>{
  const {studio,canvas,doc,base,file}=await setup(t);
  fs.writeFileSync(file,original.replace('harbor','lake'));
  await canvas.scan();
  await assert.rejects(studio.command({...base,hash:doc.hash,action:'edit',text:'discarded'}),/changed/);
});

test('editing a different file does not invalidate a reviewed proposal',async t=>{
  const {canvas,studio,base,proposal,file}=await setup(t);
  const csv=path.join(path.dirname(file),'other.csv');
  fs.writeFileSync(csv,'value\n1');
  await canvas.scan();
  const p=await studio.command(proposal);
  fs.writeFileSync(csv,'value\n2');
  await canvas.scan();
  const result=await studio.command({...base,action:'apply',token:p.token,text:p.after});
  assert.equal(result.version,2);
});

test('a replacement proposal supersedes the older approval for that exact section',async t=>{
  const {studio,base,proposal}=await setup(t);
  const old=await studio.command(proposal);
  const next=await studio.command({...proposal,requestId:randomUUID()});
  await assert.rejects(studio.command({...base,action:'apply',token:old.token,text:old.after}),/superseded/);
  assert.equal(studio.library().current.version,1);
  const accepted=await studio.command({...base,action:'apply',token:next.token,text:next.after});
  assert.equal(accepted.version,2);
});

test('writer echoes are stripped and a rewrite cannot duplicate neighboring prose',async t=>{
  const {studio,proposal}=await setup(t,async()=> 'We watched the harbor.');
  const p=await studio.command({...proposal,start:0,end:6,mode:'rewrite'});
  assert.equal(p.after,'We watched the harbor.\r\n\r\n[continue]');
});

test('reviewed patch cannot cross the selection or use stale evidence',async t=>{
  const {studio,base,proposal,file}=await setup(t,async()=> 'watched');
  const p=await studio.command({...proposal,start:3,end:6,mode:'rewrite'});
  assert.equal(p.after,p.before.replace('saw','watched'));
  const apply={...base,action:'apply',token:p.token};
  await assert.rejects(studio.command({...apply,text:'Replace everything'}),/selection/);
  fs.writeFileSync(file,'# Changed\nnew');
  await assert.rejects(studio.command({...apply,text:p.after}),/changed/);
  await assert.rejects(studio.export({...base,format:'md'}));
});

test('revoked sample prevents approval and revoked draft cannot be reopened',async t=>{
  const {studio,canvas,base,proposal}=await setup(t);
  const p=await studio.command(proposal);
  const sample=canvas.snapshot().sources.find(s=>s.name.startsWith('style/'));
  await canvas.command({action:'access',id:sample.id,allowed:false});
  await assert.rejects(studio.command({...base,action:'apply',token:p.token,text:p.after}));
  await canvas.command({action:'access',id:base.id,allowed:false});
  assert.equal(studio.library().current,null);
  await assert.rejects(studio.command({...base,action:'open'}));
});

test('cancellation interrupts a running generator without committing or creating a proposal',async t=>{
  const {studio,proposal}=await setup(t,(_,signal)=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(new Error('Stopped')),{once:true});
  }));
  const generation=studio.command(proposal);
  await studio.command({action:'cancel',requestId:proposal.requestId});
  await assert.rejects(generation,/Stopped/);
  assert.equal(studio.library().current.version,1);
});

test('cited video remains bound to the authorized timestamp, not an arbitrary file or client caption',async t=>{
  let prompt;
  const {canvas,studio,base,proposal}=await setup(t,async input=>{prompt=input;return 'The bell rang.';});
  const dir=canvas.content.workspaceDir;
  fs.writeFileSync(path.join(dir,'a.mp4'),'fixture');
  canvas.media={version:'stub',close(){},async index(){return {kind:'video',duration:10,speech:[
    {start:5,end:6,text:'A bell by the pier',origin:'speech'},
    {start:8,end:9,text:'Other conversation',origin:'speech'}],
    scenes:[{start:4,end:7,label:'Pier',vector:[1]}]};},async encode(){return [1];}};
  await canvas.scan();
  const item=(await canvas.command({action:'ask',intent:'视频：海边'})).surface.sections[0].items[0];
  await canvas.command({action:'cite',...item});
  const [asset]=studio.library().assets;
  assert.equal(asset.start,4);
  const done=await studio.command({...base,action:'attach',key:asset.key,label:'fake'});
  assert.equal(done.sections[1].assets[0].label,'Pier');
  const p=await studio.command({...proposal,version:2});
  assert.match(prompt.user,/A bell by the pier/);
  assert.doesNotMatch(prompt.user,/Other conversation/);
  await canvas.command({action:'access',id:item.id,allowed:false});
  assert.equal(studio.pending.size,0,'revoking the source immediately retires the proposal');
  await assert.rejects(studio.command({...base,version:2,action:'apply',token:p.token,text:p.after}),/superseded/);
  await assert.rejects(studio.export({...base,version:2,format:'md'}),/stale/);
  const removed=await studio.command({...base,action:'detach',version:2,key:asset.key});
  assert.equal(removed.sections[1].assets.length,0);
});
