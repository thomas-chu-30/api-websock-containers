const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');
const { io } = require('socket.io-client');

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function launch(app, t) {
  const port = await freePort();
  const child = spawn(process.execPath, [`dist/${app}/apps/${app}/src/main.js`], {
    env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', b => { output += b; });
  child.stderr.on('data', b => { output += b; });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exit; } finally { clearTimeout(timer); }
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(output);
    try { if ((await fetch(`${url}/health`)).ok) return url; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Readiness timed out: ${output}`);
}
async function connect(url, t) {
  const socket = io(url, { transports: ['websocket'], reconnection: false, timeout: 2000, autoConnect: false });
  t.after(() => socket.disconnect());
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    socket.connect();
  });
  return socket;
}
const ack = (socket, event, data) => socket.timeout(2000).emitWithAck(event, data);

test('actual API and Socket.IO services', { timeout: 20000 }, async t => {
  const api = await launch('api', t);
  const ws = await launch('websocket', t);
  const post = body => fetch(`${api}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  await t.test('both service health checks', async () => {
    assert.deepEqual(await (await fetch(`${api}/health`)).json(), { status: 'ok', service: 'api' });
    assert.deepEqual(await (await fetch(`${ws}/health`)).json(), { status: 'ok', service: 'websocket' });
  });
  await t.test('mock users and create/read message', async () => {
    assert.equal((await (await fetch(`${api}/users`)).json()).length, 2);
    const result = await post({ userId: 'user-1', text: 'API test' });
    assert.equal(result.status, 201);
    const created = await result.json();
    assert.equal(created.text, 'API test');
    assert.ok((await (await fetch(`${api}/messages`)).json()).some(m => m.id === created.id));
  });
  await t.test('REST rejects invalid, extra, blank and oversized fields', async () => {
    for (const body of [null, {}, { userId: 'other', text: 'x' }, { userId: 'user-1', text: '' },
      { userId: 'user-1', text: '   ' }, { userId: 'user-1', text: 'x'.repeat(501) },
      { userId: 'user-1', text: 123 }, { userId: 'user-1', text: 'x', extra: true }]) {
      assert.equal((await post(body)).status, 400, JSON.stringify(body));
    }
  });
  const a = await connect(ws, t);
  const b = await connect(ws, t);
  const outsider = await connect(ws, t);
  await t.test('room join and validation acknowledgements', async () => {
    assert.equal((await ack(a, 'joinRoom', { room: 'alpha' })).ok, true);
    assert.equal((await ack(b, 'joinRoom', { room: 'alpha' })).ok, true);
    assert.equal((await ack(outsider, 'joinRoom', { room: 'beta' })).ok, true);
    for (const body of [null, [], {}, { room: '../bad' }, { room: 'x', extra: true }]) {
      assert.equal((await ack(a, 'joinRoom', body)).error, 'INVALID_PAYLOAD');
    }
    assert.equal((await ack(outsider, 'sendMessage', { room: 'alpha', userId: 'user-1', text: 'no' })).error, 'NOT_IN_ROOM');
    assert.equal((await ack(a, 'sendMessage', { room: 'alpha', userId: 'bad', text: 'no' })).error, 'INVALID_PAYLOAD');
    assert.equal((await ack(a, 'sendMessage', { room: 'alpha', userId: 'user-1', text: ' ' })).error, 'INVALID_PAYLOAD');
  });
  await t.test('broadcast reaches room members only; API state remains independent', async () => {
    let leaked = false;
    outsider.on('message', () => { leaked = true; });
    const receivedA = once(a, 'message');
    const receivedB = once(b, 'message');
    const result = await ack(a, 'sendMessage', { room: 'alpha', userId: 'user-2', text: 'WS only' });
    assert.equal(result.ok, true);
    assert.equal((await receivedA)[0].id, result.message.id);
    assert.equal((await receivedB)[0].text, 'WS only');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(leaked, false);
    const messages = await (await fetch(`${api}/messages`)).json();
    assert.equal(messages.some(m => m.id === result.message.id), false);
  });
  await t.test('room membership per connection is bounded', async () => {
    for (let i = 0; i < 19; i++) assert.equal((await ack(a, 'joinRoom', { room: `room-${i}` })).ok, true);
    assert.equal((await ack(a, 'joinRoom', { room: 'overflow' })).error, 'ROOM_LIMIT');
    assert.equal((await ack(a, 'joinRoom', { room: 'alpha' })).ok, true);
  });
});
