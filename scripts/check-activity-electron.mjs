// Runs only with the isolated service and synthetic microphone of 18-20-activity.py.
import {app,session,BrowserWindow} from 'electron';
import {execFileSync} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const {AUTOS_SYSTEM_PORT:port,AUTOS_TEST_PROFILE:profile}=process.env;
assert.ok(port && profile);
const wav=path.join(profile,'voice.wav');
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
  $ErrorActionPreference='Stop'
  Add-Type -AssemblyName System.Speech
  $s=New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice('Microsoft Zira Desktop')
  $s.SetOutputToWaveFile($env:AUTOS_SAMPLE)
  $s.Speak('Open goals.')
  $s.Dispose()
`],{env:{...process.env,AUTOS_SAMPLE:wav}});
app.setPath('userData',profile);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-file-for-fake-audio-capture',wav+'%noloop');
process.env.AUTOS_ASR_LANGUAGE='en';
process.env.AUTOS_HOTKEY='Ctrl+Shift+Alt+F7';
const timeout=setTimeout(()=>app.exit(1),120000);
async function wait(test,ms=15000) {
  const until=Date.now()+ms;
  while (!await test()) {
    if (Date.now()>until) throw new Error(`Timed out: ${test}`);
    await pause(120);
  }
}
app.once('browser-window-created',(_event,panel)=>{
  panel.webContents.once('did-finish-load',async()=>{
    try {
      const client=session.fromPartition(`autos-${port}`);
      const state=async()=>{
        const res=await client.fetch(`http://127.0.0.1:${port}/api/activity`,{cache:'no-store',credentials:'include'});
        return res.ok?res.json():null;
      };
      const run=js=>panel.webContents.executeJavaScript(js);
      await wait(()=>panel.isFocused());
      const other=()=>BrowserWindow.getAllWindows().find(w=>w!==panel && w.isVisible());
      await run(`(()=>{
        document.querySelector('#selection').click();
        const field=document.querySelector('#source-a');
        field.value='绿色树林里的小路';
        field.dispatchEvent(new Event('input'));
        document.querySelector('#visual-query').click();
      })()`);
      assert.equal(await run('document.querySelector("input").value'),'订阅画面：绿色树林里的小路');
      assert.equal(other(),undefined);
      await run('document.querySelector("form").requestSubmit()');
      await wait(other);
      const screen=other();
      await wait(()=>screen.webContents.executeJavaScript('document.querySelector("#defer").textContent.includes("恢复")'));
      assert.equal(await screen.webContents.executeJavaScript('document.querySelector("#query").value'),'绿色树林里的小路');
      await screen.webContents.executeJavaScript('document.querySelector("#cancel").click()');
      await screen.webContents.executeJavaScript('document.querySelector("#resources").click();document.querySelector("#defer").click()');
      await wait(async()=>(await state())?.compute.paused===false);
      screen.close();
      app.emit('activate');
      await wait(()=>panel.isFocused());
      await wait(async()=>(await state())?.compute.background==='index',30000);
      const key=type=>panel.webContents.sendInputEvent({type,keyCode:'F8'});
      key('keyDown');
      await wait(()=>run('document.querySelector("#mic").getAttribute("aria-pressed")==="true"'));
      await pause(2200);
      console.log('While recording:',JSON.stringify((await state()).compute));
      key('keyUp');
      await wait(()=>run('document.querySelector("input").value.length>0||/失败|不可用|超时|未识别/.test(document.querySelector("#voice-status").textContent)'),35000);
      assert.match(await run('document.querySelector("input").value'),/^open goals[.!]?$/i);
      await wait(async()=>(await state()).compute.foreground.length===0);
      const {compute}=await state();
      console.log('Foreground voice events:',compute.events.map(e=>`${e.task}:${e.state}`).reverse().join(' '));
      assert.ok(compute.yields+compute.reclaims>=1);
      assert.ok(compute.events.some(e=>e.task==='voice'&&e.state==='start'));
      assert.equal(compute.waiting,0);
      await wait(()=>run('document.querySelector("#activity").textContent.includes("新片段")'),75000);
      await run('document.querySelector("#activity").click()');
      await wait(other);
      await wait(()=>other().webContents.executeJavaScript('!!document.querySelector("#matches video")'));
      console.log('PASS: actual Whisper dictation overlapped cooperative video indexing, native handoff reached the review');
      clearTimeout(timeout);
      app.exit(0);
    } catch(error) {
      console.error('Voice state:',await panel.webContents.executeJavaScript('document.querySelector("#voice-status").textContent'));
      console.error(error);
      app.exit(1);
    }
  });
});
await import('../agentic-os/desktop/main.js');
