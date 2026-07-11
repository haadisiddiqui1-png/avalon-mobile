// tests/rooms.test.js
const test = require('node:test');
const assert = require('node:assert');
const { createRoom, joinRoom, getRoom, removeRoom, findPlayerByToken } = require('../server/rooms.js');

test('createRoom generates a room with a 5-character code and the host as first player', () => {
  const { code, room } = createRoom('Alice', { playerCount: 5, optionalRoles: { percival: false, mordred: false, morgana: false, oberon: false } });
  assert.strictEqual(code.length, 5);
  assert.strictEqual(room.phase, 'lobby');
  assert.strictEqual(room.players.length, 1);
  assert.strictEqual(room.players[0].name, 'Alice');
  assert.ok(room.players[0].reconnectToken);
  removeRoom(code);
});

test('joinRoom adds a player to an existing room', () => {
  const { code } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  const { player, error } = joinRoom(code, 'Bob');
  assert.strictEqual(error, undefined);
  assert.strictEqual(player.name, 'Bob');
  assert.strictEqual(getRoom(code).players.length, 2);
  removeRoom(code);
});

test('joinRoom errors on unknown room code', () => {
  const { error } = joinRoom('ZZZZZ', 'Bob');
  assert.match(error, /not found/i);
});

test('findPlayerByToken finds a player by their reconnect token', () => {
  const { code, room } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  const token = room.players[0].reconnectToken;
  const found = findPlayerByToken(code, token);
  assert.strictEqual(found.name, 'Alice');
  removeRoom(code);
});

test('joinRoom errors once the room reaches its configured player count', () => {
  const { code } = createRoom('Alice', { playerCount: 2, optionalRoles: {} });
  const first = joinRoom(code, 'Bob');
  assert.strictEqual(first.error, undefined);
  assert.strictEqual(getRoom(code).players.length, 2);
  const second = joinRoom(code, 'Carol');
  assert.match(second.error, /full/i);
  assert.strictEqual(getRoom(code).players.length, 2);
  removeRoom(code);
});

test('removeRoom deletes the room', () => {
  const { code } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  removeRoom(code);
  assert.strictEqual(getRoom(code), undefined);
});
