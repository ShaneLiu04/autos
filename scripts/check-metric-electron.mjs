// Run with Electron. Only the native file chooser is scripted, never the IPC handlers.
import {app,dialog} from 'electron';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const profile=fs.mkdtempSync(path.join(os.tmpdir(),'autos-electron-check-'));
app.setPath('userData',profile);
process.env.AUTOS_HOTKEY='Ctrl+Alt+Shift+F11';
const reports=['baseline','current'].map(name=>fileURLToPath(new URL(`../docs/metrics-${name}.md`,import.meta.url)));
const answers=[reports[0],null,...reports,...reports];
const titles=[];
dialog.showOpenDialog=async (_parent,options)=>{
  titles.push(options.title);
  const file=answers.shift();
  return {canceled:!file,filePaths:file?[file]:[]};
};
let passed=false;
app.on('quit',()=>{
  if (!passed) process.exitCode=1;
  try { fs.rmSync(profile,{recursive:true,force:true}); } catch { /* OS profile files can still be locked */ }
});
const timeout=setTimeout(()=>{console.error('Panel timed out');app.exit(1);},20000);
app.once('browser-window-created',(_event,win)=>{
  const page=win.webContents;
  page.once('did-finish-load',async ()=>{
    try {
      const run=js=>page.executeJavaScript(js);
      const wait=condition=>run(`new Promise((resolve,reject)=>{
        const start=Date.now();
        const timer=setInterval(()=>{
          if (${condition}) {clearInterval(timer);resolve(true);}
          else if(Date.now()-start>3500){clearInterval(timer);reject(new Error(document.querySelector('h1').textContent));}
        },25);
      })`);
      await wait('document.visibilityState==="visible"');
      await run('document.querySelector("#pair").click()');
      await wait('document.querySelector("h1").textContent.includes("已取消")');
      assert.match(await run('window.autos.run("对比指标").then(r=>r.error)'),/授权/);
      for (const button of ['#forget','#back']) {
        await run('document.querySelector("#pair").click()');
        await wait('document.querySelectorAll("#metrics details").length===7');
        await run('document.querySelector("#detail button").click()');
        await wait('document.querySelectorAll("#metrics details").length===2');
        await run('document.querySelector("[data-id=\\"text.versions\\"]").click()');
        await wait('document.querySelector("#metrics").textContent.includes("暂停扩大试点")');
        assert.equal(await run('document.querySelectorAll("aside button").length'),2);
        await run(`document.querySelector("${button}").click()`);
        await wait('document.querySelectorAll("#metrics details").length===0');
        if (button==='#back') app.emit('activate');
        await wait('document.visibilityState==="visible"');
        assert.match(await run('window.autos.run("对比指标").then(r=>r.error)'),/授权/);
      }
      assert.equal(titles.length,6);
      titles.forEach((title,i)=>assert.match(title,i%2?/当前/:/基线/));
      console.log('Electron PASS: cancelled selection, dual grant, metrics, text, revoke, hide and reopen');
      passed=true;
    } catch(error) {
      console.error(error);
    } finally {
      clearTimeout(timeout);
      app.exit(passed?0:1);
    }
  });
});
await import('../agentic-os/desktop/main.js');
