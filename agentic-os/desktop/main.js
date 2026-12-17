// Window lifecycle adapted from desktop/src/main/index.ts (9d1c11d).
// Copyright (c) 2025-2026 ShaneLiu04 and the original desktop contributors. See ../../NOTICE.
import {app, BrowserWindow, dialog, globalShortcut, ipcMain, screen} from 'electron';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DesktopContext, bindShortcut} from './context.js';
import {focusTracker} from './focus.js';
import {mediaIntent} from '../server/media.js';
import {VoiceSession,voiceReady} from './voice.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
const page = path.join(directory,'panel.html');
const context = new DesktopContext();
const voice = new VoiceSession();
const focus = focusTracker();
let mainWindow;
const serviceWindows = new Map();
let shortcut;
let choosing = false;
let generation = 0;
const diagnostic = event => {
  if (process.argv.includes('--trace-actions')) console.log(`AUTOS:${event}`);
};

function clear() {
  generation++;
  focus.cancelSelection();
  voice.cancel();
  context.clear();
}

function showPanel() {
  if (!mainWindow || choosing) return;
  if (!mainWindow.isFocused()) focus.capture();
  const {workArea} = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [width,height] = mainWindow.getSize();
  mainWindow.setPosition(Math.round(workArea.x+(workArea.width-width)/2),
    Math.round(workArea.y+(workArea.height-height)/2));
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('activate-panel', shortcut);
  diagnostic(`shown:${shortcut}`);
}

function hidePanel() {
  if (choosing) return;
  clear();
  mainWindow.webContents.send('clear-panel');
  focus.restore();
  mainWindow.hide();
  diagnostic('hidden');
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, value) => {
    if (event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(page).href || !mainWindow.isVisible() || choosing) {
      diagnostic(`rejected:${channel}`);
      return {error:'当前窗口不可用'};
    }
    try {
      return {value:await handler(value)};
    } catch (err) {
      diagnostic(`error:${channel}:${err.code || err.name}`);
      return {error:channel.startsWith('choose-') && err.code ? '读取失败，请选择可访问的 UTF-8 文本。' : err.message};
    }
  });
}

async function choose(pair=false) {
  clear();
  const current = generation;
  choosing = true;
  try {
    const files=[];
    const steps=pair?['1/2 · 选择基线报告（旧版）','2/2 · 选择当前报告（新版）']:['选择本次只读文件'];
    for (const step of steps) {
      const selection = await dialog.showOpenDialog(mainWindow, {
        title:`AutOS · ${step}`,
        properties:['openFile','dontAddToRecent'],
        filters:[{name:'Markdown / UTF-8 文本',extensions:['md','txt']}],
      });
      if (current !== generation || selection.canceled || selection.filePaths.length!==1) {
        diagnostic('cancelled');
        return null;
      }
      files.push(selection.filePaths[0]);
    }
    const name = pair?context.selectPair(...files):context.select(files[0]);
    diagnostic('authorized');
    return {name,commands:context.commands()};
  } finally {
    choosing = false;
  }
}

// Only transfer explicit intent text. Panel preload and local file grants stay isolated.
async function openService(kind, intent='') {
  const canvas = kind==='canvas' || kind==='media';
  const port=process.argv.includes('--system')?7667:{tasks:7663,canvas:7664,media:7665,studio:7666}[kind];
  const origin=`http://127.0.0.1:${port}`;
  const url = origin+(kind==='studio'?'/studio.html':canvas?'/canvas.html':'/tasks.html');
  if (typeof intent!=='string' || intent.length>240) throw new Error('意图过长');
  let window = serviceWindows.get(kind);
  const fresh = !window;
  if (fresh) {
    window = new BrowserWindow({
      width:1220,height:810,show:false,title:canvas?'AutOS · 意图画布':'AutOS · 后台任务',
      webPreferences:{partition:`autos-${port}`,sandbox:true,contextIsolation:true,nodeIntegration:false}
    });
    serviceWindows.set(kind,window);
    window.removeMenu();
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',(event,url)=>{
      if (new URL(url).origin!==origin) event.preventDefault();
    });
    window.on('closed',()=>serviceWindows.delete(kind));
  }
  if (fresh || intent) {
    try {
      await window.loadURL(url+(intent?'#'+new URLSearchParams({intent}):''));
    } catch {
      if (!window.isDestroyed()) window.destroy();
      throw new Error(`请先启动服务：npm run ${port===7667?'system':kind}`);
    }
  }
  clear();
  mainWindow.webContents.send('clear-panel');
  mainWindow.hide();
  window.show();
  window.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width:850, height:518, show:false, frame:false, resizable:false,
    title:'AutOS · 智行 OS', alwaysOnTop:true, backgroundColor:'#f5f8fc',
    webPreferences:{
      preload:path.join(directory,'preload.cjs'),
      contextIsolation:true, nodeIntegration:false, sandbox:true,
      partition:'autos-intent', devTools:false
    }
  });
  const contents = mainWindow.webContents;
  if (process.argv.includes('--trace-actions')) {
    contents.on('preload-error', (_e, _file, error) => console.error(error.message));
    contents.on('console-message', details => {
      if (details.level === 'error') console.error(details.message);
    });
  }
  contents.setWindowOpenHandler(() => ({action:'deny'}));
  contents.on('will-navigate', e => e.preventDefault());
  contents.on('did-start-loading', clear);
  contents.session.setPermissionRequestHandler((wc,permission,reply,details) => {
    reply(permission==='media' && wc===contents && !choosing && mainWindow?.isFocused() &&
      contents.getURL()===pathToFileURL(page).href && details.isMainFrame &&
      voice.permit(details.mediaTypes));
  });
  mainWindow.on('blur',()=>{
    focus.cancelSelection();
    voice.cancel();
    if (!contents.isDestroyed()) contents.send('voice-reset');
  });
  contents.on('render-process-gone', () => app.quit());
  mainWindow.on('closed', () => { mainWindow = null; app.quit(); });
  mainWindow.removeMenu();
  handle('choose-file', () => choose());
  handle('choose-pair', () => choose(true));
  handle('read-window-selection',async()=>{
    if (!mainWindow.isFocused()) throw new Error('请先返回面板');
    const text=await focus.selection();
    if (!mainWindow.isFocused()) throw new Error('导入已取消');
    return text;
  });
  handle('cancel-window-selection',()=>focus.cancelSelection());
  handle('use-selection',parts=>{
    clear();
    if (!mainWindow.isFocused()) throw new Error('请返回面板重新确认选区');
    const name=context.selectText(parts);
    return {name,commands:context.commands()};
  });
  handle('voice-begin',()=>{
    if (!mainWindow.isFocused() || !voiceReady()) throw new Error('请先配置本地语音模型和 Python 环境');
    return voice.begin();
  });
  handle('voice-cancel',()=>voice.cancel());
  handle('voice-finish',({id,bytes})=>voice.finish(id,bytes));
  handle('forget-file', () => { clear(); diagnostic('revoked'); });
  handle('hide-panel', hidePanel);
  handle('open-tasks',()=>openService('tasks'));
  handle('open-canvas',intent=>/^(?:打开创作室|咔哒一下|找回草稿|继续写作|open studio|resume writing)$/i.test(intent)
    ? openService('studio') : openService(mediaIntent(intent)?'media':'canvas',intent));
  handle('quit-panel', () => app.quit());
  handle('run-intent', async input => {
    voice.cancel();
    const result = await context.run(input);
    diagnostic(result.level);
    return result;
  });
  shortcut = bindShortcut(globalShortcut,process.env.AUTOS_HOTKEY,showPanel);
  contents.on('did-finish-load', () => {
    if (!shortcut || !process.argv.includes('--background') || mainWindow.isVisible()) showPanel();
    diagnostic(`ready:${shortcut}`);
  });
  mainWindow.loadFile(page);
}

app.setName('AutOS');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance',showPanel);
  app.whenReady().then(createWindow);
  app.on('activate',showPanel);
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    clear();
    globalShortcut.unregisterAll();
  });
}
