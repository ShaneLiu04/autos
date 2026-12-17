import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

function windows() {
  if (process.platform !== 'win32') return null;
  const user = createRequire(import.meta.url)('koffi').load('user32.dll');
  const getOwner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)');
  const info=user.func('int __stdcall GetGUIThreadInfo(uint32_t, void *)');
  const isChild=user.func('int __stdcall IsChild(uintptr_t, uintptr_t)');
  const pointerSize=process.arch==='ia32'?4:8;
  return {
    current:user.func('uintptr_t __stdcall GetForegroundWindow()'),
    activate:user.func('int __stdcall SetForegroundWindow(uintptr_t)'),
    focusedChild() {
      // GUITHREADINFO: two DWORDs, six handles and one RECT. No window text.
      const data=Buffer.alloc(8+6*pointerSize+16);
      data.writeUInt32LE(data.length);
      if (!info(0,data)) return null;
      return pointerSize===8?Number(data.readBigUInt64LE(16)):data.readUInt32LE(12);
    },
    belongs:(parent,child)=>!!isChild(parent,child),
    owner(hwnd) {
      const pid = [0];
      return getOwner(hwnd,pid) ? pid[0] : 0;
    }
  };
}

function selectedText({child,pid},signal) {
  const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script=fileURLToPath(new URL('./selection.ps1',import.meta.url));
  return new Promise((resolve,reject)=>{
    execFile(shell,['-NoProfile','-NonInteractive','-File',script,String(child),String(pid)],
      {signal,windowsHide:true,timeout:4500,maxBuffer:192*1024},(error,stdout)=>{
        if (error) return reject(Object.assign(new Error('未能读取选区，请手动粘贴'),{code:error.code}));
        resolve(Buffer.from(stdout.trim(),'base64').toString('utf8'));
      });
  });
}

export function focusTracker(api = windows(),reader=selectedText,clock=()=>performance.now()) {
  let target,pending;
  function cancelSelection() {
    pending?.abort();
    pending=null;
  }
  function valid(saved) {
    return saved && saved===target && saved.child && clock()-saved.at<=30000 &&
      api.owner(saved.hwnd)===saved.pid && api.owner(saved.child)===saved.pid &&
      api.belongs(saved.hwnd,saved.child);
  }
  return {
    capture() {
      cancelSelection();
      const hwnd = api?.current();
      const pid = hwnd && api.owner(hwnd);
      target = pid && pid !== process.pid ? {hwnd,pid,child:api.focusedChild?.(),at:clock()} : null;
      return target?.pid;
    },
    cancelSelection,
    async selection() {
      const saved=target;
      if (!valid(saved) || saved.used) throw new Error('请选中文字后重新唤起面板，或手动粘贴');
      saved.used=true;
      const turn=pending=new AbortController();
      try {
        const text=await reader(saved,turn.signal);
        if (turn.signal.aborted || !valid(saved)) throw new Error('窗口已变化，请重新唤起');
        if (typeof text!=='string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text)>131072)
          throw new Error('没有可用选区，请手动粘贴');
        return text;
      } finally {
        if (pending===turn) pending=null;
      }
    },
    restore() {
      cancelSelection();
      const saved = target;
      target = null;
      if (saved && api.owner(saved.hwnd) === saved.pid) api.activate(saved.hwnd);
    }
  };
}
