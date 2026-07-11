// server/rooms.js
const crypto = require('node:crypto');

const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion

function generateCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function makePlayer(name, id) {
  return {
    id,
    name,
    socketId: null,
    reconnectToken: crypto.randomUUID(),
    role: null,
    connected: false,
  };
}

function createRoom(hostName, settings) {
  const code = generateCode();
  const hostPlayer = makePlayer(hostName, crypto.randomUUID());
  const room = {
    code,
    hostId: hostPlayer.id,
    phase: 'lobby',
    players: [hostPlayer],
    settings,
    questTeamSizes: [],
    questResults: [],
    currentLeaderIndex: 0,
    currentProposal: null,
    rejectCountThisRound: 0,
  };
  rooms.set(code, room);
  return { code, room };
}

function joinRoom(code, playerName) {
  const room = rooms.get(code);
  if (!room) return { error: `Room ${code} not found.` };
  if (room.phase !== 'lobby') return { error: 'This game has already started.' };
  if (room.players.length >= room.settings.playerCount) return { error: 'This game is full.' };
  const player = makePlayer(playerName, crypto.randomUUID());
  room.players.push(player);
  return { player };
}

function getRoom(code) {
  return rooms.get(code);
}

function removeRoom(code) {
  rooms.delete(code);
}

function findPlayerByToken(code, reconnectToken) {
  const room = rooms.get(code);
  if (!room) return undefined;
  return room.players.find((p) => p.reconnectToken === reconnectToken);
}

module.exports = { createRoom, joinRoom, getRoom, removeRoom, findPlayerByToken };
