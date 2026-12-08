// Static HTTPS server for dist/ used by browser tests: :5225 isolated (COOP/COEP), :5224 not isolated.
import https from 'node:https';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
const root = join(process.cwd(), 'dist');
const tls = { cert: readFileSync('.certs/dev.pem'), key: readFileSync('.certs/dev-key.pem') };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.map': 'application/json' };
const iso = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
function serve(port, isolated) {
  https.createServer(tls, (req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'https://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    let f = join(root, p);
    if (!f.startsWith(root) || !existsSync(f) || statSync(f).isDirectory()) f = join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', ...(isolated ? iso : {}) });
    res.end(readFileSync(f));
  }).listen(port);
}
serve(5225, true);
serve(5224, false);
console.log('serving dist on :5225 (isolated) and :5224 (not isolated)');
