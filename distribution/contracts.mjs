import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const guest = import.meta.url === 'file:///contracts.mjs';
const server = new URL(guest ? 'file:///opt/autos/server/' : '../agentic-os/server/', import.meta.url);
const load = name => import(new URL(`${name}.js`, server));
const {Kernel} = await load('kernel');
const {Workspace} = await load('workspace');
const {TaskQueue} = await load('tasks');
const {Canvas} = await load('canvas');
const {Studio} = await load('studio');
const {ExportControl} = await load('export-control');

const parent = process.env.TMPDIR || process.env.TEMP || (guest ? '/state/home' : process.env.TMP || '/tmp');
const base = fs.mkdtempSync(path.join(fs.realpathSync.native(parent), 'autos-contracts-'));
const workspaceDir = path.join(base, 'workspace');
const dataDir = path.join(base, 'data');
const directory = path.join(base, 'exports');
const dbPath = path.join(dataDir, 'contracts.sqlite');
const file = 'trip.md';
const original = '# 旅行\r\n## 行程\r\n- 第一天  \r\n## 预算\r\n- 住宿：1400 元\r\n- 交通：2000 元\r\n## 备注\r\n保留  空格';
const revised = original.replace('1400', '1800');
const note = '# Orchid\n\nOrchid launch checklist.\n';
let launches = 0;
function forbiddenLaunch() {
  launches++;
  throw new Error('Unexpected worker launch');
}

async function session(run) {
  const kernel = new Kernel({workspaceDir, dbPath, llmOptions:{offline:true}});
  let canvas;
  try {
    kernel.content.scan();
    const workspace = new Workspace(kernel);
    const queue = new TaskQueue(workspace, dataDir, forbiddenLaunch);
    canvas = new Canvas(kernel, {bridge:{available:false, close(){}}});
    await canvas.scan();
    return await run(workspace, queue, canvas);
  } finally {
    canvas?.close();
    kernel.stop();
    kernel.db.close();
  }
}

async function seed(workspace, queue, canvas) {
  const first = workspace.open(file);
  assert.equal(first.total, 3400);
  const edit = workspace.change({...first, action:'edit', intent:'只把住宿预算改为 1800 元'});
  assert.equal(edit.version, 2);
  assert.equal(edit.total, 3800);
  assert.equal(edit.markdown, revised);
  assert.deepEqual(fs.readFileSync(path.join(workspaceDir, file)), Buffer.from(original));

  const request = {action:'submit', key:randomUUID(), file, version:edit.version, cap:3500};
  const job = queue.command(request);
  assert.equal(queue.list()[0].state, 'queued');
  const asked = await canvas.command({action:'ask', intent:'Orchid'});
  assert.match(JSON.stringify(asked.surface.sections), /launch checklist/);
  const pinned = await canvas.command({action:'pin'});
  const folder = pinned.folders.find(f => f.name === 'Orchid');
  assert.ok(folder?.id);
  return {edit, request, job, folder};
}

async function checkExports(canvas) {
  const studio = new Studio(canvas);
  const control = new ExportControl(canvas, studio, {directory, dataDir});
  try {
    const {granted, documents} = await control.state();
    assert.equal(granted, false);
    const {id} = documents.find(d => d.name === 'Orchid.md');
    const preview = () => control.command({action:'preview', ids:[id], formats:['md']});
    const approve = token => control.command({action:'approve', token});
    const declined = await preview();
    await control.command({action:'reject', token:declined.token});
    await assert.rejects(approve(declined.token), {code:'EXPIRED'});
    await assert.rejects(approve((await preview()).token), {code:'DENIED'});
    const reviewed = await preview();
    assert.equal(reviewed.files.length, 1);
    assert.match(reviewed.files[0], /^export-Orchid-[a-f0-9]+-v\d+\.md$/);
    await control.command({action:'grant'});
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.deepEqual((await approve(reviewed.token)).files, reviewed.files);
    const checkOutput = () => {
      assert.deepEqual(fs.readdirSync(directory), reviewed.files);
      assert.deepEqual(fs.readFileSync(path.join(directory, reviewed.files[0])), Buffer.from(note));
    };
    checkOutput();
    await control.command({action:'revoke'});
    assert.equal((await control.state()).granted, false);
    await assert.rejects(approve((await preview()).token), {code:'DENIED'});
    checkOutput();
  } finally {
    control.close();
    studio.close();
  }
}

function readback({job, folder}) {
  const db = new DatabaseSync(dbPath, {readOnly:true});
  try {
    const revisions = db.prepare('SELECT markdown FROM autos_revisions WHERE file=? ORDER BY version').all(file);
    assert.deepEqual(revisions.map(r => r.markdown), [original, revised]);
    const row = db.prepare('SELECT state,data FROM autos_jobs WHERE id=?').get(job.id);
    assert.equal(row.state, 'cancelled');
    assert.deepEqual(JSON.parse(row.data).events.map(e => e.state), ['queued', 'cancelled']);
    const {plan} = db.prepare('SELECT plan FROM canvas_folders WHERE id=?').get(folder.id);
    assert.equal(JSON.parse(plan).intent, 'Orchid');
    assert.equal(db.prepare('SELECT target FROM export_permissions').get().target, null);
    const events = db.prepare('SELECT event FROM export_journal ORDER BY seq').all().map(r => JSON.parse(r.event));
    assert.deepEqual(events.filter(e => e.action !== 'preview').map(e => e.outcome),
      ['rejected', 'denied', 'denied', 'granted', 'accepted', 'written', 'revoked', 'denied']);
    assert.equal(events.at(-1).code, 'DENIED');
  } finally {
    db.close();
  }
}

try {
  for (const dir of [workspaceDir, dataDir, directory]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(workspaceDir, file), original);
  fs.writeFileSync(path.join(workspaceDir, 'Orchid.md'), note);
  const saved = await session(seed);
  await session(async (workspace, queue, canvas) => {
    assert.deepEqual(workspace.current(), saved.edit);
    console.log('AUTOS CONTRACT A01 revision OK');
    assert.equal(queue.list()[0].state, 'queued');
    assert.deepEqual(queue.command(saved.request), saved.job);
    queue.command({action:'cancel', id:saved.job.id});
    queue.tick();
    assert.equal(launches, 0);
    assert.equal(queue.list()[0].state, 'cancelled');
    console.log('AUTOS CONTRACT A03 queued-cancelled OK');
    assert.deepEqual((await canvas.state()).folders, [saved.folder]);
    const recalled = await canvas.command({action:'recall', id:saved.folder.id});
    assert.match(JSON.stringify(recalled.surface.sections), /launch checklist/);
    console.log('AUTOS CONTRACT A04 offline-recall OK');
    await checkExports(canvas);
    console.log('AUTOS CONTRACT A08 markdown OK');
  });
  readback(saved);
  assert.deepEqual(fs.readFileSync(path.join(workspaceDir, file)), Buffer.from(original));
  assert.deepEqual(fs.readFileSync(path.join(workspaceDir, 'Orchid.md')), Buffer.from(note));
  console.log('AUTOS CONTRACT SQLite readback OK');
} finally {
  fs.rmSync(base, {recursive:true, force:true, maxRetries:3});
}
console.log('AUTOS CONTRACTS PASS');
