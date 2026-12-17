import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Kernel} from '../server/kernel.js';
import {Canvas} from '../server/canvas.js';
import {Studio} from '../server/studio.js';
import {WorkspaceError} from '../server/workspace.js';
import {ExportControl} from '../server/export-control.js';

async function setup(t) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'autos-control-'));
  const [root,data,out,other]=['workspace','state','exports','other'].map(name=>{
    const folder=path.join(base,name);
    fs.mkdirSync(folder);
    return folder;
  });
  fs.writeFileSync(path.join(root,'one.md'),'# One\n\nPrivate sentence.\n');
  fs.writeFileSync(path.join(root,'two.markdown'),'# Two\n\nAnother private sentence.\n');
  const kernel=new Kernel({workspaceDir:root,dbPath:path.join(data,'db.sqlite'),llmOptions:{offline:true}});
  const canvas=new Canvas(kernel,{bridge:{available:false,close(){}}});
  const studio=new Studio(canvas);
  const controls=[];
  function open(directory) {
    const c=new ExportControl(canvas,studio,{directory});
    controls.push(c);
    return c;
  }
  t.after(()=>{
    controls.forEach(c=>c.close());
    studio.close();
    canvas.close();
    kernel.db.close();
    fs.rmSync(base,{recursive:true,force:true});
  });
  await canvas.scan();
  const c=open(out);
  const {documents}=await c.state();
  assert.deepEqual(documents.map(d=>d.name).sort(),['one.md','two.markdown']);
  const ids=documents.map(d=>d.id);
  const preview=()=>c.command({action:'preview',ids,formats:['md','docx']});
  return {base,root,data,out,other,canvas,studio,c,open,ids,preview,documents};
}

const approve=(c,{token})=>c.command({action:'approve',token});
const grant=c=>c.command({action:'grant'});

test('new source bytes start a distinct v1 without overwriting an older export',async t=>{
  const {c,canvas,root,out,documents}=await setup(t);
  const item=documents.find(d=>d.name==='one.md');
  const preview=()=>c.command({action:'preview',ids:[item.id],formats:['md']});
  await grant(c);
  const first=await approve(c,await preview());
  fs.writeFileSync(path.join(root,item.name),'# One\nNew content.');
  await canvas.scan();
  const second=await approve(c,await preview());
  assert.notEqual(first.files[0],second.files[0]);
  assert.equal(fs.readdirSync(out).length,2);
});

test('review, reject, grant, publish real Studio bytes once and audit without draft text',async t=>{
  const {c,out,preview,studio,documents,open}=await setup(t);
  assert.equal((await c.state()).granted,false);
  const declined=await preview();
  await c.command({action:'reject',token:declined.token});
  await assert.rejects(approve(c,declined),WorkspaceError);
  const denied=await preview();
  await assert.rejects(approve(c,denied),WorkspaceError);
  const p=await preview();
  assert.equal(p.files.length,4);
  assert.equal(p.directory,out);
  await grant(c);
  await assert.rejects(approve(c,denied),WorkspaceError);
  assert.deepEqual(fs.readdirSync(out),[]);
  const result=await approve(c,p);
  assert.deepEqual(result.files,p.files);
  assert.deepEqual(fs.readdirSync(out).sort(),[...p.files].sort());
  for (const [i,name] of p.files.entries()) {
    assert.equal(path.basename(name),name);
    const bytes=fs.readFileSync(path.join(out,name));
    if (name.endsWith('.md')) assert.deepEqual(bytes,await studio.export({...documents[i/2],format:'md'}));
    else assert.equal(bytes.toString('ascii',0,2),'PK');
  }
  await assert.rejects(approve(c,p),WorkspaceError);
  c.close();
  const reopened=open(out);
  assert.equal((await reopened.state()).granted,true);
  const journal=await reopened.command({action:'audit'});
  assert.ok(!journal.includes('sentence') && !journal.includes(p.token));
  const events=journal.trim().split('\n').map(line=>JSON.parse(line));
  for (const action of ['preview','reject','grant','approve','write'])
    assert.ok(events.some(e=>e.action===action && e.time && e.outcome));
});

test('revoke persists, invalidates pending reviews across instances and cannot transfer to a different directory',async t=>{
  const {c,open,other,out,preview}=await setup(t);
  const first=await preview();
  await open(out).command({action:'revoke'});
  await grant(c);
  await assert.rejects(approve(c,first),WorkspaceError);
  const old=await preview();
  assert.equal((await open(other).state()).granted,false);
  await open(out).command({action:'revoke'});
  assert.equal((await open(out).state()).granted,false);
  await assert.rejects(approve(c,await preview()),WorkspaceError);
  await grant(c);
  await assert.rejects(approve(c,old),WorkspaceError);
  assert.deepEqual(fs.readdirSync(out),[]);
});

test('scope cannot be enlarged, redirected, replayed or approved after expiry',async t=>{
  const {c,ids,preview,out}=await setup(t);
  await grant(c);
  for (const body of [{action:'grant',path:out},{action:'preview',ids,formats:['pdf']},
    {action:'preview',ids:[ids[0],ids[0]],formats:['md']},{action:'preview',ids:[],formats:['md']}])
    await assert.rejects(c.command(body),WorkspaceError);
  const p=await preview();
  await assert.rejects(c.command({action:'approve',token:p.token,ids}),WorkspaceError);
  await assert.rejects(approve(c,p),WorkspaceError);
  const expired=await preview();
  t.mock.method(Date,'now',()=>expired.expires+1);
  await assert.rejects(approve(c,expired),WorkspaceError);
  assert.deepEqual(fs.readdirSync(out),[]);
});

test('invalid, overlapping, linked and replaced directories never inherit permission',async t=>{
  const {c,open,root,base,data,out,other,preview}=await setup(t);
  const link=path.join(base,'alias');
  fs.symlinkSync(out,link,'junction');
  for (const dir of [undefined,root,base,data,link,path.join(base,'missing')]) {
    const invalid=open(dir);
    assert.equal((await invalid.state()).granted,false);
    await assert.rejects(grant(invalid),WorkspaceError);
  }
  await grant(c);
  const p=await preview();
  fs.renameSync(out,out+'-old');
  fs.mkdirSync(out);
  assert.equal((await c.state()).granted,false);
  await assert.rejects(approve(c,p),WorkspaceError);
  fs.rmdirSync(out);
  fs.symlinkSync(other,out,'junction');
  await assert.rejects(grant(c),WorkspaceError);
  assert.deepEqual(fs.readdirSync(other),[]);
});

test('a late collision leaves existing files intact and publishes no siblings',async t=>{
  const {c,out,preview}=await setup(t);
  await grant(c);
  const p=await preview();
  const last=p.files.at(-1);
  fs.writeFileSync(path.join(out,last),'keep');
  await assert.rejects(approve(c,p),WorkspaceError);
  assert.deepEqual(fs.readdirSync(out),[last]);
  assert.equal(fs.readFileSync(path.join(out,last),'utf8'),'keep');
});

test('a publication conflict rolls back only files created by the batch',async t=>{
  const {c,out,preview}=await setup(t);
  await grant(c);
  const p=await preview();
  const link=fs.linkSync;
  t.mock.method(fs,'linkSync',(stage,final)=>{
    if (path.basename(final)===p.files[1]) fs.writeFileSync(final,'competing writer',{flag:'wx'});
    link(stage,final);
  });
  await assert.rejects(approve(c,p),WorkspaceError);
  assert.deepEqual(fs.readdirSync(out),[p.files[1]]);
  assert.equal(fs.readFileSync(path.join(out,p.files[1]),'utf8'),'competing writer');
  assert.ok(!(await c.state()).events.some(e=>e.outcome==='written'));
});

test('bounded pending previews and recent receipts do not truncate the journal',async t=>{
  const {c,preview}=await setup(t);
  const first=await preview();
  for (let i=0;i<52;i++) await preview();
  await assert.rejects(c.command({action:'reject',token:first.token}),WorkspaceError);
  assert.equal((await c.state()).events.length,50);
  assert.equal((await c.command({action:'audit'})).trim().split('\n').length,55);
});

for (const change of ['remove','edit','revoke source','revoke grant','render failure']) {
  test(`whole batch is discarded on ${change} during the last render`,async t=>{
    const {c,canvas,studio,preview,root,out,documents}=await setup(t);
    await grant(c);
    const p=await preview();
    const render=studio.export.bind(studio);
    let count=0;
    const {id,name,version}=documents[0];
    studio.export=async options=>{
      const bytes=await render(options);
      if (++count===4) {
        if (change==='remove') fs.unlinkSync(path.join(root,name));
        if (change==='edit') {
          const doc=await studio.command({action:'open',id});
          await studio.command({action:'edit',id,version,section:doc.sections[0].id,text:'Changed'});
        }
        if (change==='revoke source') {
          await canvas.command({action:'access',id,allowed:false});
          await canvas.command({action:'access',id,allowed:true});
        }
        if (change==='revoke grant') await c.command({action:'revoke'});
        if (change==='render failure') throw new Error('Private sentence.');
      }
      return bytes;
    };
    await assert.rejects(approve(c,p),WorkspaceError);
    assert.equal(count,4);
    assert.deepEqual(fs.readdirSync(out),[]);
    assert.ok(!(await c.command({action:'audit'})).includes('Private sentence'));
  });
}
