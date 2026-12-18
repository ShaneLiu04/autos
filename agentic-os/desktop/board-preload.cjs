const {contextBridge,ipcRenderer}=require('electron');

const port=process.argv.find(s=>s.startsWith('--autos-board-port='))?.split('=')[1];
if (process.isMainFrame && location.href===`http://127.0.0.1:${port}/board.html`) {
  contextBridge.exposeInMainWorld('boardInbox',{
    receive:callback=>ipcRenderer.once('board-draft',(_event,text)=>callback(text))
  });
}
