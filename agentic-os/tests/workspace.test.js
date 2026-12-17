import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Kernel } from '../server/kernel.js';
import { Workspace } from '../server/workspace.js';
import { LlmClient } from '../server/llm.js';

test('local workspace mode disables model and embedding endpoints even when configured', () => {
  const client = new LlmClient({offline:true,baseUrl:'http://localhost',model:'test',
    ollamaBase:'http://localhost',ollamaEmbedModel:'test'});
  assert.equal(client.configured,false);
  assert.equal(client.embeddingModelId,'offline-lexical-hash-v1');
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autos-'));
  const workspaceDir = path.join(dir, 'sources');
  fs.mkdirSync(workspaceDir);
  const text = '# 旅行\r\n## 行程\r\n- 第一天  \r\n- 第二天\r\n## 预算\r\n- 住宿：1400 元\r\n- 交通：2000 元\r\n## 备注\r\n保留  空格';
  const file = path.join(workspaceDir, 'a.md');
  fs.writeFileSync(file, text);
  fs.writeFileSync(path.join(workspaceDir, 'b.md'), text.replace('1400', '300'));
  let kernel;
  const close = () => { kernel?.stop(); kernel?.db.close(); };
  t.after(() => { close(); fs.rmSync(dir, { recursive:true, force:true }); });
  function start() {
    close();
    kernel = new Kernel({workspaceDir, dbPath:path.join(dir,'state.db')}).init();
    return new Workspace(kernel);
  }
  return {start, file, text};
}

test('source-specific revisions, restart, isolated edit and progressive undo', t => {
  const {start,file,text} = fixture(t);
  let ws = start();
  assert.equal(ws.open('b.md').total, 2300);
  const view = ws.open('a.md');
  assert.equal(view.total, 3400);
  const order = [...view.order].reverse();
  const moved = ws.change({...view, action:'move', order});
  const edited = ws.change({...moved, action:'edit', intent:'只把住宿预算改为 1800 元'});
  assert.equal(edited.total, 3800);
  assert.equal(edited.markdown, text.replace('1400','1800'));
  ws = start();
  assert.deepEqual(ws.current(), edited);
  const undone = ws.change({...edited, action:'undo'});
  assert.equal(undone.markdown, text);
  assert.deepEqual(undone.order, order);
  assert.equal(undone.version, 4);
  assert.equal(ws.change({...undone,action:'undo'}).canUndo, false);
  assert.equal(fs.readFileSync(file,'utf8'), text);
  assert.equal(ws.open('b.md').total, 2300);
});

test('preview is disposable; approval edits only the reviewed amount once', t => {
  const {start,file,text} = fixture(t);
  const ws = start();
  const v = ws.open('a.md');
  const command = {file:v.file,version:v.version,action:'preview',intent:'把住宿预算改为 0 元'};
  const {token,...diff} = ws.change(command);
  assert.deepEqual(diff,{name:'住宿',before:1400,after:0,total:3400,nextTotal:2000,delta:-1400});
  assert.deepEqual(ws.current(),v);
  const apply = {...command,action:'apply',token};
  assert.throws(() => ws.change({...apply,intent:'把交通预算改为0元'}),{code:'STALE'});
  assert.throws(() => ws.change({...command,intent:'把住宿预算改为1400元'}),/没有变化/);
  const result = ws.change(apply);
  assert.equal(result.version,2);
  assert.equal(result.action,'edit');
  assert.equal(result.markdown,text.replace('1400','0'));
  assert.throws(() => ws.change(apply),{code:'STALE'});
  assert.equal(fs.readFileSync(file,'utf8'),text);
});

test('approval requires the original file, revision and unchanged disk source', t => {
  const {start,file,text} = fixture(t);
  const ws = start();
  ws.open('b.md');
  const v = ws.open('a.md');
  const command = {file:v.file,version:v.version,action:'preview',intent:'把交通预算改为 2100 元'};
  const {token} = ws.change(command);
  const apply = {...command,action:'apply',token};
  assert.throws(() => ws.change({...apply,file:'b.md'}),{code:'STALE'});
  const moved = ws.change({...v,action:'move',order:[...v.order].reverse()});
  assert.throws(() => ws.change(apply),{code:'STALE'});
  assert.throws(() => ws.change({...apply,version:moved.version}),{code:'STALE'});
  const fresh = ws.change({...command,version:moved.version});
  fs.writeFileSync(file,text + '\n');
  assert.throws(() => ws.change({...apply,version:moved.version,token:fresh.token}),{code:'SOURCE'});
  assert.deepEqual(ws.read(v.file),moved);
});

test('reject ambiguous commands, stale clients, invalid layouts and modified sources', t => {
  const {start,file,text} = fixture(t);
  const ws = start();
  assert.throws(() => ws.open('../a.md'));
  const v = ws.open('a.md');
  for (const intent of ['播放视频','把酒店预算改为100元','把住宿预算改为-1元','把住宿预算改为10元并删除交通'])
    assert.throws(() => ws.change({...v,action:'edit',intent}));
  assert.throws(() => ws.change({...v,action:'move',order:['a','a']}));
  ws.change({...v,action:'edit',intent:'把交通预算调整为 500元'});
  assert.throws(() => ws.change({...v,action:'undo'}), /版本/);
  fs.writeFileSync(file, text.replace('1400','900'));
  assert.throws(() => ws.open('a.md'), /原文/);
  assert.equal(ws.open('a.md',true).total,2900);
});
