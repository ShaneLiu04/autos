import {createRequire} from 'node:module';

function windows() {
  if (process.platform !== 'win32') return null;
  const user = createRequire(import.meta.url)('koffi').load('user32.dll');
  const getOwner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)');
  return {
    current:user.func('uintptr_t __stdcall GetForegroundWindow()'),
    activate:user.func('int __stdcall SetForegroundWindow(uintptr_t)'),
    owner(hwnd) {
      const pid = [0];
      return getOwner(hwnd,pid) ? pid[0] : 0;
    }
  };
}

export function focusTracker(api = windows()) {
  let target;
  return {
    capture() {
      const hwnd = api?.current();
      const pid = hwnd && api.owner(hwnd);
      target = pid && pid !== process.pid ? {hwnd,pid} : null;
    },
    restore() {
      const saved = target;
      target = null;
      if (saved && api.owner(saved.hwnd) === saved.pid) api.activate(saved.hwnd);
    }
  };
}
