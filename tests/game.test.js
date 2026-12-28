const test = require('node:test');
const assert = require('node:assert');
const { createRoom, addPlayer, act, viewFor, actingHost, OFFLINE_GRACE_MS } = require('../server/game.js');

function lobby(count, roles = {}) {
  const room = createRoom('ABCDE', 'P0', 't0');
  for (let i = 1; i < count; i++) addPlayer(room, `P${i}`, `t${i}`);
  room.players.forEach((p) => { p.connected = true; });
  Object.assign(room.optionalRoles, roles);
  return room;
}
const go = (room, seat, type, extra) => act(room, room.players[seat], { type, turn: room.turn, ...extra });
const must = (result) => assert.deepStrictEqual(result, { ok: true });
function started(count, roles) {
  const room = lobby(count, roles);
  must(go(room, 0, 'start'));
  room.players.forEach((_, i) => must(go(room, i, 'ready')));
  return room;
}
const seatsBy = (room, want) => room.players.map((_, i) => i).filter((i) => want(room.players[i].role));
const evil = (room) => seatsBy(room, (r) => r.alignment === 'evil');
const good = (room) => seatsBy(room, (r) => r.alignment === 'good');
const teamOf = (room, first) => {
  const all = [...first, ...room.players.map((_, i) => i).filter((i) => !first.includes(i))];
  return all.slice(0, room.quests.find((q) => q.success === null).size);
};
function voteAll(room, approve) {
  room.players.forEach((_, i) => must(go(room, i, 'vote', { approve })));
}
function runQuest(room, team, failing = []) {
  must(go(room, room.leader, 'propose', { team }));
  voteAll(room, true);
  for (const seat of [...room.team]) must(go(room, seat, 'card', { fail: failing.includes(seat) }));
}

test('a second Start tap does not deal new roles', () => {
  const room = lobby(5);
  const action = { type: 'start', turn: room.turn };
  must(act(room, room.players[0], action));
  const dealt = room.players.map((p) => p.role);
  assert.ok(act(room, room.players[0], action).stale);
  assert.deepStrictEqual(room.players.map((p) => p.role), dealt);
});

test('only the host can start, and only with enough online players', () => {
  const room = lobby(5);
  assert.match(go(room, 1, 'start').error, /host/);
  room.players[3].connected = false;
  assert.match(go(room, 0, 'start').error, /P3/);
  assert.match(go(lobby(4), 0, 'start').error, /at least 5/);
  assert.match(go(lobby(5, { mordred: true, morgana: true }), 0, 'start').error, /Too many/);
});

test('bad teams are refused', () => {
  const room = started(5);
  for (const team of [[0, 0], [0], [0, 1, 2], [0, 9], [0, -1], [0, '1'], [0, 1.5], 'xx', null, undefined, {}]) {
    assert.ok(go(room, room.leader, 'propose', { team }).error, JSON.stringify(team));
  }
  assert.ok(go(room, (room.leader + 1) % 5, 'propose', { team: [0, 1] }).error);
  assert.strictEqual(room.phase, 'proposing');
});

test('the leader cannot replace a team while people are voting', () => {
  const room = started(5);
  must(go(room, room.leader, 'propose', { team: [0, 1] }));
  must(go(room, 2, 'vote', { approve: true }));
  assert.ok(go(room, room.leader, 'propose', { team: [2, 3] }).stale);
  assert.deepStrictEqual(room.votes, { 2: true });
});

test('a vote from the last round cannot count in this one', () => {
  const room = started(5);
  must(go(room, room.leader, 'propose', { team: [0, 1] }));
  const late = { type: 'vote', turn: room.turn, approve: true };
  voteAll(room, false);
  must(go(room, room.leader, 'propose', { team: [0, 1] }));
  assert.ok(act(room, room.players[0], late).stale);
  assert.deepStrictEqual(room.votes, {});
});

test('a vote can be changed until everyone has voted, and only counts once', () => {
  const room = started(5);
  must(go(room, room.leader, 'propose', { team: [0, 1] }));
  must(go(room, 0, 'vote', { approve: true }));
  must(go(room, 0, 'vote', { approve: false }));
  assert.deepStrictEqual(room.votes, { 0: false });
  assert.ok(go(room, 1, 'vote', { approve: 'yes' }).error);
});

test('good cannot fail a quest and a card cannot be changed', () => {
  const room = started(5);
  const g = good(room)[0];
  const e = evil(room)[0];
  must(go(room, room.leader, 'propose', { team: [g, e] }));
  voteAll(room, true);
  assert.match(go(room, g, 'card', { fail: true }).error, /Success/);
  must(go(room, e, 'card', { fail: false }));
  must(go(room, e, 'card', { fail: true }));
  must(go(room, g, 'card', { fail: false }));
  assert.strictEqual(room.quests[0].success, true);
});

test('five rejections in a row give evil the win, and an approval resets the count', () => {
  const room = started(5);
  for (let i = 0; i < 4; i++) { must(go(room, room.leader, 'propose', { team: [0, 1] })); voteAll(room, false); }
  assert.strictEqual(room.rejects, 4);
  runQuest(room, teamOf(room, good(room)));
  assert.strictEqual(room.rejects, 0);
  for (let i = 0; i < 5; i++) { must(go(room, room.leader, 'propose', { team: teamOf(room, []) })); voteAll(room, false); }
  assert.deepStrictEqual(room.end, { winner: 'evil', reason: 'five-rejects', guess: null });
});

test('three failed quests give evil the win', () => {
  const room = started(5);
  for (let i = 0; i < 3; i++) runQuest(room, teamOf(room, evil(room)), [evil(room)[0]]);
  assert.strictEqual(room.end.reason, 'three-fails');
});

test('quest 4 survives one Fail with 7 or more players', () => {
  const room = started(7);
  const e = evil(room);
  runQuest(room, teamOf(room, e), [e[0]]);
  runQuest(room, teamOf(room, good(room)));
  runQuest(room, teamOf(room, good(room)));
  runQuest(room, teamOf(room, e), [e[0]]);
  assert.strictEqual(room.quests[3].success, true);
  assert.strictEqual(room.quests[3].fails, 1);
  assert.strictEqual(room.phase, 'assassin');
});

for (let count = 5; count <= 14; count++) {
  test(`full ${count}-player game to the Assassin's guess, right and wrong`, () => {
    for (const right of [true, false]) {
      const room = started(count, { percival: true, morgana: true });
      for (let i = 0; i < 3; i++) runQuest(room, teamOf(room, good(room)));
      assert.strictEqual(room.phase, 'assassin');
      const assassin = seatsBy(room, (r) => r.role === 'assassin')[0];
      const merlin = seatsBy(room, (r) => r.role === 'merlin')[0];
      const other = good(room).find((i) => i !== merlin);
      assert.ok(go(room, merlin, 'guess', { seat: merlin }).error);
      assert.ok(go(room, assassin, 'guess', { seat: assassin }).error);
      must(go(room, assassin, 'guess', { seat: right ? merlin : other }));
      assert.strictEqual(room.end.winner, right ? 'evil' : 'good');
      must(go(room, 0, 'again'));
      assert.strictEqual(room.phase, 'lobby');
      must(go(room, 0, 'start'));
    }
  });
}

test('no screen gives away anyone else\'s role, the votes or the cards', () => {
  const room = started(10, { percival: true, mordred: true, morgana: true, oberon: true });
  must(go(room, room.leader, 'propose', { team: [0, 1, 2] }));
  must(go(room, 3, 'vote', { approve: false }));
  const view = viewFor(room, room.players[4]);
  assert.deepStrictEqual(Object.keys(view.players[0]).sort(), ['id', 'name', 'online']);
  assert.ok(!('votes' in view) && !('cards' in view) && !('myVote' in view));
  assert.ok(!JSON.stringify(view).includes('"t0"'), 'secret tokens must never be sent');
  assert.strictEqual(viewFor(room, room.players[3]).myVote, false);
});

test('the Assassin can pick Oberon, because hiding Oberon would expose them', () => {
  const room = started(10, { mordred: true, oberon: true });
  for (let i = 0; i < 3; i++) runQuest(room, teamOf(room, good(room)));
  const assassin = seatsBy(room, (r) => r.role === 'assassin')[0];
  const oberon = seatsBy(room, (r) => r.role === 'oberon')[0];
  const { guessable } = viewFor(room, room.players[assassin]);
  assert.ok(guessable.includes(oberon));
  assert.strictEqual(guessable.length, 7);
});

function drop(room, seat, ago) {
  room.players[seat].connected = false;
  room.players[seat].offlineSince = Date.now() - ago;
}

test('the host can move past an offline player only after 30 seconds', () => {
  const room = started(5);
  must(go(room, room.leader, 'propose', { team: [0, 1] }));
  for (const i of [0, 1, 2, 3]) must(go(room, i, 'vote', { approve: true }));
  const playerId = room.players[4].id;
  assert.ok(go(room, 0, 'skip', { playerId }).stale);
  drop(room, 4, 5000);
  assert.ok(go(room, 0, 'skip', { playerId }).stale);
  drop(room, 4, OFFLINE_GRACE_MS);
  assert.strictEqual(viewFor(room, room.players[0]).skippable.name, 'P4');
  assert.ok(go(room, 1, 'skip', { playerId }).error);
  must(go(room, 0, 'skip', { playerId }));
  assert.strictEqual(room.lastVote.votes[4], false);
  assert.strictEqual(room.phase, 'questing');
});

test('if the host disappears, someone else can run the game until they return', () => {
  const room = started(5);
  drop(room, 0, 5000);
  assert.strictEqual(actingHost(room).name, 'P0');
  drop(room, 0, OFFLINE_GRACE_MS);
  assert.strictEqual(actingHost(room).name, 'P1');
  room.players[0].connected = true;
  assert.strictEqual(actingHost(room).name, 'P0');
});

test('names must be unique, whatever the capitals', () => {
  assert.match(addPlayer(lobby(5), 'p3', 'x').error, /already here/);
  assert.match(addPlayer(lobby(14), 'New', 'x').error, /full/);
});

test('host can reset a game in progress back to the lobby, and only the host can', () => {
  const room = started(5);
  const leader = room.leader;
  must(go(room, leader, 'propose', { team: teamOf(room, [leader]) }));
  must(go(room, 1, 'vote', { approve: true }));
  assert.ok(go(room, 1, 'reset').error, 'a non-host cannot reset');
  must(go(room, 0, 'reset'));
  assert.strictEqual(room.phase, 'lobby');
  assert.strictEqual(room.players.length, 5);
  assert.deepStrictEqual(room.quests, []);
  assert.deepStrictEqual(room.votes, {});
  assert.strictEqual(room.team, null);
  assert.strictEqual(room.gameId, null);
  assert.ok(room.players.every((p) => p.role === null && p.ready === false));
  assert.ok(go(room, 0, 'reset').error, 'reset is refused in the lobby');
  must(go(room, 0, 'start'));
});
