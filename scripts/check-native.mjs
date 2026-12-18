// Real shell in a fresh test profile. No keyboard or mouse input outside its own windows.
import {app,BrowserWindow,dialog} from 'electron';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {servicePid} from '../agentic-os/desktop/native.js';

const root=process.env.AUTOS_NATIVE_TEST;
assert.ok(root && fs.existsSync(path.join(root,'fixture')));
app.setPath('userData',path.join(root,'profile'));
process.env.AUTOS_HOTKEY='Ctrl+Shift+Alt+F6';
dialog.showErrorBox=(title,msg)=>{console.error(title,msg);app.exit(1);};
const restore=process.argv.includes('--restore');
const shots=[];
const limit=setTimeout(()=>{console.error('Native session timed out');app.exit(1);},60000);
async function wait(fn) {
  const deadline=Date.now()+12000;
  while(Date.now()<deadline) {
    if (await fn()) return;
    await delay(80);
  }
  throw Error(`Timed out: ${fn}`);
}
function workspace() {
  return BrowserWindow.getAllWindows().find(w=>w.isVisible() && w.webContents.getURL().startsWith('http://127.0.0.1:'));
}
async function run() {
  await wait(workspace);
  const win=workspace();
  win.setContentSize(1280,666);
  const page=win.webContents;
  let pointer=[1024,550];
  const evalPage=js=>page.executeJavaScript(js);
  const has=selector=>wait(async()=>!page.isLoading() && await evalPage(`!!document.querySelector(${JSON.stringify(selector)})`));
  const click=async selector=>{
    await has(selector);
    const [x,y]=await evalPage(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});
      n.scrollIntoView({block:'nearest'});const r=n.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2].map(Math.round);})()`);
    if (process.argv.includes('--record') && shots.length) {
      const start=pointer,caption=shots.at(-1).caption;
      for (const step of [.4,.8,1]) {
        pointer=[Math.round(start[0]+(x-start[0])*step),Math.round(start[1]+(y-start[1])*step)];
        page.sendInputEvent({type:'mouseMove',x:pointer[0],y:pointer[1]});
        await capture(caption,step===1?110:50,step===1);
      }
    }
    page.sendInputEvent({type:'mouseMove',x,y});
    for (const type of ['mouseDown','mouseUp']) page.sendInputEvent({type,x,y,button:'left',clickCount:1});
    await delay(180);
  };
  async function capture(caption,ms=1270,pressed=false) {
    if (!process.argv.includes('--record')) return;
    await delay(ms<200?35:270);
    const file=`${restore?'restart':'first'}-${shots.length}.png`;
    const pixels=await page.capturePage();
    assert.ok(!pixels.isEmpty());
    fs.writeFileSync(path.join(root,file),pixels.toPNG());
    shots.push({file,caption,ms,pointer,pressed});
  }
  const dock=name=>`#autos-dock a[href="/${name}.html"]`;
  await has('#autos-dock');
  if (!restore) {
    await has('#entry');
    await capture('One native desktop. The local service starts with it.');
    await click(dock('extensions'));
    await click('#example');
    await has('#confirm[open]');
    await capture('Inspect the capability declaration. Installing grants no data access.',1700);
    await click('#accept');
    await wait(()=>evalPage(`Array.from(document.querySelectorAll('#source option')).some(o=>o.text.endsWith('回归测试.csv'))`));
    await capture('Choose exactly one indexed file. Other documents stay out of scope.');
    await evalPage(`(()=>{const s=document.querySelector('#source');
      s.selectedIndex=Array.from(s.options).findIndex(o=>o.text.endsWith('回归测试.csv'));
      s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await click('#grant');
    await has('#confirm[open]');
    await capture('Review the file version before granting read-only access.');
    await click('#accept');
    await has('#run');
    await click(dock('board'));
    await has('#new:not(:disabled)');
    app.emit('second-instance');
    const panel=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('file:'));
    await wait(()=>panel.isFocused());
    await panel.webContents.insertText('运行能力：检查检索质量');
    await delay(150);
    assert.equal(await panel.webContents.executeJavaScript('document.querySelector("input").value'),'运行能力：检查检索质量');
    if (process.argv.includes('--record')) {
      const file='first-intent.png';
      fs.writeFileSync(path.join(root,file),(await panel.webContents.capturePage()).toPNG());
      shots.push({file,caption:'From the global panel: run the new quality check.',ms:1600});
    }
    for (const type of ['keyDown','char','keyUp']) panel.webContents.sendInputEvent({type,keyCode:type==='char'?'\r':'Enter'});
    await has('#output');
    assert.equal(workspace(),win);
    assert.match(await evalPage('document.querySelector("#output").textContent'),/69.8%/);
    await evalPage('document.querySelector("#output").scrollIntoView({block:"center"})');
    await capture('The OS renders the result, including the original row numbers.',1700);
    await click('#pin');
    await has('#confirm[open]');
    await capture('Pin a reference to this version, not a copy of the spreadsheet.');
    await click('#accept');
    await has('#surface a');
    await click('#surface a');
    await has('article[data-type=extension]');
    await evalPage('document.querySelector("article").scrollIntoView({block:"center"})');
    await capture('The extension is now a live card beside the rest of the work.');
    const pid=servicePid();
    assert.ok(Number.isInteger(pid));
    process.kill(pid);
    await wait(()=>workspace() && workspace()!==win && servicePid()!==pid);
    const recovered=workspace();
    await wait(()=>recovered.webContents.executeJavaScript('!!document.querySelector("article[data-type=extension]")'));
    console.log('Recovered after forced exit of the owned Node service');
  } else {
    await has('article[data-type=extension]');
    await evalPage('document.querySelector("article").scrollIntoView({block:"center"})');
    await capture('After quitting and restarting, the board and its binding are restored.',1650);
    await click(dock('extensions'));
    await click('#revoke');
    await has('#grant');
    await capture('Withdraw file access. Running the command now requires a new grant.');
    await click('#uninstall');
    await has('#confirm[open]');
    await capture('Remove the extension from this workspace.');
    await click('#accept');
    await wait(()=>evalPage('document.querySelector("#catalog").textContent.includes("暂无")'));
    await click(dock('board'));
    await has('article[data-type=unavailable]');
    assert.doesNotMatch(await evalPage('document.querySelector("#cards").textContent'),/69.8|质量复核/);
    await capture('The old result is no longer visible. The source file is untouched.');
  }
  fs.writeFileSync(path.join(root,restore?'restart.json':'first.json'),JSON.stringify(shots));
  fs.writeFileSync(path.join(root,'origin.txt'),new URL(workspace().webContents.getURL()).origin);
  console.log('Native PASS:',restore?'restore, revoke, uninstall and invalidate':'startup, install, grant, global command, render and pin');
}
await import('../agentic-os/desktop/main.js');
app.whenReady().then(run).then(()=>{
  clearTimeout(limit);
  app.quit();
}).catch(error=>{
  console.error(error,workspace()?.webContents.getURL());
  app.exit(1);
});
