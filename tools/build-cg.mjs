// Builds the CrazyGames upload package: dist/crazygames/ (+ colorclash-crazygames.zip when a zip tool exists).
// Usage: SERVER_URL=https://your-backend.example.com npm run build:cg
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const src = path.join(root, 'client'); const out = path.join(root, 'dist', 'crazygames');
const url = (process.env.SERVER_URL || process.argv[2] || '').replace(/\/$/, '');
if (!/^https:\/\/[^\s]+$/.test(url)) { console.error('Set SERVER_URL to your HTTPS backend, e.g. SERVER_URL=https://colorclash.example.com npm run build:cg'); process.exit(1); }
if (!fs.existsSync(path.join(src, 'vendor', 'socket.io.min.js'))) { console.error('client/vendor/socket.io.min.js missing. Run `npm install` first.'); process.exit(1); }

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
fs.writeFileSync(path.join(out, 'config.js'), `window.CC_CONFIG = { SERVER_URL: ${JSON.stringify(url)} };\n`);

const files = []; (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? walk(p) : files.push(p); } })(out);
const total = files.reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(`${files.length} files, ${(total / 1024).toFixed(0)} KB uncompressed -> ${path.relative(root, out)}`);

const zip = path.join(root, 'dist', 'colorclash-crazygames.zip'); fs.rmSync(zip, { force: true });
for (const [cmd, args] of [['zip', ['-r', '-q', zip, '.']], ['tar', ['-a', '-c', '-f', zip, '.']]]) {
  try { execFileSync(cmd, args, { cwd: out, stdio: 'ignore' }); console.log(`created ${path.relative(root, zip)} (index.html is at the zip root)`); process.exit(0); } catch { /* try next */ }
}
console.log('No zip tool found: zip the CONTENTS of dist/crazygames yourself (index.html must be at the zip root).');
