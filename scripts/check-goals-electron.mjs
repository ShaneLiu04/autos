// Called from the disposable goal demo after it has restarted with one pending draft.
import {app,BrowserWindow} from 'electron';
import {setTimeout as pause} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

assert.ok(process.env.AUTOS_TEST_PROFILE && process.env.AUTOS_SYSTEM_PORT);
app.setPath('userData',process.env.AUTOS_TEST_PROFILE);
process.env.AUTOS_HOTKEY='Ctrl+Shift+Alt+F7';
const voice=process.argv.includes('--voice');
if (voice) {
  const wav=path.join(process.env.AUTOS_TEST_PROFILE,'goal.wav');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $s=New-Object System.Speech.Synthesis.SpeechSynthesizer
    $s.SelectVoice('Microsoft Zira Desktop')
    $s.SetOutputToWaveFile($env:AUTOS_SAMPLE)
    $s.Speak('Open goals.')
    $s.Dispose()
  `],{env:{...process.env,AUTOS_SAMPLE:wav}});
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture',wav+'%noloop');
  process.env.AUTOS_ASR_LANGUAGE='en';
}
const timeout=setTimeout(()=>app.exit(1),voice?45000:24000);
async function wait(predicate) {
  const until=Date.now()+9000;
  while (!await predicate()) {
    if (Date.now()>until) throw new Error(`Timed out: ${predicate}`);
    await pause(100);
  }
}
app.once('browser-window-created',(_event,panel)=>{
  panel.webContents.once('did-finish-load',async()=>{
    try {
      const run=js=>panel.webContents.executeJavaScript(js);
      await wait(()=>run('document.querySelector("#goals").textContent.includes("待审草稿 · 1")'));
      const other=()=>BrowserWindow.getAllWindows().find(w=>w!==panel && w.isVisible());
      if (voice) {
        const key=type=>panel.webContents.sendInputEvent({type,keyCode:'F8'});
        key('keyDown');
        await wait(()=>run('document.querySelector("#mic").getAttribute("aria-pressed")==="true"'));
        await pause(2300);
        key('keyUp');
        await wait(()=>run('document.querySelector("input").value.length>0'));
        const text=await run('document.querySelector("input").value');
        assert.match(text,/^open goals[.!]?$/i);
        assert.equal(other(),undefined);
        await run('document.querySelector("form").requestSubmit()');
        await wait(other);
        await wait(()=>other().webContents.executeJavaScript('!!document.querySelector("#report")'));
        console.log('Voice PASS: synthetic F8 dictation -> user confirmation -> pending goal',text);
        app.emit('activate');
        await wait(()=>panel.isFocused());
      }
      await run(`document.querySelector('input').value='持续关注星舟项目，P95 延迟超过 220 毫秒';
        document.querySelector('form').requestSubmit()`);
      await wait(other);
      const page=other().webContents;
      const read=js=>page.executeJavaScript(js);
      await wait(()=>read('document.querySelector("#setup").open'));
      assert.equal(await read('document.querySelector("#limit").value'),'220');
      assert.equal(await read('document.querySelector("#start").textContent'),'确认修改跟踪条件');
      await read('document.querySelector("#cancel").click()');
      assert.equal(await read('document.querySelector("#report").textContent.includes("200 ms")'),true);
      assert.equal(new URL(page.getURL()).hash,'');
      console.log('Electron PASS: native inbox, global intent handoff, reviewed correction cancelled');
      clearTimeout(timeout);
      app.exit(0);
    } catch(error) {console.error(error);app.exit(1);}
  });
});
await import('../agentic-os/desktop/main.js');
