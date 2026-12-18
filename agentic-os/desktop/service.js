// Standalone Node process owned by the Electron session. Never reuse a listener.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAppServer} from '../server/index.js';

const appRoot=fileURLToPath(new URL('../',import.meta.url));
const env=process.env;
if (!process.send || !path.isAbsolute(env.AUTOS_DESKTOP_HOME||'')) throw Error('Use npm run native');
const home=env.AUTOS_DESKTOP_HOME;
const custom=!!(env.AGENTICOS_WORKSPACE||env.AGENTICOS_DATA);
const workspaceDir=custom?env.AGENTICOS_WORKSPACE:path.join(home,'examples');
const dataDir=custom?env.AGENTICOS_DATA:path.join(home,'state');
for (const dir of [workspaceDir,dataDir]) {
  if (!dir || !path.isAbsolute(dir) || dir===path.parse(dir).root) throw Error('Expected two dedicated absolute directories');
}
if (custom && !fs.statSync(workspaceDir).isDirectory()) throw Error('Workspace not found');
if (!custom && !fs.existsSync(workspaceDir)) {
  fs.mkdirSync(workspaceDir,{recursive:true,mode:0o700});
  for (const folder of ['canvas-examples','examples','studio-examples','media-examples'])
    fs.cpSync(path.join(appRoot,folder),workspaceDir,{recursive:true,force:false});
}
fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
const [a,b]=[workspaceDir,dataDir].map(p=>fs.realpathSync(p)+path.sep);
if (a.startsWith(b)||b.startsWith(a)) throw Error('Keep the workspace and data separate');
const craft=['AutOSWorker.class','java.args'].every(name=>fs.existsSync(path.join(appRoot,'build/craft',name)));
const app=createAppServer({workspaceDir,dataDir,isolated:true,system:true,desktop:true,craft,
  demo:false,llmOptions:{offline:true},exportDir:env.AUTOS_EXPORT_DIR});
app.server.on('error',error=>{console.error('AutOS listener:',error.code);process.exit(1);});
app.server.listen(Number(process.argv[2]||0),'127.0.0.1',()=>{
  if (process.connected) process.send({port:app.server.address().port});
});
process.once('disconnect',()=>{
  app.server.close(()=>process.exit(0));
  app.server.closeAllConnections();
  setTimeout(()=>process.exit(1),3000).unref();
});
