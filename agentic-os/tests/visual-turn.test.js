import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {VisualTurn} from '../desktop/visual-turn.js';
const sample=fileURLToPath(new URL('../media-examples/P001.jpg',import.meta.url));

test('image and text use an explicit snapshot, never a file path or an automatic command',async()=>{
  const turn=new VisualTurn(async(bytes,text)=>{
    assert.equal(bytes[0],255);
    assert.equal(text,'海边的灯塔');
    return {score:.48,labels:['灯塔','海岸']};
  });
  await assert.rejects(turn.ask('海边的灯塔'),/授权/);
  const preview=turn.select(sample);
  assert.match(preview.image,/^data:image\/jpeg;base64,/);
  assert.equal(preview.name,'P001.jpg');
  assert.equal((await turn.ask('海边的灯塔')).score,.48);
  assert.throws(()=>turn.select(fileURLToPath(import.meta.url)));
  await assert.rejects(turn.ask('海边的灯塔'),/授权/);
});

test('newer visual requests supersede old inference; revocation invalidates both',async()=>{
  const jobs=[];
  const turn=new VisualTurn((bytes,text,signal)=>{
    const job=Promise.withResolvers();
    jobs.push({...job,signal});
    return job.promise;
  });
  turn.select(sample);
  const a=turn.ask('first');
  const b=turn.ask('second');
  assert.equal(jobs[0].signal.aborted,true);
  jobs[0].resolve({score:.2});
  await assert.rejects(a);
  turn.clear();
  assert.equal(jobs[1].signal.aborted,true);
  jobs[1].resolve({score:.3});
  await assert.rejects(b);
});
