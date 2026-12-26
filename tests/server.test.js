const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server/index.js');
const { RoomStore, EMPTY_ROOM_MS } = require('../server/rooms.js');

test('the page, its files, health check and old links all work', async (t) => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  t.after(() => new Promise((r) => io.close(r)));
  const base = `http://localhost:${server.address().port}`;
  const page = await (await fetch(base)).text();
  assert.ok(page.includes('<title>Avalon</title>') && !page.includes('__VERSION__'));
  for (const [, url] of page.matchAll(/(?:src|href)="(\/a\/[^"]+)"/g)) {
    const res = await fetch(base + url);
    assert.strictEqual(res.status, 200, url);
    assert.match(res.headers.get('cache-control'), /immutable/);
  }
  assert.strictEqual((await fetch(`${base}/a/old/client.js`)).headers.get('cache-control'), 'no-store');
  assert.strictEqual((await fetch(`${base}/healthz`)).status, 200);
  assert.strictEqual((await fetch(`${base}/join.html`, { redirect: 'manual' })).headers.get('location'), '/');
  assert.strictEqual((await fetch(`${base}/a/x/constructor`)).status, 404);
});

test('abandoned rooms are cleared, active ones are kept', () => {
  const store = new RoomStore();
  const empty = store.create('A', 'a');
  const busy = store.create('B', 'b');
  busy.players[0].connected = true;
  store.sweep(Date.now() + EMPTY_ROOM_MS + 1000);
  assert.strictEqual(store.get(empty.code), undefined);
  assert.strictEqual(store.get(busy.code), busy);
});
