import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Canvas} from '../server/canvas.js';
import {Kernel} from '../server/kernel.js';
import {WorkBoard} from '../server/board.js';
import {Extensions} from '../server/extensions.js';
import {matchMedia,byteRange} from '../server/media.js';

const clip = {id:'id',hash:'digest',name:'x.mp4',media:{kind:'video',duration:9,
  scenes:[{start:0,end:4,vector:[0,1],label:'海边'},{start:4,end:9,vector:[1,0],label:'林间'}],
  speech:[{start:1,end:4,text:'第一段',origin:'speech'},{start:5,end:6,text:'图书馆',origin:'speech'}]}};
const picture = {id:'p',hash:'digest2',name:'树林.jpg',media:{kind:'image',duration:0,
  scenes:[{start:0,end:0,vector:[0,1],label:'雪山'}],speech:[]}};
const bridge={encode:async()=>[1,0]};

test('scene match never uses name and only returns overlapping spoken cues',async()=>{
  const items=await matchMedia('树林里的小路说了什么',[picture,clip],bridge);
  assert.equal(items.length,1);
  assert.equal(items[0].basis,'vision');
  assert.equal(items[0].start,4);
  assert.deepEqual(items[0].speech.map(c=>c.text),['图书馆']);
  assert.equal(items[0].vector,undefined);
  assert.deepEqual(await matchMedia('查找树林照片',[picture,clip],bridge),[]);
});

test('speech, subtitles and explicit file name lookups preserve independent provenance',async()=>{
  const sub={id:'s',name:'x.vtt',hash:'sub123',subtitles:[{start:4,end:6,text:'树下',origin:'subtitle'}]};
  const result=await matchMedia('语音：图书馆',[clip],bridge);
  assert.equal(result[0].basis,'speech');
  assert.equal(result[0].start,5);
  assert.deepEqual(await matchMedia('语音：树下',[clip,sub],bridge),[]);
  assert.equal((await matchMedia('字幕：树下',[clip,sub],bridge))[0].basis,'subtitle');
  assert.equal((await matchMedia('文件名：树林',[picture],bridge))[0].basis,'filename');
  assert.deepEqual(await matchMedia('字幕：树下',[clip],bridge),[]);
});

test('byte range supports open ended, suffix, capped end, rejects bad ranges',()=>{
  assert.deepEqual(byteRange('bytes=3-',10),[3,9]);
  assert.deepEqual(byteRange('bytes=-4',10),[6,9]);
  assert.deepEqual(byteRange('bytes=0-88',10),[0,9]);
  for(const value of ['bytes=10-','bytes=1-0','bytes=-0','bytes=2-4,8-9','bytes=-'])
    assert.equal(byteRange(value,10),null);
});

test('unavailable decoder retains explicit filename lookup only, not fake semantic matches',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'autos-missing-'));
  fs.writeFileSync(path.join(root,'灯塔.jpg'),'not an image');
  const kernel=new Kernel({workspaceDir:root,dbPath:':memory:',llmOptions:{offline:true}});
  const c=new Canvas(kernel,{bridge:{available:false,close(){}},
    media:{version:'offline',index:async()=>{throw new Error('offline');},close(){}}});
  t.after(()=>{c.close();kernel.db.close();fs.rmSync(root,{recursive:true,force:true});});
  await c.scan();
  const ask=intent=>c.command({action:'ask',intent});
  const state=await ask('灯塔照片');
  assert.equal(state.surface.sections.length,0);
  assert.equal(state.media.degraded,1);
  assert.equal((await ask('文件名：灯塔')).surface.sections[0].items[0].basis,'filename');
});

test('media grants, model versions, picked citations and stale streams follow the same canvas',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'a05-'));
  const file=path.join(root,'a.mp4');
  fs.writeFileSync(file,'media');
  const kernel=new Kernel({workspaceDir:root,dbPath:':memory:',llmOptions:{offline:true}});
  let calls=0;
  const worker={...bridge,version:'v1',async index(){calls++;return clip.media;},close(){}};
  const options={media:worker,bridge:{available:false,close(){}}};
  const c=new Canvas(kernel,options);
  t.after(()=>{c.close();kernel.db.close();fs.rmSync(root,{recursive:true,force:true});});
  await c.scan();
  await c.scan();
  assert.equal(calls,1);
  worker.version='v2';
  await c.scan();
  assert.equal(calls,2);
  const result=await c.command({action:'ask',intent:'查找树林里的视频'});
  const item=result.surface.sections[0].items[0];
  const timeline=await c.command({action:'timeline',id:item.id,hash:item.hash});
  assert.deepEqual(timeline.surface.sections[0].items.map(x=>x.start),[0,4]);
  assert.equal(timeline.surface.sections[0].items[1].speech[0].text,'图书馆');
  const picked=await c.command({action:'cite',...item,label:'forged'});
  assert.equal(picked.clips.length,1);
  assert.doesNotMatch(JSON.stringify(picked.clips),/forged/);
  const board=new WorkBoard(c);
  const extensions=c.extensions=new Extensions(board);
  const manifest=JSON.parse(fs.readFileSync(new URL('../../sdk/examples/interview.autos.json',import.meta.url)));
  const {extensions:[{revision}],sources:[source]}=await extensions.request({action:'install',manifest,confirm:true});
  const invoke=(action,extra)=>extensions.request({action,id:manifest.id,revision,confirm:true,...extra});
  assert.equal(source.ext,'speech');
  await invoke('grant',{source:source.id,hash:source.hash});
  const {preview}=await invoke('run');
  assert.deepEqual(preview.rows,[{line:2,start:5,end:6,label:'图书馆'}]);
  const {choices}=await board.request();
  const pinned=await board.request({action:'add',key:choices.find(r=>r.type==='media').key,version:0});
  assert.equal(pinned.cards[0].start,item.start);
  assert.equal(pinned.cards[0].hash,item.hash);
  assert.doesNotMatch(kernel.db.prepare('SELECT cards FROM autos_boards').get().cards,/a\.mp4|图书馆/);
  const plain=new Canvas(kernel,{bridge:options.bridge});
  await plain.scan();
  assert.equal(plain.clips().length,0);
  plain.close();
  const restored=new Canvas(kernel,options);
  await restored.scan();
  assert.equal((await restored.state()).clips.length,1);
  restored.close();
  fs.writeFileSync(file,'other');
  await assert.rejects(invoke('pin',{token:preview.token}));
  assert.equal((await board.request()).cards[0].type,'unavailable');
  assert.throws(()=>c.mediaFile(item),/变化/);
  await c.scan();
  assert.equal((await c.state()).clips.length,0);
  assert.equal((await c.state()).surface.sections.length,0);
  const next=(await c.command({action:'ask',intent:'查找树林里的视频'})).surface.sections[0].items[0];
  await c.command({action:'access',id:next.id,allowed:false});
  assert.throws(()=>c.mediaFile(next),/授权/);
  assert.equal((await c.state()).surface.sections.length,0);
});
