// Verify the Docker runtime file layout and entry point without a Docker daemon.
// This is NOT an image build or container test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
for (const adapter of ['api', 'websocket']) {
  test(`selected ${adapter} runtime layout and direct Node entry`, { timeout: 15000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-runtime-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.cpSync(path.resolve('dist', adapter), path.join(dir, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync('scripts/start-container.cjs', path.join(dir, 'scripts/start-container.cjs'));
    fs.symlinkSync(path.resolve('node_modules'), path.join(dir, 'node_modules'), 'dir');
    const other = adapter === 'api' ? 'websocket' : 'api';
    assert.equal(fs.existsSync(path.join(dir, 'dist/apps', other)), false);
    const port = await freePort();
    const child = spawn(process.execPath, ['scripts/start-container.cjs'], {
      cwd: dir, env: { ...process.env, ADAPTER: adapter, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', b => { logs += b; });
    child.stderr.on('data', b => { logs += b; });
    t.after(async () => {
      if (child.exitCode !== null) return;
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      try { await exited; } finally { clearTimeout(timer); }
    });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(logs);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`);
        if (response.ok) {
          assert.equal((await response.json()).service, adapter);
          ready = true;
          break;
        }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(ready, true, logs);
  });
}
test('container entry rejects unsupported adapter', () => {
  const result = spawnSync(process.execPath, ['scripts/start-container.cjs'], {
    env: { ...process.env, ADAPTER: 'seed' }, encoding: 'utf8', timeout: 3000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ADAPTER must be api or websocket/);
});
