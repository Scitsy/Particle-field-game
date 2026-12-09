// Syntax-checks the inline <script> of index.html (compiles it with node:vm without running it).
//   node tests/syntax.mjs [file]
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { resolve } from 'node:path';
const file = resolve(import.meta.dirname, '..', process.argv[2] || 'index.html');
const html = readFileSync(file, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!scripts.length) { console.error('no inline <script> found'); process.exit(1); }
let bad = 0;
scripts.forEach((code, n) => {
  try { new Script(code, { filename: `inline-script-${n}.js` }); }
  catch (err) {
    bad++;
    const line = html.slice(0, html.indexOf(code)).split('\n').length;
    console.error(`script ${n} (starts at line ${line}): ${err.message}\n${err.stack.split('\n').slice(0, 3).join('\n')}`);
  }
});
if (/https?:\/\/(?!scitsy\.itch\.io|www\.w3\.org)/.test(html.replace(/<!--[\s\S]*?-->/g, ''))) { console.error('external URL found in index.html'); bad++; }
console.log(bad ? 'FAIL' : `ok: ${scripts.length} inline script(s) compile`);
process.exit(bad ? 1 : 0);
