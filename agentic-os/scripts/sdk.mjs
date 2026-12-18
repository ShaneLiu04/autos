import fs from 'node:fs';
import {validate,run} from '../server/extension-kit.js';

const [action,file,sample,...extra]=process.argv.slice(2);
function read(name,max) {
  const info=fs.lstatSync(name);
  if (!info.isFile() || info.size>max) throw Error('Expected a bounded, regular file');
  return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(name));
}
try {
  if (!file || extra.length || !(action==='validate'&&!sample || action==='run'&&sample))
    throw Error('Usage: node scripts/sdk.mjs validate manifest.json | run manifest.json sample.csv');
  const pack=validate(JSON.parse(read(file,16384)));
  if (action==='validate') console.log(`${pack.id}@${pack.version}: API ${pack.api}, ${pack.permission}, ${pack.view}`);
  else {
    const data=read(sample,1048576);
    console.log(JSON.stringify(run(pack,pack.input==='speech'?JSON.parse(data):data),null,2));
  }
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
