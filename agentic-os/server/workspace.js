import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';

export class WorkspaceError extends Error {
  constructor(message, code = 'INVALID') {
    super(message);
    this.code = code;
  }
}

function requireInput(valid, message, code) {
  if (!valid) throw new WorkspaceError(message, code);
}

// Retain original offsets: edits replace only the digits, never reserialize Markdown.
export function parseWorkspaceMarkdown(markdown) {
  const headings = [...markdown.matchAll(/^##[ \t]+([^\r\n]+)$/gm)];
  const sections = headings.map((heading, i) => ({
    name: heading[1].trim(),
    start: heading.index + heading[0].length,
    end: headings[i + 1]?.index ?? markdown.length,
  }));
  const title = markdown.match(/^# [^\r\n]+/m)?.[0].slice(2).trim();
  requireInput(title && sections.length >= 2 && sections.length <= 12 &&
    new Set(sections.map(s => s.name)).size === sections.length, '需要标题及 2–12 个不重名的二级标题');
  const budget = sections.find(s => s.name === '预算');
  requireInput(budget, '缺少「## 预算」区块');
  const items = [];
  for (const section of sections) {
    const body = markdown.slice(section.start, section.end);
    section.lines = body.split(/\r?\n/).map(s => s.trim().replace(/^[-*] +/, '')).filter(Boolean);
    if (section !== budget) continue;
    for (const match of body.matchAll(/[^\r\n]+/g)) {
      if (!match[0].trim()) continue;
      const row = /^\s*[-*]\s+([^：:\s]{1,24})[：:]\s*(\d{1,8})\s*元\s*$/d.exec(match[0]);
      requireInput(row && !items.some(x => x.name === row[1]), '预算每行应为「- 住宿：1400 元」，项目不可重复');
      items.push({name:row[1], amount:Number(row[2]), start:section.start + match.index + row.indices[2][0], length:row[2].length});
    }
  }
  requireInput(items.length && items.length <= 100, '需要 1–100 项预算');
  return {title, sections, items, total:items.reduce((sum, x) => sum + x.amount, 0)};
}

function propose(view, intent) {
  const match = typeof intent === 'string' && /^(?:请)?(?:只)?(?:把|将)?(.{1,24}?)预算(?:改为|改成|调整为|设为)(\d{1,8})元[。！]?$/.exec(intent.replace(/\s/g,''));
  const item = match && view.items.find(x => x.name === match[1]);
  requireInput(item, '未修改。请按已有项目输入，例如「把住宿预算改为 1800 元」');
  requireInput(item.amount !== Number(match[2]), '金额没有变化');
  const {name,amount:before,start,length} = item;
  const {id,file,digest,version,total,markdown} = view;
  const after = Number(match[2]);
  const delta = after - before;
  const token = createHash('sha256').update(JSON.stringify([id,file,digest,version,name,before,after,total])).digest('hex');
  return {
    preview:{token,name,before,after,total,nextTotal:total + delta,delta},
    markdown:markdown.slice(0,start) + after + markdown.slice(start + length)
  };
}

export class Workspace {
  constructor({db,content}, canvas=null) {
    this.db = db;
    this.content = content;
    this.canvas=canvas;
    this.root = fs.realpathSync(content.workspaceDir);
    db.exec(`CREATE TABLE IF NOT EXISTS autos_revisions (
      root TEXT, file TEXT, id TEXT, digest TEXT, version INTEGER, parent INTEGER,
      markdown TEXT NOT NULL, layout TEXT NOT NULL, action TEXT, created INTEGER,
      PRIMARY KEY(root,file,version));
      CREATE TABLE IF NOT EXISTS autos_active(root TEXT PRIMARY KEY,file TEXT NOT NULL)`);
  }

  files() {
    if (this.canvas) {
      return [...this.canvas.docs.values()].filter(doc=>{
        if (!doc.name.endsWith('.md') || !this.canvas.catalog.get(doc.id)?.allowed ||
            !/^##\s+预算\s*$/m.test(doc.text)) return false;
        try {
          const current=this.canvas.inspect(doc.name);
          return current.id===doc.id && current.stamp===doc.stamp && fs.statSync(this.content.resolveSafe(doc.name)).size<=131072;
        } catch { return false; }
      }).map(d=>d.name).sort();
    }
    return this.content.listFiles().filter(f => f.ext === '.md' && f.size <= 131072 &&
      fs.lstatSync(this.content.resolveSafe(f.path)).isFile()).map(f => f.path);
  }

  source(file) {
    requireInput(this.files().includes(file), '文件不存在或不可访问', 'MISSING');
    const bytes = fs.readFileSync(this.content.resolveSafe(file));
    return {digest:createHash('sha256').update(bytes).digest('hex'), markdown:new TextDecoder('utf-8',{fatal:true}).decode(bytes)};
  }

  read(file, version) {
    const row = this.db.prepare(`SELECT * FROM autos_revisions WHERE root=? AND file=?
      AND version <= ? ORDER BY version DESC LIMIT 1`).get(this.root,file,version ?? Number.MAX_SAFE_INTEGER);
    if (!row) return null;
    const {root, layout, ...state} = row;
    return {...state, order:JSON.parse(layout), canUndo:row.parent !== null, ...parseWorkspaceMarkdown(row.markdown)};
  }

  current() {
    const active = this.db.prepare('SELECT file FROM autos_active WHERE root=?').get(this.root);
    if (!active) return null;
    const {digest} = this.source(active.file);
    const view = this.read(active.file);
    requireInput(view.digest === digest,'原文已更新，请重新选择文件核对','SOURCE');
    return view;
  }

  append(view, action, parent) {
    const {file,id,digest,markdown,order,version} = view;
    this.db.prepare('INSERT INTO autos_revisions VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(this.root,file,id,digest,version+1,parent,markdown,JSON.stringify(order),action,Date.now());
    return this.read(file);
  }

  transact(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  open(file, refresh = false) {
    const source = this.source(file);
    return this.transact(() => {
      let view = this.read(file);
      if (view?.digest !== source.digest) {
        requireInput(!view || refresh === true,'原文已更新。以新原文建立版本？旧修订将归档。','SOURCE');
        const order = parseWorkspaceMarkdown(source.markdown).sections.map(s => s.name);
        view = this.append({...source,file,order,id:randomUUID(),version:view?.version ?? 0},'open',null);
      }
      this.db.prepare('INSERT OR REPLACE INTO autos_active VALUES(?,?)').run(this.root,file);
      return view;
    });
  }

  change({file,version,action,order,intent,token}) {
    return this.transact(() => {
      const {digest} = this.source(file);
      const v = this.read(file);
      requireInput(v && v.version === version,'版本过期，请重新打开文件','STALE');
      requireInput(v.digest === digest,'原文已更新，请重新打开文件','SOURCE');
      if (action === 'undo') {
        requireInput(v.canUndo,'没有可撤销的修改');
        const previous = this.read(file,v.parent);
        return this.append({...previous,version},action,previous.parent);
      }
      if (action === 'move') {
        requireInput(Array.isArray(order) && order.length === v.order.length &&
          v.order.every(name => order.includes(name)), '无效的区块顺序');
        v.order = order;
      } else {
        requireInput(['edit','preview','apply'].includes(action),'未知操作');
        const proposal = propose(v,intent);
        if (action === 'preview') return proposal.preview;
        if (action === 'apply')
          requireInput(token === proposal.preview.token,'预览已失效，请重新核对','STALE');
        return this.append({...v,markdown:proposal.markdown},'edit',version);
      }
      return this.append(v,action,version);
    });
  }
}
