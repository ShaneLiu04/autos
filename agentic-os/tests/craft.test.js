import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const args = fileURLToPath(new URL('../build/craft/java.args', import.meta.url));
// No substitute engine: run explicitly after preparing the Java dependency graph.
for (const decision of ['approve','reject']) {
  test(`real Java runtime CraftEngine: ${decision}`, {skip:!fs.existsSync(args) && !process.env.AUTOS_REQUIRE_CRAFT}, async t => {
    assert.ok(fs.existsSync(args),'run scripts/prepare-craft.py first');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'autos-craft-'));
    const child = spawn('java',['@'+args,'AutOSWorker',dir],{stdio:'inherit'});
    t.after(() => {
      if (child.exitCode === null) child.kill();
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    });
    async function read(name) {
      for (let i=0;i<200;i++) {
        const file = path.join(dir,name+'.json');
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file,'utf8'));
        assert.equal(child.exitCode,null,'engine exited before '+name);
        await delay(75);
      }
      assert.fail('timeout: '+name);
    }
    const plan = await read('plan');
    assert.equal(plan.status,'PAUSED');
    assert.equal(plan.steps.length,7);
    assert.ok(!fs.existsSync(path.join(dir,'result.json')));
    const payload = {decision,craftId:plan.craftId,cap:3300,items:[{name:'住宿',amount:2500},{name:'交通',amount:900}]};
    fs.writeFileSync(path.join(dir,'tmp'),JSON.stringify(payload));
    fs.renameSync(path.join(dir,'tmp'),path.join(dir,'decision.json'));
    const result = await read('result');
    assert.equal(result.craftId,plan.craftId);
    if (decision === 'approve') {
      assert.equal((await read('running')).status,'RUNNING');
      assert.equal(result.status,'COMPLETED');
      assert.match(result.output,/超出 100 元/);
      assert.equal(result.trace[0],'[HUMAN] 确认');
    } else {
      assert.equal(result.status,'ABORTED');
      assert.ok(!fs.existsSync(path.join(dir,'running.json')));
      assert.ok(!result.output);
    }
  });
}
