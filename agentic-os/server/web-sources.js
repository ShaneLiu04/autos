import {createHash,randomUUID} from 'node:crypto';
import {OsAdapter} from './adapters.js';
import {ContentRuntime} from './content-runtime.js';
import {validateExternalUrl} from './security.js';
import {interpret} from './surface-plan.js';
import {WorkspaceError} from './workspace.js';

const digest=value=>createHash('sha256').update(value).digest('hex');
const check=(ok,message)=>{if (!ok) throw new WorkspaceError(message);};
const adapter=new OsAdapter({httpAllowPrivate:false});
const maxBytes=128*1024;

function publicPage(raw) {
  const {ok,url}=validateExternalUrl(raw);
  check(typeof raw==='string' && ok && /^https:\/\//i.test(raw) && !/[\s\\?#*]/.test(raw) &&
    !url.username && !url.password && !url.port && url.hostname.includes('.') &&
    !url.hostname.endsWith('.') && !url.hostname.endsWith('.internal'),
    '网页来源必须是单个公开 HTTPS 地址，不含凭据、查询、片段、通配符或非标准端口');
  return url.href;
}

// A readable text snapshot, never a browser document. Evidence uses these same line breaks.
function readable(response,url) {
  check(response?.status===200,`网页抓取失败：HTTP ${Number(response?.status)||'异常'}（不跟随重定向）`);
  check(response.url===url,'响应地址与授权来源不符');
  const {text,truncated}=response;
  check(!truncated && typeof text==='string' && Buffer.byteLength(text)<=maxBytes,'网页过大或内容不完整');
  check(!/[\0\ufffd]/.test(text),'网页不是可读 UTF-8 文本');
  let body=text.replace(/\r\n?/g,'\n');
  if (/<[a-z!][^<>]*>/i.test(body)) {
    body=body.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ')
      .replace(/<\/?(?:p|br|li|div|h[1-6]|tr|title|section|article)\b[^<>]*>/gi,'\n')
      .replace(/<[^<>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&lt;/gi,'<')
      .replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&amp;/gi,'&')
      .split('\n').map(line=>line.trim().replace(/[ \t]+/g,' ')).filter(Boolean).join('\n');
  }
  check(body.trim(),'网页无可读正文');
  return body;
}

export class WebSources {
  constructor({db,root,urls=[],fetch=adapter.httpFetch.bind(adapter)}) {
    check(typeof root==='string' && root && Array.isArray(urls),'需要工作区标识和网页来源数组');
    this.fetch=fetch;
    this.pages=new Map();
    for (const raw of urls) {
      const url=publicPage(raw);
      const id='web-'+digest(root+'\0'+url);
      this.pages.set(id,{id,name:url,url,kind:'公开网页'});
    }
    db.exec(`CREATE TABLE IF NOT EXISTS web_sources (
      id TEXT PRIMARY KEY, root TEXT NOT NULL, request TEXT NOT NULL,
      body TEXT, lastSuccessfulAt TEXT, error TEXT)`);
    this.root=root;
    this.db=db;
    for (const {id} of db.prepare('SELECT id FROM web_sources WHERE root=?').all(root)) {
      if (!this.pages.has(id)) this.#remove(id);
    }
  }

  #remove(id) {
    this.db.prepare('DELETE FROM web_sources WHERE root=? AND id=?').run(this.root,id);
  }

  #state(page) {
    const row=this.db.prepare('SELECT lastSuccessfulAt,error FROM web_sources WHERE id=?').get(page.id);
    const {lastSuccessfulAt=null,error=null}=row || {};
    return {...page,allowed:!!row,updatedAt:lastSuccessfulAt,lastSuccessfulAt,error,
      stale:!!(lastSuccessfulAt && error)};
  }

  list() {
    return [...this.pages.values()].map(page=>this.#state(page));
  }

  async command(input) {
    check(input && Object.keys(input).every(k=>k==='id'||k==='action'),'网页操作参数仅限 action、id');
    const {action,id}=input;
    const page=this.pages.get(id);
    check(page,'网页来源未配置或已关闭');
    if (action==='revoke') {
      this.#remove(id);
      return this.#state(page);
    }
    check(action==='enable'||action==='refresh','不支持的网页操作');
    // Only enable creates a grant. A late completion cannot recreate a deleted row
    // or overwrite a newer refresh, even across separate instances on the same DB.
    const request=randomUUID();
    if (action==='enable') {
      this.db.prepare(`INSERT INTO web_sources(id,root,request) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET request=excluded.request`).run(id,this.root,request);
    } else {
      check(this.db.prepare('UPDATE web_sources SET request=? WHERE id=?').run(request,id).changes,
        '网页来源尚未授权');
    }
    let body, error;
    try {
      body=readable(await this.fetch(page.url,{maxBytes,timeoutMs:8000}),page.url);
    } catch (err) {
      error=err instanceof WorkspaceError?err.message:
        err?.code==='EURL'?'网页地址受限或 DNS 解析失败':'网页抓取失败，请检查网络后重试';
    }
    check(!this.closed,'网页来源已关闭');
    const result=error?
      this.db.prepare('UPDATE web_sources SET error=? WHERE id=? AND request=?').run(error,id,request):
      this.db.prepare(`UPDATE web_sources SET body=?,lastSuccessfulAt=?,error=NULL
        WHERE id=? AND request=?`).run(body,new Date().toISOString(),id,request);
    check(result.changes,'授权已撤销或此次刷新已失效');
    return this.#state(page);
  }

  #document(page) {
    const row=this.db.prepare('SELECT * FROM web_sources WHERE id=? AND body IS NOT NULL').get(page.id);
    if (!row) return null;
    const {body:text,lastSuccessfulAt}=row;
    const provenance={url:page.url,lastSuccessfulAt,stale:!!row.error};
    const facts=interpret(text,page.name).map(f=>({...f,...provenance}));
    const summary=text.slice(0,240);
    const vector=ContentRuntime.prototype.offlineEmbed(`${page.name}\n${summary}\n${text.slice(0,4000)}`);
    return {...page,...provenance,text,hash:digest(text),summary,facts,vector,embedded:false};
  }

  docs() {
    return [...this.pages.values()].map(page=>this.#document(page)).filter(Boolean);
  }

  evidence({id,hash,line}) {
    const page=this.pages.get(id);
    const doc=page && this.#document(page);
    check(doc,'网页未授权或无可用快照');
    check(doc.hash===hash,'网页原文发生变化，请重新核对');
    const n=Number(line);
    check(doc.facts.some(f=>f.line===n),'不存在的行号');
    const {name,text,url,lastSuccessfulAt,stale}=doc;
    return {name,text,line:n,url,lastSuccessfulAt,stale};
  }

  close() {
    this.closed=true;
    this.pages.clear();
  }
}
