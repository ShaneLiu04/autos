import {createHash} from 'node:crypto';
import {WorkspaceError} from './workspace.js';

const components=['trend','timeline','evidence'];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Store only a renderer permutation, never a result or a permission-sensitive fact.
export class WorkspaceMemory {
  content={hits:0,misses:0,invalidations:0};
  viewer={hits:0,misses:0};
  last=null;

  constructor(db,root) {
    this.db=db;
    this.root=root;
    db.exec(`CREATE TABLE IF NOT EXISTS viewer_layouts(
      root TEXT NOT NULL, key TEXT NOT NULL, layout TEXT NOT NULL, used INTEGER NOT NULL,
      PRIMARY KEY(root,key));
      CREATE TABLE IF NOT EXISTS view_preferences(root TEXT PRIMARY KEY, first TEXT NOT NULL);`);
    this.first=db.prepare('SELECT first FROM view_preferences WHERE root=?').get(root)?.first || 'auto';
  }

  preference(first) {
    if (first!=='auto' && !components.includes(first)) throw new WorkspaceError('Invalid viewer preference');
    this.db.prepare('INSERT OR REPLACE INTO view_preferences VALUES(?,?)').run(this.root,first);
    this.first=first;
  }

  prioritize(order) {
    return this.first==='auto' || !order.includes(this.first) ? order :
      [this.first,...order.filter(type=>type!==this.first)];
  }

  key(plan,llm) {
    // Model routing may distinguish two phrasings with the same output shape.
    return digest(['surface-v1',components,plan.mode,plan.level,!!plan.month,
      llm.configured ? [llm.baseUrl,llm.modelFor('small'),plan.intent] : 'rules']);
  }

  find(key) {
    const hit=this.db.prepare('SELECT layout FROM viewer_layouts WHERE root=? AND key=?').get(this.root,key);
    if (!hit) return null;
    const {order,source}=JSON.parse(hit.layout);
    if (!Array.isArray(order) || order.length!==components.length || !components.every(c=>order.includes(c))) return null;
    return {order,source};
  }

  commit({key,order,source,hit,started,layoutCalls}) {
    if (hit) this.viewer.hits++;
    else this.viewer.misses++;
    this.last={elapsedMs:Math.round((performance.now()-started)*100)/100,layoutCalls,viewerHit:hit};
    // Do not pin a failed model request as the preferred model layout.
    if (layoutCalls && source==='rules') return;
    this.db.prepare('INSERT OR REPLACE INTO viewer_layouts VALUES(?,?,?,?)')
      .run(this.root,key,JSON.stringify({order,source}),Date.now());
    this.db.prepare(`DELETE FROM viewer_layouts WHERE rowid IN
      (SELECT rowid FROM viewer_layouts WHERE root=? ORDER BY used DESC,rowid DESC LIMIT -1 OFFSET 64)`).run(this.root);
  }

  clear() {
    this.db.prepare('DELETE FROM viewer_layouts WHERE root=?').run(this.root);
    this.viewer={hits:0,misses:0};
    this.last=null;
  }

  stats() {
    return {
      content:{...this.content,entries:this.db.prepare('SELECT count(*) n FROM canvas_docs WHERE root=?').get(this.root).n},
      viewer:{...this.viewer,entries:this.db.prepare('SELECT count(*) n FROM viewer_layouts WHERE root=?').get(this.root).n},
      last:this.last,preferences:{first:this.first}
    };
  }
}
