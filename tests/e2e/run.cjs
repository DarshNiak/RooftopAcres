// npm run e2e      → build, serve dist/, run the smoke test in ?test mode, then the two-tab co-op check
// npm run e2e:full → same, with real 3D rendering and screenshots (SHOTS=1)
// Pass --no-build to reuse dist/. Exits with the smoke test's exit code.
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const full = process.argv.includes('--full');
const root = path.join(__dirname, '..', '..');
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';

if (!process.argv.includes('--no-build')) {
  const b = spawnSync('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  if (b.status !== 0) process.exit(b.status ?? 1);
  console.log(`built in ${secs()}`);
}

// a tiny static server for dist/ (vite preview allows only one per project)
const dist = path.join(root, 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const server = http.createServer((req, res) => {
  let f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(data);
  });
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const env = { ...process.env, URL: `http://127.0.0.1:${PORT}/`, TEST: full ? '0' : '1', SHOTS: full ? '1' : (process.env.SHOTS || '0') };
  const smoke = spawn('node', [path.join(__dirname, 'smoke.cjs'), path.join(root, 'test-results')], { cwd: root, stdio: 'inherit', env });
  smoke.on('exit', code => {
    // then two tabs playing together (M8, BroadcastChannel — no network needed)
    const coop = spawn('node', [path.join(__dirname, 'coop.cjs'), path.join(root, 'test-results')], { cwd: root, stdio: 'inherit', env });
    coop.on('exit', c2 => { console.log(`e2e${full ? ':full' : ''} total ${secs()}`); server.close(); process.exit(code || c2 || 0); });
  });
})();
