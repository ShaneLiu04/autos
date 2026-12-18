import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Kernel } from './kernel.js';
import { Workspace, WorkspaceError } from './workspace.js';
import { TaskQueue } from './tasks.js';
import { Canvas } from './canvas.js';
import { MediaRuntime, streamMedia } from './media.js';
import { createBrief } from './brief.js';
import { Studio } from './studio.js';
import { ControlCenter } from './control.js';
import { WorkBoard } from './board.js';
import { DecisionHistory } from './history.js';
import { GoalRuntime } from './goals.js';
import { Compute } from './compute.js';
import { Activity } from './activity.js';
import { Extensions } from './extensions.js';
import { seedWorkspace } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

export function createAppServer({ workspaceDir, dataDir, llmOptions, demo, isolated = false, craft = false, desktop=false,
  system = false, studio = false, media = studio || system, canvas = media || system, exportDir, webUrls, webFetch } = {}) {
  const demoMode = demo ?? (process.env.AGENTICOS_SEED_DEMO === '1' || process.argv.includes('--demo'));
  // Product startup never writes demo fixtures into a real workspace.
  // Demo mode is explicit (--demo / AGENTICOS_SEED_DEMO=1) and uses an isolated demo/ namespace.
  const workspace = workspaceDir || process.env.AGENTICOS_WORKSPACE || path.join(ROOT, demoMode ? 'demo/workspace' : 'workspace');
  const data = dataDir || process.env.AGENTICOS_DATA || path.join(ROOT, demoMode ? 'demo/data' : 'data');
  const dbPath = (!isolated && process.env.AGENTICOS_DB) || (data === ':memory:' ? ':memory:' : path.join(data, 'cognitive.db'));
  if (demoMode) seedWorkspace(workspace);
  if (data !== ':memory:') fs.mkdirSync(data, { recursive: true });
  const kernel = new Kernel({ workspaceDir: workspace, dbPath, llmOptions, demo: demoMode });
  // The canvas owns its index: do not let the legacy scanner duplicate excluded content.
  if (canvas) fs.mkdirSync(workspace,{recursive:true});
  else kernel.init();
  const space = canvas ? new Canvas(kernel,{media:media?new MediaRuntime():null,webUrls,webFetch,
    clock:isolated?()=>new Date('2026-12-16T12:00:00Z'):undefined}) : null;
  const editor = space ? new Studio(space) : null;
  const control = space ? new ControlCenter(space,editor,{directory:exportDir,dataDir:data}) : null;
  const revisions = new Workspace(kernel,system?space:null);
  const tasks = craft ? new TaskQueue(revisions,data) : null;
  const board=system?new WorkBoard(space,tasks):null;
  const history=board?new DecisionHistory(board):null;
  if (board) {
    space.extensions=new Extensions(board);
    space.goals=new GoalRuntime(board,history);
    space.compute=new Compute();
    if (space.media) space.media.compute=space.compute;
    space.compute.reclaim=()=>{
      const reclaimed=space.media?.reclaim();
      if (!editor.writer.stats().busy) void editor.writer.clear();
      return reclaimed;
    };
    space.activity=new Activity(board,Date.now,editor.writer);
  }
  kernel.db
    .prepare("INSERT INTO meta(key,value) VALUES('demo_mode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(demoMode ? '1' : '0');

  // Local single-user identity + per-process session/CSRF tokens.
  // Honest scope: this is a local trust boundary (same-host processes can still talk to loopback);
  // it blocks cross-site/CSRF and anonymous remote API calls, not OS-level multi-user isolation.
  let sessionToken = crypto.randomBytes(32).toString('hex');
  let csrfToken = crypto.randomBytes(32).toString('hex');
  const authEnabled = !!space || process.env.AGENTICOS_AUTH !== '0';
  const actor = (() => {
    try {
      return `${os.userInfo().username || 'local-owner'}@${os.hostname()}`;
    } catch {
      return 'local-owner';
    }
  })();

  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
      );
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);

      const origCookies = parseCookies(req.headers.cookie || '');
      const setCookies = [];
      // Re-issue cookies whenever missing OR stale (e.g. after server restart), so browsers self-heal.
      const profile = system?'autos_system':studio?'autos_studio':media?'autos_media':canvas?'autos_canvas':'matrix';
      const sessionName = profile+'_session';
      const csrfName = profile+'_csrf';
      res.setHeader('X-Autos-Profile',profile);
      if (origCookies[sessionName] !== sessionToken) {
        setCookies.push(`${sessionName}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200`);
      }
      if (origCookies[csrfName] !== csrfToken) {
        setCookies.push(`${csrfName}=${csrfToken}; Path=/; SameSite=Strict; Max-Age=43200`);
      }
      if (setCookies.length) res.setHeader('Set-Cookie', setCookies);

      if (pathname.startsWith('/api/') && authEnabled) {
        const headerToken = String(req.headers['x-matrix-token'] || '').replace(/^Bearer\s+/i, '') ||
          String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        const sessionOk = origCookies[sessionName] === sessionToken || headerToken === sessionToken;
        if (!sessionOk) {
          return sendJson(res, 401, { error: '认证失败：缺少本地会话凭证（先访问一次首页获取会话 Cookie）', code: 'EAUTH' });
        }
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
          const csrf = String(req.headers['x-matrix-csrf'] || '');
          if (!csrf || csrf !== origCookies[csrfName] || csrf !== csrfToken) {
            return sendJson(res, 403, { error: 'CSRF 校验失败：缺少或错误的 x-matrix-csrf', code: 'ECSRF' });
          }
        }
      }

      if (system && pathname==='/api/system' && req.method==='GET') {
        const snapshot=await space.state();
        const allowed=new Set(revisions.files());
        const jobs=tasks?.list().filter(j=>allowed.has(j.file)) || [];
        return sendJson(res,200,{ready:!!snapshot.version,craft:!!tasks,writer:editor.writer.name,goals:space.goals.snapshot(true),
          discoveries:space.activity.pending().length,
          projects:snapshot.projects,extensions:space.extensions.commands(),extensionNotices:space.extensions.notices(),
          indexed:snapshot.stats.indexed,media:snapshot.media,folders:snapshot.folders.length,
          pending:jobs.filter(j=>j.state==='waiting').length,drafts:editor.library().drafts.length,
          exports:control.exports.permission().granted,view:snapshot.surface?.title || null});
      }
      const travel=system && ['/api/tasks','/api/workspace'].includes(pathname);
      if (space && pathname.startsWith('/api/') && !travel) {
        try {
          if (system && pathname==='/api/extensions') {
            if (!['GET','POST'].includes(req.method)) return sendJson(res,405,{error:'Use GET or POST'});
            return sendJson(res,200,await space.extensions.request(req.method==='POST'?(await readBody(req)??{}):undefined));
          }
          if (system && pathname==='/api/goals/summary' && req.method==='GET') {
            const discoveries=space.activity.pending();
            const notices=discoveries.filter(item=>item.notify).map(item=>item.id);
            return sendJson(res,200,{...space.goals.snapshot(true),discoveries:discoveries.length,
              discoverySignal:notices.length?crypto.createHash('sha256').update(notices.join(':')).digest('hex'):null});
          }
          if (system && pathname==='/api/activity') {
            if (!['GET','POST'].includes(req.method)) return sendJson(res,405,{error:'Use GET or POST'});
            const command=req.method==='POST'?(await readBody(req)??{}):undefined;
            if (command?.action==='voice') {
              space.compute.voice(command.id,command.active,command.task);
              return sendJson(res,200,{ok:true});
            }
            return sendJson(res,200,await space.activity.request(command));
          }
          if (system && pathname==='/api/goals') {
            if (!['GET','POST'].includes(req.method)) return sendJson(res,405,{error:'Use GET or POST'});
            return sendJson(res,200,await space.goals.request(req.method==='POST'?(await readBody(req)??{}):undefined));
          }
          if (history && pathname==='/api/history') {
            if (!['GET','POST'].includes(req.method)) return sendJson(res,405,{error:'Use GET or POST'});
            const body=req.method==='POST'?(await readBody(req)??{}):undefined;
            return sendJson(res,200,await history.request(body,Object.fromEntries(url.searchParams)));
          }
          if (board && pathname==='/api/board') {
            if (req.method==='GET') return sendJson(res,200,await board.request());
            if (req.method==='POST') return sendJson(res,200,await board.request(await readBody(req) ?? {}));
            return sendJson(res,405,{error:'Use GET or POST'});
          }
          if (pathname==='/api/control') {
            if (req.method==='GET') return sendJson(res,200,await control.state());
            if (req.method!=='POST') return sendJson(res,405,{error:'Use GET or POST'});
            const input=await readBody(req) ?? {};
            const result=await control.command(input);
            if (input.action==='audit') {
              res.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8',
                'content-disposition':'attachment; filename="autos-export-ledger.jsonl"','cache-control':'no-store'});
              return res.end(result);
            }
            return sendJson(res,200,result);
          }
          if (pathname==='/api/studio') {
            if (req.method==='GET') return sendJson(res,200,editor.library());
            if (req.method==='POST') {
              const command=await readBody(req) ?? {};
              if (command.action==='propose') {
                res.once('close',()=>{
                  if (!res.writableEnded) void editor.command({action:'cancel',requestId:command.requestId});
                });
              }
              const run=()=>editor.command(command);
              return sendJson(res,200,await (system && command.action==='propose'
                ?space.compute.interactive('writing',run):run()));
            }
          }
          if (pathname==='/api/studio/export' && req.method==='POST') {
            const command=await readBody(req) ?? {};
            const file=await editor.export(command);
            res.writeHead(200,{
              'content-type':command.format==='md'?'text/markdown; charset=utf-8':
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'content-disposition':`attachment; filename="AutOS.${command.format}"`,
              'cache-control':'no-store'
            });
            return res.end(file);
          }
          if (media && pathname==='/api/canvas/media' && ['GET','HEAD'].includes(req.method)) {
            return streamMedia(req,res,space.mediaFile(Object.fromEntries(url.searchParams)));
          }
          if (pathname==='/api/canvas/brief' && req.method==='POST') {
            const {version}=await readBody(req) ?? {};
            const slideData=await space.exportSurface(version);
            const file=await createBrief(media?await space.withPosters(slideData):slideData);
            await space.exportSurface(version);
            res.writeHead(200,{
              'content-type':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              'content-disposition':'attachment; filename="AutOS.pptx"',
              'cache-control':'no-store'
            });
            return res.end(file);
          }
          if (pathname==='/api/canvas/evidence' && req.method==='GET')
            return sendJson(res,200,await space.evidence(Object.fromEntries(url.searchParams)));
          if (pathname==='/api/canvas' && req.method==='GET') return sendJson(res,200,await space.state());
          if (pathname==='/api/canvas' && req.method==='POST') {
            const command=await readBody(req) ?? {};
            const result=await space.command(command);
            if (command.action==='access')
              control.exports.record('local-source',command.allowed?'granted':'revoked',{id:command.id});
            return sendJson(res,200,result);
          }
          return sendJson(res,404,{error:'当前为隔离的内容空间'});
        } catch (err) {
          if (err instanceof WorkspaceError || ['ENOENT','EACCES'].includes(err.code))
            return sendJson(res,409,{error:err instanceof WorkspaceError?err.message:'来源已失效'});
          throw err;
        }
      }
      if (pathname === '/api/tasks') {
        if (!tasks) return sendJson(res,503,{error:'此服务未启用 Java runtime，请使用 --craft 启动'});
        try {
          if (req.method==='GET') {
            const allowed=system?new Set(revisions.files()):null;
            return sendJson(res,200,{jobs:tasks.list().filter(j=>!allowed || allowed.has(j.file))});
          }
          if (req.method!=='POST') return sendJson(res,405,{error:'仅支持 GET 和 POST'});
          return sendJson(res,202,tasks.command(await readBody(req) ?? {}));
        } catch (err) {
          if (!(err instanceof WorkspaceError)) throw err;
          return sendJson(res,409,{error:err.message});
        }
      }

      if (pathname === '/api/workspace') {
        try {
          if (req.method === 'GET') {
            const files = revisions.files();
            try {
              return sendJson(res, 200, { files, view: revisions.current(), craft:!!tasks });
            } catch (err) {
              if (!(err instanceof WorkspaceError)) throw err;
              return sendJson(res, 200, { files, notice: err.message, craft:!!tasks });
            }
          }
          if (req.method !== 'POST') return sendJson(res, 405, {error:'仅支持 GET 和 POST'});
          const body = await readBody(req) ?? {};
          const view = body.action === 'open' ? revisions.open(body.file, body.refresh) : revisions.change(body);
          return sendJson(res, 200, {view});
        } catch (err) {
          if (!(err instanceof WorkspaceError)) throw err;
          return sendJson(res, ['SOURCE','STALE'].includes(err.code) ? 409 : 400,
            {error:err.message, code:err.code});
        }
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        const allowSensitiveSSE = new URL(req.url, 'http://localhost').searchParams.get('allowSensitive') === '1';
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        });
        const send = (event) => {
          if (event.sensitivity === 'private' && !allowSensitiveSSE) return;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        res.write(': connected\n\n');
        for (const ev of kernel.bus.recent(20, null, allowSensitiveSSE)) send(ev);
        const off = kernel.bus.subscribe(send);
        const keep = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => {
          off();
          clearInterval(keep);
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        return await handleApi(req, res, url, pathname, kernel, {
          actor,
          onLogout: () => {
            sessionToken = crypto.randomBytes(32).toString('hex');
            csrfToken = crypto.randomBytes(32).toString('hex');
          },
        });
      }

      // static files
      let rel = pathname === '/' ? (system?'/home.html':studio?'/studio.html':space?'/canvas.html':'/autos.html') : pathname;
      const abs = path.resolve(PUBLIC_DIR, '.' + rel);
      if (!abs.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return sendJson(res, 404, { error: 'not found' });
      res.writeHead(200, { 'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream' });
      if (system && abs.endsWith('.html')) {
        const html=fs.readFileSync(abs,'utf8');
        return res.end(html.replace(/<\/body>|<\/html>/i,
          `<link rel="stylesheet" href="/dock.css"><script type="module" src="/dock.js${desktop?'?desktop':''}"></script>$&`));
      }
      fs.createReadStream(abs).pipe(res);
      return;
    } catch (err) {
      const traceId = `err-${Date.now().toString(36)}`;
      console.error(`[agenticos] ${traceId} ${err?.stack || err?.message || err}`);
      sendJson(res, 500, { error: '内部错误，请稍后重试', code: 'E500', traceId });
    }
  });

  if (space) {
    server.once('listening',()=>space.start());
    server.once('close',()=>control.close());
    server.once('close',()=>editor.close());
    server.once('close',()=>space.close());
  }
  if (tasks) {
    const timer = setInterval(()=>{
      if (space?.restoring) return;
      try { tasks.tick(); }
      catch (error) { console.error('[AutOS] 任务对账失败',error.message); }
    },350);
    timer.unref();
    server.once('close',()=>clearInterval(timer));
  }
  return { server, kernel, space };
}

async function handleApi(req, res, url, pathname, kernel, auth = {}) {
  const method = req.method;
  const allowFrom = (body = {}) => url.searchParams.get('allowSensitive') === '1' || body?.allowSensitive === true || body?.allowSensitive === '1';
  const guardSurface = (id, allowSensitive) => {
    const surface = kernel.surface.getSurface(id);
    if (!surface) return { status: 404, body: { error: 'not found' } };
    if (surface.sensitivity === 'private' && !allowSensitive) {
      kernel.agent.audit(null, auth.actor || 'api', 'surface_access', id, false, { route: pathname, reason: 'private-surface' });
      return { status: 403, body: { error: 'forbidden: private surface requires allowSensitive=1', code: 'ESENSITIVE' } };
    }
    return null;
  };

  if (pathname === '/api/logout' && method === 'POST') {
    auth.onLogout?.();
    res.setHeader('Set-Cookie', [
      'matrix_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0',
      'matrix_csrf=; Path=/; SameSite=Strict; Max-Age=0',
    ]);
    return sendJson(res, 200, { ok: true, message: '已登出：服务端会话令牌已轮换，客户端 Cookie 已清除' });
  }
  if (pathname === '/api/state' && method === 'GET') {
    return sendJson(res, 200, kernel.getState(url.searchParams.get('allowSensitive') === '1'));
  }
  if (pathname === '/api/intent' && method === 'POST') {
    const body = await readBody(req);
    const result = await kernel.handleIntent({
      text: body.text,
      source: body.source || 'intent-bar',
      selection: body.selection,
      surfaceId: body.surfaceId || null,
      voice: body.voice,
      force: Boolean(body.force),
      allowSensitive: Boolean(body.allowSensitive),
      values: body.values || undefined,
      actor: auth.actor,
    });
    return sendJson(res, 200, result);
  }
  if (pathname === '/api/surface-action' && method === 'POST') {
    const body = await readBody(req);
    const allowSensitive = allowFrom(body);
    const sid = body.surfaceId || kernel.lastSurfaceId(allowSensitive);
    const denied = sid ? guardSurface(sid, allowSensitive) : null;
    if (denied) return sendJson(res, denied.status, denied.body);
    const result = await kernel.submitForm({
      surfaceId: sid,
      sectionId: body.sectionId,
      action: body.action,
      values: body.values || {},
      actor: auth.actor,
      allowSensitive,
    });
    return sendJson(res, 200, result);
  }
  if (pathname === '/api/capabilities' && method === 'GET') {
    return sendJson(res, 200, { capabilities: kernel.capabilities() });
  }
  if (pathname === '/api/kada' && method === 'GET') {
    return sendJson(res, 200, { candidates: kernel.content.kadaCandidates({ limit: 10 }) });
  }
  if (pathname === '/api/cache' && method === 'GET') {
    const responseCache = kernel.content.responseCacheStats();
    return sendJson(res, 200, {
      lifecycle: kernel.content.cacheLifecycle(),
      responseCache,
      prefix: responseCache,
      embedding: {
        model: kernel.content.embeddingModelId,
        mode: kernel.content.remoteEmbeddingMode ? 'model' : 'lexical-hash-degraded',
        rerankMode: kernel.llm.status ? kernel.llm.status().rerankMode : 'lexical-term-overlap',
      },
    });
  }
  if (pathname === '/api/cache/evict' && method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, kernel.content.evictCold(body));
  }
  if (pathname === '/api/confirm' && method === 'POST') {
    const body = await readBody(req);
    const result = await kernel.confirm(body.confirmId, Boolean(body.approved), body.sessionId || null, auth.actor);
    return sendJson(res, 200, result);
  }
  if (pathname === '/api/template' && method === 'POST') {
    const body = await readBody(req);
    const allowSensitive = allowFrom(body);
    const surfaceId = body.surfaceId || kernel.lastSurfaceId(allowSensitive);
    if (!surfaceId) return sendJson(res, 400, { error: 'surfaceId required' });
    const denied = guardSurface(surfaceId, allowSensitive);
    if (denied) return sendJson(res, denied.status, denied.body);
    const surface = kernel.surface.applyTemplate(surfaceId, body.templateNo);
    if (surface?.error) return sendJson(res, 400, surface);
    return sendJson(res, 200, { surface, message: `已套用模板 ${body.templateNo}/22 · ${surface.templateName}` });
  }
  if (pathname === '/api/section' && method === 'POST') {
    const body = await readBody(req);
    const allowSensitive = allowFrom(body);
    const surfaceId = body.surfaceId || kernel.lastSurfaceId(allowSensitive);
    if (!surfaceId) return sendJson(res, 400, { error: 'surfaceId required' });
    const denied = guardSurface(surfaceId, allowSensitive);
    if (denied) return sendJson(res, denied.status, denied.body);
    const result = await kernel.surface.editSection(surfaceId, body.command, {});
    return sendJson(res, result.error ? 400 : 200, result);
  }
  if (pathname === '/api/surfaces' && method === 'GET') {
    const allowSensitive = url.searchParams.get('allowSensitive') === '1';
    return sendJson(res, 200, { surfaces: kernel.surface.listSurfaces(50, allowSensitive) });
  }
  if (pathname.startsWith('/api/surfaces/') && pathname.endsWith('/versions') && method === 'GET') {
    const id = pathname.split('/')[3];
    const denied = guardSurface(id, allowFrom());
    if (denied) return sendJson(res, denied.status, denied.body);
    return sendJson(res, 200, { versions: kernel.surface.listVersions(id) });
  }
  if (pathname.startsWith('/api/surfaces/') && pathname.endsWith('/revert') && method === 'POST') {
    const id = pathname.split('/')[3];
    const body = await readBody(req);
    const denied = guardSurface(id, allowFrom(body));
    if (denied) return sendJson(res, denied.status, denied.body);
    const surface = kernel.surface.revertVersion(id, body.versionId);
    if (surface?.error) return sendJson(res, 400, surface);
    return sendJson(res, 200, { surface });
  }
  if (pathname.startsWith('/api/surfaces/') && pathname.includes('/sections/') && method === 'POST') {
    const parts = pathname.split('/');
    const id = parts[3];
    const sectionId = parts[5];
    const body = await readBody(req);
    const denied = guardSurface(id, allowFrom(body));
    if (denied) return sendJson(res, denied.status, denied.body);
    const result = kernel.surface.updateSectionData(id, sectionId, body.data ?? body.content ?? '');
    if (result.error) return sendJson(res, 400, result);
    return sendJson(res, 200, result);
  }
  if (pathname.startsWith('/api/surfaces/') && method === 'GET') {
    const id = pathname.split('/')[3];
    const denied = guardSurface(id, allowFrom());
    if (denied) return sendJson(res, denied.status, denied.body);
    return sendJson(res, 200, kernel.surface.getSurface(id));
  }
  if (pathname.startsWith('/api/surfaces/') && pathname.endsWith('/layout') && method === 'POST') {
    const id = pathname.split('/')[3];
    const body = await readBody(req);
    const denied = guardSurface(id, allowFrom(body));
    if (denied) return sendJson(res, denied.status, denied.body);
    const surface = kernel.surface.saveLayout(id, body.sections, body.state);
    if (surface?.error) return sendJson(res, 400, surface);
    return sendJson(res, 200, { surface });
  }
  if (pathname === '/api/files' && method === 'GET') {
    const rel = url.searchParams.get('path') || '';
    const allowSensitive = url.searchParams.get('allowSensitive') === '1';
    if (!allowSensitive && kernel.content.isSensitive(rel)) return sendJson(res, 403, { error: 'forbidden: sensitive source', code: 'ESENSITIVE' });
    try {
      return sendJson(res, 200, { path: rel, items: kernel.content.listFiles(rel, { allowSensitive }) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (pathname === '/api/raw' && method === 'GET') {
    const rel = url.searchParams.get('path') || '';
    try {
      if (kernel.content.isSensitive(rel)) return sendJson(res, 403, { error: 'forbidden: sensitive source' });
      const fileMeta = kernel.content.getFileByPath(rel);
      if (fileMeta?.sensitivity === 'private') return sendJson(res, 403, { error: 'forbidden: sensitive source' });
      const abs = kernel.content.resolveSafe(rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return sendJson(res, 404, { error: 'not found' });
      const ext = path.extname(abs).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.mp4', '.mp3', '.wav'].includes(ext)) {
        return sendJson(res, 403, { error: 'raw endpoint only serves media' });
      }
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(abs).pipe(res);
      return;
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (pathname === '/api/search' && method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const results = await kernel.content.searchWithEmbedding(q, { limit: Number(url.searchParams.get('limit') || 10) });
    return sendJson(res, 200, { query: q, vectorMode: kernel.content.lastVectorMode, results });
  }
  if (pathname === '/api/style' && method === 'GET') {
    return sendJson(res, 200, kernel.content.styleProfile());
  }
  if (pathname === '/api/templates' && method === 'GET') {
    return sendJson(res, 200, { templates: kernel.surface.listTemplates() });
  }
  if (pathname === '/api/events/recent' && method === 'GET') {
    const allowSensitive = url.searchParams.get('allowSensitive') === '1';
    return sendJson(res, 200, {
      events: kernel.bus.recent(
        Number(url.searchParams.get('limit') || 80),
        url.searchParams.get('sessionId') || null,
        allowSensitive
      ),
    });
  }
  if (pathname === '/api/audit' && method === 'GET') {
    const allowSensitive = url.searchParams.get('allowSensitive') === '1';
    const rows = kernel.db
      .prepare(`SELECT * FROM audit ${allowSensitive ? '' : "WHERE sensitivity != 'private'"} ORDER BY id DESC LIMIT 100`)
      .all();
    return sendJson(res, 200, { audit: rows });
  }
  if (pathname === '/api/reindex' && method === 'POST') {
    const stats = kernel.content.scan();
    return sendJson(res, 200, { stats });
  }
  return sendJson(res, 404, { error: 'unknown api endpoint' });
}

function launch(flags,portOverride) {
  const system=flags.includes('--system');
  const studio = flags.includes('--studio');
  const media = system || studio || flags.includes('--media');
  const canvas = media || flags.includes('--canvas');
  const craft = (!canvas && flags.includes('--craft')) || (system &&
    ['java.args','AutOSWorker.class'].every(file=>fs.existsSync(path.join(ROOT,'build/craft',file))));
  const port = portOverride ?? Number(process.env.PORT || (system?7667:studio?7666:media?7665:canvas?7664:craft ? 7663 : 7660));
  const demo = flags.includes('--demo') || process.env.AGENTICOS_SEED_DEMO === '1';
  const examples = flags.includes('--examples');
  const llmOptions = {offline: examples || !flags.includes('--enable-models')};
  const sampleDir = system?'system-examples':studio?'studio-examples':media?'media-examples':canvas?'canvas-examples':'examples';
  let sampleRoot=path.join(ROOT,sampleDir);
  if (system && examples) {
    sampleRoot=path.join(ROOT,'build',sampleDir);
    for (const folder of ['examples','canvas-examples','studio-examples','media-examples'])
      fs.cpSync(path.join(ROOT,folder),sampleRoot,{recursive:true,force:false});
  }
  if (studio && examples) {
    const target=path.join(ROOT,'build','studio-examples');
    fs.cpSync(sampleRoot,target,{recursive:true,force:false});
    for (const name of ['P001.jpg','P002.jpg','C001.mp4'])
      fs.cpSync(path.join(ROOT,'media-examples',name),path.join(target,name),{force:false});
    sampleRoot=target;
  }
  let exportDir=process.env.AUTOS_EXPORT_DIR;
  if (system && examples && !exportDir) {
    exportDir=path.join(ROOT,'build','sample-exports');
    fs.mkdirSync(exportDir,{recursive:true,mode:0o700});
  }
  const controls={system,exportDir,desktop:process.env.AUTOS_SESSION_MODE==='system',
    webUrls:canvas && process.env.AUTOS_WEB_URLS?JSON.parse(process.env.AUTOS_WEB_URLS):[]};
  const { server, kernel } = createAppServer(examples ? {
    ...controls,
    demo:false, isolated:true, llmOptions, craft, canvas, media, studio,
    workspaceDir:sampleRoot,
    dataDir:path.join(os.homedir(),'.autos',sampleDir)
  } : {...controls,demo, llmOptions, craft, canvas, media, studio, isolated:canvas && flags.includes('--sample-archive')});
  server.listen(port, '127.0.0.1', () => {
    console.log(`AutOS · 智行 OS 已启动: http://127.0.0.1:${server.address().port}`);
    console.log(`模式: ${examples ? 'EXAMPLES' : demo ? 'DEMO' : 'REAL'} · ${kernel.llm.modelId}`);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes('--tour')) {
  // One workspace for edits and approvals. Never run two schedulers against the same store.
  const hasCraft = ['java.args','AutOSWorker.class'].every(file=>fs.existsSync(path.join(ROOT,'build/craft',file)));
  launch(hasCraft?['--examples','--craft']:['--examples'],7663);
  if (!hasCraft) console.log('A03 unavailable: prepare Java runtime to enable the Java task queue.');
  http.createServer((req,res)=>{
    res.writeHead(307,{location:'http://127.0.0.1:7663'+req.url});
    res.end();
  }).listen(7660,'127.0.0.1');
  launch(['--examples','--canvas'],7664);
  launch(['--examples','--media'],7665);
  launch(['--examples','--studio'],7666);
} else if (isMain) launch(process.argv.slice(2));
