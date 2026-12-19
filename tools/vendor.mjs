// Copies the Socket.IO browser client (shipped inside the `socket.io` package) into client/vendor.
import fs from 'node:fs';
const src = new URL('../node_modules/socket.io/client-dist/socket.io.min.js', import.meta.url);
const dst = new URL('../client/vendor/socket.io.min.js', import.meta.url);
if (!fs.existsSync(src)) { console.error('Run `npm install` first.'); process.exit(1); }
fs.mkdirSync(new URL('../client/vendor/', import.meta.url), { recursive: true });
fs.copyFileSync(src, dst);
console.log('copied socket.io.min.js to client/vendor');
