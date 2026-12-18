// Invoked by check-board.py only against its disposable workspace.
import {app,BrowserWindow} from 'electron';
import {setTimeout as pause} from 'node:timers/promises';
import assert from 'node:assert/strict';

assert.ok(process.env.AUTOS_BOARD_TEST_PROFILE && process.env.AUTOS_SYSTEM_PORT);
app.setPath('userData',process.env.AUTOS_BOARD_TEST_PROFILE);
process.env.AUTOS_HOTKEY='Ctrl+Shift+Alt+F9';
const marker='A15 draft / 不自动保存';
const timeout=setTimeout(()=>app.exit(1),25000);
async function wait(predicate) {
  const until=Date.now()+6000;
  while (!await predicate()) {
    if (Date.now()>until) throw new Error(`Timed out: ${predicate}`);
    await pause(60);
  }
}
app.once('browser-window-created',(_event,panel)=>{
  panel.webContents.once('did-finish-load',async()=>{
    try {
      await wait(()=>panel.isFocused());
      const run=js=>panel.webContents.executeJavaScript(js);
      await run(`document.querySelector('#selection').click();
        const area=document.querySelector('#source-a');
        area.value=${JSON.stringify(marker)};
        area.dispatchEvent(new Event('input'));
        document.querySelector('#to-board').click()`);
      const other=()=>BrowserWindow.getAllWindows().find(w=>w!==panel && w.isVisible());
      await wait(other);
      const board=other().webContents;
      const read=js=>board.executeJavaScript(js);
      assert.equal(new URL(board.getURL()).pathname,'/board.html');
      assert.equal(new URL(board.getURL()).search+new URL(board.getURL()).hash,'');
      await wait(()=>read('document.querySelector("#editor").open'));
      assert.equal(await read('document.querySelector("#body").value'),marker);
      await wait(()=>read('!document.querySelector("#new").disabled'));
      const saved=()=>read(`fetch('/api/board').then(r=>r.json()).then(s=>s.cards.length)`);
      assert.equal(await saved(),0);
      await read('document.querySelector("#cancel").click()');
      assert.equal(await saved(),0);
      assert.equal(await run('document.querySelector("#source-a").value'),'');
      console.log('Electron PASS: draft only, clean URL, cancel without persistence');
      clearTimeout(timeout);
      app.exit(0);
    } catch(error) {console.error(error);app.exit(1);}
  });
});
await import('../agentic-os/desktop/main.js');
