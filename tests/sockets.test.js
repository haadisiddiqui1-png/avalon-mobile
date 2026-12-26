const test = require('node:test');
const assert = require('node:assert');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const token = (n) => `token-number-${String(n).padStart(12, '0')}`;

async function boot(t, options = { secret: 'test-secret' }, port = 0) {
  const app = createServer(options);
  await new Promise((r) => app.server.listen(port, r));
  app.port = app.server.address().port;
  app.stop = () => new Promise((r) => app.io.close(() => r()));
  t.after(() => app.stop());
  return app;
}

function phone(t, port, name, n) {
  const socket = connect(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true, reconnectionDelay: 50, reconnectionDelayMax: 100 });
  const p = { name, token: token(n), socket, view: null, copy: null, events: [] };
  socket.on('state', (view, copy) => { p.view = view; p.copy = copy; });
  socket.onAny((e) => p.events.push(e));
  p.call = (event, payload) => socket.timeout(2000).emitWithAck(event, payload);
  p.act = (type, extra) => p.call('act', { type, turn: p.view.turn, ...extra });
  p.until = async (check) => {
    for (let i = 0; i < 200; i++) { if (p.view && check(p.view)) return; await wait(10); }
    assert.fail(`${name} timed out in phase ${p.view?.phase}`);
  };
  t.after(() => socket.disconnect());
  return p;
}

async function table(t, app, count = 5) {
  const phones = Array.from({ length: count }, (_, i) => phone(t, app.port, `P${i}`, i));
  const { code } = await phones[0].call('create', { name: 'P0', token: phones[0].token });
  for (const p of phones.slice(1)) assert.ok((await p.call('join', { code, name: p.name, token: p.token })).ok);
  await phones[0].until((v) => v.players.length === count);
  return { phones, code };
}
async function begin(phones) {
  assert.ok((await phones[0].act('start')).ok);
  await Promise.all(phones.map((p) => p.until((v) => v.phase === 'roles')));
  await Promise.all(phones.map((p) => p.act('ready')));
  await Promise.all(phones.map((p) => p.until((v) => v.phase === 'proposing')));
}

test('garbage messages never take the server down', async (t) => {
  const app = await boot(t);
  const p = phone(t, app.port, 'Bad', 1);
  const events = ['create', 'join', 'resume', 'claim', 'answerClaim', 'act', 'leave'];
  for (const event of events) {
    for (const payload of [undefined, null, 5, 'x', [], { code: {}, name: [], token: 9, copy: 'zz', version: 'a', type: '__proto__' }]) {
      p.socket.emit(event, payload);
      p.socket.emit(event, payload, 'not a function');
    }
    await wait(1200 * 0.2);
  }
  await wait(1500);
  const q = phone(t, app.port, 'Good', 2);
  assert.ok((await q.call('create', { name: 'Good', token: q.token })).ok);
});

test('repeating create or join keeps one seat', async (t) => {
  const app = await boot(t);
  const a = phone(t, app.port, 'A', 1);
  const b = phone(t, app.port, 'B', 2);
  const [first, second] = await Promise.all([1, 2].map(() => a.call('create', { name: 'A', token: a.token })));
  assert.strictEqual(first.code, second.code);
  await Promise.all([1, 2, 3].map(() => b.call('join', { code: first.code.toLowerCase(), name: 'B', token: b.token })));
  assert.strictEqual(app.store.get(first.code).players.length, 2);
});

test('everyone acting at the same instant plays out a whole game', async (t) => {
  const app = await boot(t);
  const { phones } = await table(t, app, 14);
  await begin(phones);
  for (let guard = 0; guard < 40 && phones[0].view.phase !== 'ended'; guard++) {
    const { phase, turn, leader, quests, quest, team } = phones[0].view;
    if (phase === 'proposing') {
      const good = phones.map((_, i) => i).filter((i) => phones[i].view.role.alignment === 'good');
      await phones[leader].act('propose', { team: good.slice(0, quests[quest].size) });
    } else if (phase === 'voting') {
      await Promise.all(phones.flatMap((p) => [p.act('vote', { approve: true }), p.act('vote', { approve: true })]));
    } else if (phase === 'questing') {
      await Promise.all(team.flatMap((i) => [phones[i].act('card', { fail: false }), phones[i].act('card', { fail: false })]));
    } else if (phase === 'assassin') {
      const merlin = phones.findIndex((p) => p.view.role.role === 'merlin');
      await phones.find((p) => p.view.role.role === 'assassin').act('guess', { seat: merlin });
    }
    await Promise.all(phones.map((p) => p.until((v) => v.turn > turn)));
  }
  assert.ok(phones.every((p) => p.view.end.reason === 'assassin-correct'));
  assert.ok(phones.every((p) => p.view.players.every((x) => x.role)));
});

test('a dropped phone comes back to the exact same screen', async (t) => {
  const app = await boot(t);
  const { phones, code } = await table(t, app);
  await begin(phones);
  const { leader } = phones[0].view;
  await phones[leader].act('propose', { team: [0, 1] });
  await phones[2].until((v) => v.phase === 'voting');
  await phones[2].act('vote', { approve: true });
  phones[2].socket.io.engine.close();
  await phones[0].until((v) => !v.players[2].online);
  await wait(200);
  assert.ok((await phones[2].call('resume', { code, token: phones[2].token, version: 0 })).ok);
  await phones[2].until((v) => v.myVote === true);
  await phones[0].until((v) => v.players[2].online);
});

test('opening the game in a second tab takes over cleanly', async (t) => {
  const app = await boot(t);
  const { phones, code } = await table(t, app);
  const second = phone(t, app.port, 'P1', 1);
  assert.ok((await second.call('resume', { code, token: second.token })).ok);
  await wait(100);
  assert.ok(phones[1].events.includes('replaced'));
  assert.strictEqual(second.view.players[1].online, true);
});

test('a running game survives a server restart, and the newest copy wins', async (t) => {
  const app = await boot(t);
  const { phones, code } = await table(t, app);
  await begin(phones);
  const old = { version: phones[4].view.version, copy: phones[4].copy };
  const { leader } = phones[0].view;
  await phones[leader].act('propose', { team: [0, 1] });
  await Promise.all(phones.map((p) => p.until((v) => v.phase === 'voting')));
  const before = phones.map((p) => ({ version: p.view.version, copy: p.copy, role: p.view.role }));
  const { port } = app;
  await app.stop();
  await boot(t, { secret: 'test-secret' }, port);
  await wait(400);

  assert.ok((await phones[4].call('resume', { code, token: phones[4].token, ...old, copy: undefined })).needCopy);
  assert.ok((await phones[4].call('resume', { code, token: phones[4].token, ...old })).ok);
  await phones[4].until((v) => v.phase === 'proposing');
  assert.match((await phones[4].act('vote', { approve: true })).error, /Restoring/);
  for (const i of [0, 1, 2, 3]) {
    assert.ok((await phones[i].call('resume', { code, token: phones[i].token, ...before[i] })).ok);
  }
  await phones[4].until((v) => v.phase === 'voting' && v.players.every((p) => p.online));
  assert.deepStrictEqual(phones[2].view.role, before[2].role);
  await wait(2100);
  for (const p of phones) assert.ok((await p.act('vote', { approve: true })).ok);
  await phones[0].until((v) => v.phase === 'questing');
});

test('a forged, foreign or tampered copy is refused', async (t) => {
  const app = await boot(t);
  const { phones, code } = await table(t, app);
  const { copy } = phones[0];
  const other = await boot(t, { secret: 'different' });
  const p = phone(t, other.port, 'P0', 0);
  assert.ok((await p.call('resume', { code, token: p.token, copy })).gone);
  const same = await boot(t);
  const q = phone(t, same.port, 'P0', 0);
  const bad = `${copy.slice(0, 60)}${copy[60] === 'A' ? 'B' : 'A'}${copy.slice(61)}`;
  assert.ok((await q.call('resume', { code, token: q.token, copy: bad })).gone);
  assert.ok((await q.call('resume', { code, token: token(99), copy })).gone);
});

test('a player who lost their phone gets back in only if the host agrees', async (t) => {
  const app = await boot(t);
  const { phones, code } = await table(t, app);
  await begin(phones);
  const role = phones[3].view.role;
  phones[3].socket.disconnect();
  await phones[0].until((v) => !v.players[3].online);
  const fresh = phone(t, app.port, 'P3', 50);
  assert.ok((await fresh.call('join', { code, name: 'p3', token: fresh.token })).canClaim);
  assert.ok((await fresh.call('claim', { code, name: 'p3', token: fresh.token })).ok);
  await phones[0].until((v) => v.claims.length === 1);
  assert.strictEqual(fresh.view, null);
  assert.strictEqual(phones[1].view.claims, undefined);
  const { playerId } = phones[0].view.claims[0];
  assert.ok((await phones[1].call('answerClaim', { playerId, allow: true })).error);
  assert.ok((await phones[0].call('answerClaim', { playerId, allow: true })).ok);
  await fresh.until((v) => v.phase === 'proposing');
  assert.deepStrictEqual(fresh.view.role, role);
});

test('leaving and removing free the seat in the lobby', async (t) => {
  const app = await boot(t);
  const { phones } = await table(t, app);
  await phones[1].call('leave');
  await phones[0].until((v) => v.players.length === 4);
  await phones[0].act('remove', { playerId: phones[0].view.players[1].id });
  await phones[0].until((v) => v.players.length === 3);
  await wait(50);
  assert.ok(phones[2].events.includes('removed'));
  await phones[0].call('leave');
  await phones[3].until((v) => v.isHost && v.players.length === 2);
});
