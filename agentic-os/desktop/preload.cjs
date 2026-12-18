const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('autos', {
  choose: () => ipcRenderer.invoke('choose-file'),
  choosePair: () => ipcRenderer.invoke('choose-pair'),
  image:()=>ipcRenderer.invoke('choose-image'),
  matchImage:text=>ipcRenderer.invoke('match-image',text),
  useSelection: parts => ipcRenderer.invoke('use-selection',parts),
  boardDraft: process.argv.includes('--autos-board')?text=>ipcRenderer.invoke('board-draft',text):undefined,
  cancelBoardDraft: ()=>ipcRenderer.invoke('cancel-board-draft'),
  readWindowSelection: process.platform==='win32'
    ? ()=>ipcRenderer.invoke('read-window-selection'):undefined,
  cancelWindowSelection: ()=>ipcRenderer.invoke('cancel-window-selection'),
  beginVoice: () => ipcRenderer.invoke('voice-begin'),
  previewVoice: process.argv.includes('--autos-preview')?(id,bytes)=>ipcRenderer.invoke('voice-preview',{id,bytes}):undefined,
  cancelVoice: () => ipcRenderer.invoke('voice-cancel'),
  finishVoice: (id,bytes) => ipcRenderer.invoke('voice-finish',{id,bytes}),
  onVoiceReset: fn => ipcRenderer.on('voice-reset',()=>fn()),
  clear: () => ipcRenderer.invoke('forget-file'),
  run: text => ipcRenderer.invoke('run-intent', text),
  hide: () => ipcRenderer.invoke('hide-panel'),
  tasks: () => ipcRenderer.invoke('open-tasks'),
  onGoals:process.argv.includes('--autos-board')?fn=>ipcRenderer.on('goal-inbox',(_e,count,discoveries)=>fn(count,discoveries)):undefined,
  canvas: intent => ipcRenderer.invoke('open-canvas',intent),
  quit: () => ipcRenderer.invoke('quit-panel'),
  onShow: fn => ipcRenderer.on('activate-panel', (_event, key) => fn(key)),
  onClear: fn => ipcRenderer.on('clear-panel', () => fn())
});
