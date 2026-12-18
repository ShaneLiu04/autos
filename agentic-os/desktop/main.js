// Window lifecycle adapted from desktop/src/main/index.ts (9d1c11d).
// Copyright (c) 2025-2026 ShaneLiu04 and the original desktop contributors. See ../../NOTICE.
import {app, BrowserWindow, dialog, globalShortcut, ipcMain, screen,session,Notification} from 'electron';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DesktopContext, bindShortcut} from './context.js';
import {focusTracker} from './focus.js';
import {mediaIntent} from '../server/media.js';
import {VoiceSession,voiceReady} from './voice.js';
import {isGoal} from '../public/goal-intent.js';
import {nativeWindow,startNative} from './native.js';
import {VisualTurn} from './visual-turn.js';
import {randomUUID} from 'node:crypto';

const directory = path.dirname(fileURLToPath(import.meta.url));
const native=process.argv.includes('--native') && process.argv.includes('--system');
let systemPort=Number(process.env.AUTOS_SYSTEM_PORT || 7667);
let connected=!native;
if (!Number.isInteger(systemPort)||systemPort<1||systemPort>65535) throw new Error('Invalid AUTOS_SYSTEM_PORT');
const page = path.join(directory,'panel.html');
const context = new DesktopContext();
const voice = new VoiceSession();
const visual=new VisualTurn();
let voiceLease;
function cancelVoice() {
  voice.cancel();
  const lease=voiceLease;
  voiceLease=null;
  if (lease) void lease.ready.then(()=>voicePriority(lease.id,false));
}
const focus = focusTracker();
let mainWindow;
const serviceWindows = new Map();
let shortcut;
let choosing = false;
let generation = 0;
let transfer;
function cancelTransfer() {
  if (transfer && !transfer.isDestroyed()) transfer.destroy();
  transfer=null;
}
const diagnostic = event => {
  if (process.argv.includes('--trace-actions')) console.log(`AUTOS:${event}`);
};

function clear() {
  generation++;
  cancelTransfer();
  focus.cancelSelection();
  cancelVoice();
  visual.clear();
  context.clear();
}

function showPanel() {
  if (!mainWindow || choosing || !connected) return;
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

async function choose(pair=false,image=false) {
  clear();
  const current = generation;
  choosing = true;
  try {
    const files=[];
    const steps=image?['选择本次只读图片']:pair?['1/2 · 选择基线报告（旧版）','2/2 · 选择当前报告（新版）']:['选择本次只读文件'];
    for (const step of steps) {
      const selection = await dialog.showOpenDialog(mainWindow, {
        title:`AutOS · ${step}`,
        properties:['openFile','dontAddToRecent'],
        filters:image?[{name:'JPEG / PNG',extensions:['jpg','jpeg','png']}]:[{name:'Markdown / UTF-8 文本',extensions:['md','txt']}],
      });
      if (current !== generation || selection.canceled || selection.filePaths.length!==1) {
        diagnostic('cancelled');
        return null;
      }
      files.push(selection.filePaths[0]);
    }
    if (image) return visual.select(files[0]);
    const name = pair?context.selectPair(...files):context.select(files[0]);
    diagnostic('authorized');
    return {name,commands:context.commands()};
  } finally {
    choosing = false;
  }
}

// The native HUD receives counts, never evidence, raw values or draft content.
function observeInbox(contents) {
  const client=session.fromPartition(`autos-${systemPort}`);
  let last,discovery,reading=false,notice,discoveryNotice;
  async function poll() {
    if (reading||contents.isDestroyed()) return;
    reading=true;
    try {
      const get=()=>client.fetch(`http://127.0.0.1:${systemPort}/api/goals/summary`,{
        cache:'no-store',credentials:'include',redirect:'error',signal:AbortSignal.timeout(3000)});
      let response=await get();
      if (response.status===401) response=await get();
      if (!response.ok || response.headers.get('x-autos-profile')!=='autos_system') throw new Error();
      const {pending,signal,discoveries,discoverySignal}=await response.json();
      if (contents.isDestroyed()) return;
      contents.send('goal-inbox',Number.isInteger(pending)?pending:0,Number.isInteger(discoveries)?discoveries:0);
      if (discoverySignal!==discovery) {
        discovery=discoverySignal;
        discoveryNotice?.close();
        if (discoverySignal && Notification.isSupported()) {
          discoveryNotice=new Notification({title:'AutOS · 主动发现',body:'授权资料中出现新片段，点击核对。',silent:true});
          discoveryNotice.on('click',()=>openService('activity').catch(showPanel));
          discoveryNotice.show();
        }
      }
      if (signal!==last) {
        last=signal;
        notice?.close();
        if (signal && Notification.isSupported()) {
          notice=new Notification({title:'AutOS · 持续意图',body:'新的复核草稿已准备好，点击查看。',silent:true});
          notice.on('click',()=>openService('goals').catch(showPanel));
          notice.show();
        }
      }
    } catch {
      if (!contents.isDestroyed()) contents.send('goal-inbox',0,0);
    } finally {reading=false;}
  }
  const timer=setInterval(poll,4000);
  contents.on('did-finish-load',poll);
  contents.once('destroyed',()=>{clearInterval(timer);notice?.close();discoveryNotice?.close();});
}

// Best-effort scheduling hint. Audio and transcription stay in the native process.
async function voicePriority(id,active,task='voice') {
  if (!process.argv.includes('--system')) return;
  const client=session.fromPartition(`autos-${systemPort}`);
  const url=`http://127.0.0.1:${systemPort}/api/activity`;
  try {
    const [csrf]=await client.cookies.get({url,name:'autos_system_csrf'});
    if (!csrf) return;
    await client.fetch(url,{method:'POST',credentials:'include',redirect:'error',signal:AbortSignal.timeout(1200),
      headers:{'content-type':'application/json','x-matrix-csrf':csrf.value},
      body:JSON.stringify({action:'voice',id,active,task})});
  } catch { /* Dictation works even with the workspace service offline. */ }
}
const activityIntent=text=>/^(?:主动发现|算力调度|打开主动发现|open activity|订阅画面[：:]|发现画面[：:])/i.test(text.trim());
function destination(text) {
  if (!process.argv.includes('--system')) return;
  if (/^(?:能力中心|extensions|open extensions|运行能力[：:]|run extension:)/i.test(text)) return 'extensions';
  if (/^(工作画布|打开工作画布|open work board|work board)[。.!！]?$/i.test(text)) return 'board';
  if (/^(证据与时间|决策时间线|evidence history)[。.!！]?$/i.test(text)) return 'history';
  if (/^(统一桌面|打开桌面|home|open desktop)[。.!！]?$/i.test(text)) return 'home';
  if (/^(控制中心|设置|settings)[。.!！]?$/i.test(text)) return 'control';
}

// Only transfer explicit intent text. Panel preload and local file grants stay isolated.
async function openService(kind, intent='',restorePath) {
  if (!connected) throw new Error('本地服务恢复中');
  if (['goals','activity'].includes(kind) && !process.argv.includes('--system')) throw new Error('需要统一模式 desktop -- --system');
  const canvas = kind==='canvas' || kind==='media';
  const port=process.argv.includes('--system')?systemPort:{tasks:7663,canvas:7664,media:7665,studio:7666}[kind];
  const origin=`http://127.0.0.1:${port}`;
  const route=restorePath || (kind==='home'?'/':canvas?'/canvas.html':`/${kind}.html`);
  const url=origin+route;
  if (typeof intent!=='string' || intent.length>240) throw new Error('意图过长');
  const key=native?'workspace':kind;
  let window = serviceWindows.get(key);
  const fresh = !window;
  if (fresh) {
    window = native?nativeWindow(origin):new BrowserWindow({
      width:1220,height:810,show:false,title:canvas?'AutOS · 意图画布':'AutOS · 后台任务',
      webPreferences:{partition:`autos-${port}`,sandbox:true,contextIsolation:true,nodeIntegration:false}
    });
    serviceWindows.set(key,window);
    window.removeMenu();
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',(event,url)=>{
      if (new URL(url).origin!==origin) event.preventDefault();
    });
    window.on('closed',()=>serviceWindows.delete(key));
  }
  if (fresh || intent || window.webContents.getURL().split('#')[0]!==url) {
    try {
      await window.loadURL(url+(intent?'#'+new URLSearchParams({intent}):''));
    } catch {
      if (!window.isDestroyed()) window.destroy();
      throw new Error(`请先启动服务：npm run ${process.argv.includes('--system')?'system':kind}`);
    }
  }
  clear();
  mainWindow.webContents.send('clear-panel');
  mainWindow.hide();
  window.show();
  window.focus();
}

// A separate draft window prevents a handoff from replacing another unsaved edit.
async function sendDraft(text) {
  if (!process.argv.includes('--system') || !mainWindow.isFocused() || typeof text!=='string' ||
      !text.trim() || text.length>4000 || !text.isWellFormed() || text.includes('\0'))
    throw new Error('请在统一模式下选择不超过 4000 字的文本');
  cancelTransfer();
  const url=`http://127.0.0.1:${systemPort}/board.html`;
  const win=transfer=new BrowserWindow({width:1160,height:800,show:false,
    webPreferences:{partition:`autos-${systemPort}`,sandbox:true,contextIsolation:true,nodeIntegration:false,
      additionalArguments:[`--autos-board-port=${systemPort}`],
      preload:path.join(directory,'board-preload.cjs')}});
  win.removeMenu();
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',(event,next)=>{
    if (new URL(next).origin!==new URL(url).origin) event.preventDefault();
  });
  wc.on('will-redirect',event=>event.preventDefault());
  try {
    await win.loadURL(url);
    if (win!==transfer || wc.getURL()!==url || !mainWindow.isFocused() ||
        !await wc.executeJavaScript('document.documentElement.dataset.autosBoard==="ready"'))
      throw new Error();
    if (win!==transfer || wc.getURL()!==url || !mainWindow.isFocused()) throw new Error();
    wc.send('board-draft',text);
    transfer=null;
    clear();
    mainWindow.webContents.send('clear-panel');
    mainWindow.hide();
    win.show();
    win.focus();
  } catch {
    if (win===transfer) cancelTransfer();
    throw new Error(`画布未就绪，请确认新版统一服务已在 ${systemPort} 端口启动`);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width:850, height:518, show:false, frame:false, resizable:false,
    title:'AutOS · 智行 OS', alwaysOnTop:true, backgroundColor:'#f5f8fc',
    webPreferences:{
      preload:path.join(directory,'preload.cjs'),
      contextIsolation:true, nodeIntegration:false, sandbox:true,
      partition:'autos-intent', devTools:false,
      additionalArguments:[...(process.argv.includes('--system')?['--autos-board']:[]),
        ...(native||process.argv.includes('--interim')?['--autos-preview']:[])]
    }
  });
  const contents = mainWindow.webContents;
  if (process.argv.includes('--system')) observeInbox(contents);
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
    cancelTransfer();
    focus.cancelSelection();
    cancelVoice();
    if (!contents.isDestroyed()) contents.send('voice-reset');
  });
  contents.on('render-process-gone', () => app.quit());
  mainWindow.on('closed', () => { mainWindow = null; app.quit(); });
  mainWindow.removeMenu();
  handle('choose-file', () => choose());
  handle('choose-pair', () => choose(true));
  handle('choose-image',()=>choose(false,true));
  handle('match-image',async text=>{
    if (!visual.active) throw new Error('图片授权已失效');
    const id=randomUUID();
    const token=generation;
    await voicePriority(id,true,'vision');
    try {
      if (generation!==token) throw new Error('图片授权已失效');
      return await visual.ask(text);
    } finally {void voicePriority(id,false,'vision');}
  });
  handle('board-draft',sendDraft);
  handle('cancel-board-draft',cancelTransfer);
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
    cancelVoice();
    const id=voice.begin();
    voiceLease={id,ready:voicePriority(id,true)};
    return id;
  });
  handle('voice-cancel',cancelVoice);
  handle('voice-preview',async({id,bytes})=>{
    const lease=voiceLease;
    if (!lease || lease.id!==id) return '';
    await lease.ready;
    return voice.preview(id,bytes);
  });
  handle('voice-finish',async({id,bytes})=>{
    const lease=voiceLease;
    if (!lease || lease.id!==id) throw new Error('录音已取消');
    await lease.ready;
    try {return await voice.finish(id,bytes);}
    finally {if (voiceLease===lease) cancelVoice();}
  });
  handle('forget-file', () => { clear(); diagnostic('revoked'); });
  handle('hide-panel', hidePanel);
  handle('open-tasks',()=>openService('tasks'));
  handle('open-canvas',intent=>destination(intent)?openService(destination(intent),intent):activityIntent(intent)?openService('activity',intent):isGoal(intent)?openService('goals',intent):/^(?:打开创作室|咔哒一下|找回草稿|继续写作|open studio|resume writing)$/i.test(intent)
    ? openService('studio') : openService(mediaIntent(intent)?'media':'canvas',intent));
  handle('quit-panel', () => app.quit());
  handle('run-intent', async input => {
    cancelVoice();
    const target=typeof input==='string' && destination(input.trim());
    if (target) {
      await openService(target,target==='extensions'?input.trim():'');
      return {cleared:true,summary:'已切换工作空间'};
    }
    if (typeof input==='string' && activityIntent(input)) {
      await openService('activity',input);
      return {cleared:true,summary:'已切换到主动发现'};
    }
    if (typeof input==='string' && isGoal(input)) {
      await openService('goals',input);
      return {cleared:true,summary:'已切换到持续意图'};
    }
    const result = await context.run(input);
    diagnostic(result.level);
    return result;
  });
  shortcut = bindShortcut(globalShortcut,process.env.AUTOS_HOTKEY,showPanel);
  contents.on('did-finish-load', () => {
    if (!native && (!shortcut || !process.argv.includes('--background') || mainWindow.isVisible())) showPanel();
    diagnostic(`ready:${shortcut}`);
  });
  mainWindow.loadFile(page);
}

app.setName('AutOS');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance',showPanel);
  app.whenReady().then(()=>{
    if (!native) return createWindow();
    startNative(async(port,route)=>{
      systemPort=port;
      connected=true;
      if (!mainWindow) createWindow();
      await openService('home','',route);
    },showPanel,()=>{
      connected=false;
      clear();
      mainWindow?.hide();
    });
  });
  app.on('activate',showPanel);
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    clear();
    globalShortcut.unregisterAll();
  });
}
