// Cold / reopened / one changed source. No network, Java, model or production data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Kernel} from '../agentic-os/server/kernel.js';
import {Canvas} from '../agentic-os/server/canvas.js';

const root=fileURLToPath(new URL('../build/',import.meta.url));
fs.mkdirSync(root,{recursive:true});
const dir=fs.mkdtempSync(path.join(root,'cache-check-'));
const workspaceDir=path.join(dir,'documents');
const dbPath=path.join(dir,'index.db');
const intent='分析星舟项目过去半年的进展';
const results=[];
fs.cpSync(new URL('../agentic-os/canvas-examples/',import.meta.url),workspaceDir,{recursive:true});

async function measure(phase) {
  const start=performance.now();
  const kernel=new Kernel({workspaceDir,dbPath,llmOptions:{offline:true}});
  const canvas=new Canvas(kernel,{clock:()=>new Date('2026-12-16T12:00:00Z'),bridge:{available:false,close(){}}});
  try {
    await canvas.scan();
    const scanMs=performance.now()-start;
    const now=performance.now();
    const state=await canvas.command({action:'ask',intent});
    const askMs=performance.now()-now;
    const lastPoint=state.surface.sections.find(s=>s.type==='trend').items.at(-1).value;
    const {content,viewer,last}=canvas.memory.stats();
    results.push({phase,openMs:+scanMs.toFixed(2),askMs:+askMs.toFixed(2),
      indexed:content.entries,parsed:content.misses,reused:content.hits,invalidated:content.invalidations,
      viewerHits:viewer.hits,viewerMisses:viewer.misses,layoutCalls:last.layoutCalls,
      modelCalls:kernel.llm.stats.calls,lastPoint});
  } finally {canvas.close();kernel.db.close();}
}
try {
  await measure('cold');
  await measure('reopen');
  const table=path.join(workspaceDir,'实验室','回归测试.csv');
  const csv=fs.readFileSync(table,'utf8');
  fs.writeFileSync(table,csv.replace('86.4','91.2'));
  await measure('reopen-after-edit');
  const [first,warm,edited]=results;
  assert.equal(first.parsed,5);
  assert.equal(warm.reused,5);
  assert.ok(warm.viewerHits>0 && edited.viewerHits>0);
  assert.equal(edited.parsed,1);
  assert.equal(edited.invalidated,1);
  assert.equal(edited.lastPoint,91.2);
  assert.equal(warm.lastPoint,86.4);
  console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,
    cpu:os.cpus()[0].model,sqlite:process.versions.sqlite,intent,results},null,2));
} finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
