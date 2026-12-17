// Windows-only integration fixture. Never reads any pre-existing window.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {focusTracker} from '../agentic-os/desktop/focus.js';

if (process.platform!=='win32') throw new Error('Requires Windows');
const source=`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TestEdit {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  public static extern IntPtr CreateWindowEx(int ex, string cls, string text, int style,
    int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  public static extern IntPtr SendMessage(IntPtr hwnd, int msg, int start, int end);
  [DllImport("user32.dll")]
  public static extern IntPtr SetFocus(IntPtr hwnd);
}
'@
$form=New-Object Windows.Forms.Form
$form.Text='AutOS selection test'
$form.StartPosition='Manual'
$form.Left=20
$form.Top=20
$form.TopMost=$true
$controls=@()
foreach ($mode in 'normal','empty','protected') {
  $text='before ' + [char]0x9879 + [char]0x76ee + ' after'
  $style=0x50000100
  if ($mode -eq 'protected') { $style+=32 }
  $box=[TestEdit]::CreateWindowEx(0,'EDIT',$text,$style,10,($controls.Count*38),250,28,
    $form.Handle,[IntPtr]::Zero,[IntPtr]::Zero,[IntPtr]::Zero)
  $controls+=$box
}
$form.Add_Shown({
  $form.Activate()
  [void][TestEdit]::SetFocus($controls[0])
  foreach ($i in 0,2) { [void][TestEdit]::SendMessage($controls[$i],177,7,9) }
  $ids=@($form.Handle.ToInt64()) + @($controls | ForEach-Object { $_.ToInt64() })
  [Console]::WriteLine(($ids -join ','))
})
[Windows.Forms.Application]::Run($form)`;
const fixture=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',source],
  {stdio:['ignore','pipe','inherit']});
try {
  const lines=createInterface({input:fixture.stdout});
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(8000)});
  const [hwnd,...controls]=line.split(',').map(Number);
  assert.equal(controls.length,3);
  const native=focusTracker();
  if (native.capture()===fixture.pid) {
    assert.equal(await native.selection(),'项目');
    console.log('Foreground capture PASS: native focus and process ownership');
  } else {
    console.log('Foreground capture skipped: test window was not focused');
  }
  for (const child of controls) {
    const tracker=focusTracker({current:()=>hwnd,focusedChild:()=>child,
      owner:()=>fixture.pid,belongs:()=>true});
    tracker.capture();
    if (child===controls[0]) assert.equal(await tracker.selection(),'项目');
    else await assert.rejects(tracker.selection());
  }
  console.log('Windows UI Automation PASS: exact Unicode selection; empty and protected controls rejected');
} finally {
  fixture.kill();
}
