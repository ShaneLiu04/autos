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
      const preview=async texts=>{
        await run(`document.querySelector('#selection').click();
          document.querySelectorAll('textarea').forEach((el,i)=>{
            el.value=${JSON.stringify(texts)}[i]||'';
            el.dispatchEvent(new Event('input'));
          })`);
      };
      const click=id=>run(`document.getElementById("${id}").click()`);
      await preview(['<b>临时内容</b>']);
      assert.match(await run('window.autos.run("查看选区").then(r=>r.error)'),/授权/);
      await click('discard');
      assert.equal(await run('document.querySelector("#source-a").value'),'');
      await preview(['打开创作室\n<b>临时内容</b>']);
      await click('accept');
      await wait('document.querySelector("#name").textContent==="临时选区"');
      await run('document.querySelector("[data-id=\\"file.open\\"]").click()');
      await wait('document.querySelector("pre").textContent.includes("<b>临时内容</b>")');
      assert.equal(await run('document.querySelector("pre b")'),null);
      await preview(['## 发布\n扩大试点','## 发布\n延后试点']);
      assert.match(await run('window.autos.run("查看选区").then(r=>r.error)'),/授权/);
      await click('accept');
      await wait('document.querySelector("#metrics").textContent.includes("延后试点")');
      assert.equal(await run('document.querySelectorAll("aside button").length'),1);
      await click('forget');
      await wait('document.querySelectorAll("aside button").length===0');
      assert.equal(await run('Array.from(document.querySelectorAll("textarea")).every(t=>!t.value)'),true);
      assert.match(await run('window.autos.run("对比正文").then(r=>r.error)'),/授权/);
      console.log('Electron PASS: grants, metrics, preview, cancellation, literal text, dual selection and revocation');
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
