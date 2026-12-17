// Minimal CI gate: syntax-check every JS module (no external dependencies).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['server', 'public', 'tests', 'eval', 'scripts', 'desktop'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (/\.[mc]?js$/.test(entry.name)) out.push(abs);
  }
  return out;
}

const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)));
let failures = 0;
for (const file of files) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    failures += 1;
    console.error(`FAIL ${path.relative(ROOT, file)}\n${res.stderr}`);
  }
}
if (failures) {
  console.error(`syntax check failed: ${failures}/${files.length}`);
  process.exit(1);
}
console.log(`syntax check passed: ${files.length} files`);
