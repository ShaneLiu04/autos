import {ExportControl} from './export-control.js';
import {WorkspaceError} from './workspace.js';
import {tx} from './db.js';

export class ControlCenter {
  constructor(canvas,studio,options) {
    this.canvas=canvas;
    this.studio=studio;
    this.exports=new ExportControl(canvas,studio,options);
  }

  close() { this.exports.close(); }

  async state() {
    const {canvas:c,studio}=this;
    const styles=c.db.prepare(`SELECT count(*) n FROM studio_style s JOIN studio_roots r
      ON r.id=substr(s.source,1,64) WHERE r.root=? AND s.sample<>''`).get(c.root).n;
    return {...await this.exports.state(),web:c.web.list(),cache:{
      ...c.memory.stats(),writer:studio.writer.stats(),folders:c.folders().length,
      clips:c.clips().length,styles
    }};
  }

  async command(body) {
    const {canvas:c,studio}=this;
    const {action,id,operation}=body;
    if (action==='web') {
      const result=await c.web.command({action:operation,id});
      this.exports.record('web-source',result.error?'failed':operation==='revoke'?'revoked':'fetched',
        {id,operation,stale:result.stale,updatedAt:result.updatedAt});
      c.turn?.abort(new WorkspaceError('网页来源已更新'));
      await c.serial(()=>c.compose());
      return result;
    }
    if (action==='clear-kv') {
      await studio.writer.clear();
      return {cleared:true};
    }
    if (action==='clear-viewer') {
      return c.serial(()=>{c.memory.clear();return {cleared:true};});
    }
    if (action==='preference') {
      return c.serial(async()=>{
        c.memory.preference(body.first);
        await c.compose();
        return {first:c.memory.first};
      });
    }
    if (action==='forget-personalization') {
      c.turn?.abort(new WorkspaceError('个性化状态已清除'));
      await studio.interrupt();
      return c.serial(async()=>{
        this.exports.pending.clear();
        tx(c.db,()=>{
          for (const table of ['canvas_views','canvas_folders','canvas_clips','studio_current','view_preferences','autos_preferences'])
            c.db.prepare(`DELETE FROM ${table} WHERE root=?`).run(c.root);
          c.goals?.tick();
          for (const table of ['studio_style','studio_focus'])
            c.db.prepare(`DELETE FROM ${table} WHERE substr(source,1,64) IN
              (SELECT id FROM studio_roots WHERE root=?)`).run(c.root);
          c.memory.clear();
          this.exports.record(action,'cleared');
        });
        c.memory.first='auto';
        c.plan=null;
        await c.compose();
        return {cleared:true};
      });
    }
    return this.exports.command(body);
  }
}
