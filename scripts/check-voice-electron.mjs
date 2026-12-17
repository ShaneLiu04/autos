// Windows smoke test. Never use a physical microphone, even when ASR is unavailable.
import {app,dialog} from 'electron';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'autos-voice-'));
const wav=path.join(root,'sample.wav');
const chinese=process.argv.includes('--zh');
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
  $ErrorActionPreference='Stop'
  Add-Type -AssemblyName System.Speech
  $s=New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice('${chinese?'Microsoft Huihui Desktop':'Microsoft Zira Desktop'}')
  $s.SetOutputToWaveFile($env:AUTOS_SAMPLE)
  $s.Speak('${chinese?'打开当前文件。':'Open the current file.'}')
  $s.Dispose()
`],{env:{...process.env,AUTOS_SAMPLE:wav}});
app.setPath('userData',path.join(root,'profile'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-file-for-fake-audio-capture',wav+'%noloop');
process.env.AUTOS_ASR_LANGUAGE=chinese?'zh':'en';
process.env.AUTOS_HOTKEY='Ctrl+Alt+Shift+F10';
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[
  fileURLToPath(new URL('../docs/metrics-example.md',import.meta.url))
]});
const timeout=setTimeout(()=>app.exit(1),60000);
app.once('browser-window-created',(_event,win)=>{
  const page=win.webContents;
  const read=js=>page.executeJavaScript(js);
  const key=type=>page.sendInputEvent({type,keyCode:'F8'});
  const wait=async (condition,ms=4000)=>{
    const start=Date.now();
    while (!await read(condition)) {
      if (Date.now()-start>ms) throw new Error('Panel: '+await read('document.querySelector("#voice-status").textContent'));
      await delay(80);
    }
  };
  page.once('did-finish-load',async()=>{
    let code=1;
    try {
      await wait('document.hasFocus()');
      await read('document.querySelector("#pick").click()');
      await wait('document.querySelector("#name").textContent==="metrics-example.md"');
      const heading=await read('document.querySelector("h1").textContent');
      const recording='document.querySelector("#mic").getAttribute("aria-pressed")==="true"';
      key('keyDown');
      await wait(recording);
      await delay(2800);
      key('keyUp');
      await wait('document.querySelector("input").value.length>0 || /失败|超时|未识别/.test(document.querySelector("#voice-status").textContent)',35000);
      const text=await read('document.querySelector("input").value');
      if (!text) throw new Error(await read('document.querySelector("#voice-status").textContent'));
      assert.match(text,chinese?/打开.*文件/:/open.*file/i);
      assert.equal(await read('document.querySelector("h1").textContent'),heading);
      page.sendInputEvent({type:'keyDown',keyCode:'Enter'});
      page.sendInputEvent({type:'char',keyCode:'\r'});
      page.sendInputEvent({type:'keyUp',keyCode:'Enter'});
      await wait('document.querySelector("h1").textContent==="metrics-example.md"');
      assert.ok(await read('document.querySelector("pre").textContent.includes("首屏延迟")'));
      key('keyDown');
      await wait(recording);
      await delay(450);
      key('keyUp');
      await wait('document.querySelector("#voice-status").textContent.includes("转写中")');
      await read(`document.querySelector("input").value="manual";
        document.querySelector("input").dispatchEvent(new Event("input"))`);
      await delay(800);
      assert.equal(await read('document.querySelector("input").value'),'manual');
      console.log('Voice PASS: synthetic microphone -> offline ASR -> review -> Enter -> granted file; typing cancels. Transcript:',text);
      code=0;
    } catch(error) { console.error(error); }
    finally {
      clearTimeout(timeout);
      fs.rmSync(wav,{force:true});
      app.exit(code);
    }
  });
});
await import('../agentic-os/desktop/main.js');
