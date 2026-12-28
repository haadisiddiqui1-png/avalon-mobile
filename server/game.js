// The whole game as plain data plus functions. No sockets in here, so every rule is testable.
const crypto = require('node:crypto');
const { PLAYER_COUNT_TABLE, validateOptionalRoles, assignRoles, computeKnowledge } = require('./roleConfig.js');
const { tallyVotes, resolveQuest, nextLeaderIndex, checkGameEnd } = require('./gameLogic.js');

const OFFLINE_GRACE_MS = 30_000;
const MIN_PLAYERS = 5;
const MAX_PLAYERS = 14;
const ROLE_KEYS = ['percival', 'mordred', 'morgana', 'oberon'];

const ok = () => ({ ok: true });
const fail = (error) => ({ error });
const stale = () => ({ error: 'The game has already moved on.', stale: true });

function makePlayer(name, token) {
  return {
    id: crypto.randomUUID(), name, token, socketId: null,
    connected: false, offlineSince: Date.now(), left: false, role: null, ready: false,
  };
}

function createRoom(code, hostName, token) {
  const host = makePlayer(hostName, token);
  return {
    id: crypto.randomUUID(), code, version: 1, turn: 1, phase: 'lobby',
    hostId: host.id, players: [host],
    optionalRoles: { percival: false, mordred: false, morgana: false, oberon: false },
    gameId: null, quests: [], leader: 0, team: null, votes: {}, cards: {}, rejects: 0,
    lastVote: null, end: null,
  };
}

const sameName = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function addPlayer(room, name, token) {
  const existing = room.players.find((p) => sameName(p.name, name));
  if (room.phase !== 'lobby') {
    if (existing && !existing.connected) {
      return { error: `${existing.name} is in this game but offline.`, canClaim: true };
    }
    return fail('This game has already started.');
  }
  if (existing) return fail(`Someone called ${existing.name} is already here. Pick another name.`);
  if (room.players.length >= MAX_PLAYERS) return fail(`This game is full (${MAX_PLAYERS} players).`);
  const player = makePlayer(name, token);
  room.players.push(player);
  room.version++;
  return { player };
}

function removePlayer(room, playerId) {
  room.players = room.players.filter((p) => p.id !== playerId);
  if (room.hostId === playerId && room.players.length) {
    room.hostId = (room.players.find((p) => p.connected) || room.players[0]).id;
  }
  room.version++;
}

const isOverdue = (p, now) => !p.connected && (p.left || now - p.offlineSince >= OFFLINE_GRACE_MS);

// The host keeps control unless they have been gone a while, so a dead host phone can't freeze the game.
function actingHost(room, now = Date.now()) {
  const host = room.players.find((p) => p.id === room.hostId);
  if (host && !isOverdue(host, now)) return host;
  return room.players.find((p) => p.connected) || host || null;
}

// Seats the game is currently waiting on.
function waitingSeats(room) {
  const seats = room.players.map((_, i) => i);
  switch (room.phase) {
    case 'roles': return seats.filter((i) => !room.players[i].ready);
    case 'proposing': return [room.leader];
    case 'voting': return seats.filter((i) => !(i in room.votes));
    case 'questing': return room.team.filter((i) => !(i in room.cards));
    case 'assassin': return seats.filter((i) => room.players[i].role.role === 'assassin');
    default: return [];
  }
}

function setPhase(room, phase) {
  room.phase = phase;
  room.turn++;
}

function endGame(room, winner, reason, guess = null) {
  room.end = { winner, reason, guess };
  setPhase(room, 'ended');
}

function nextProposal(room) {
  room.leader = nextLeaderIndex(room.leader, room.players.length);
  room.team = null;
  setPhase(room, 'proposing');
}

function startGame(room) {
  const count = room.players.length;
  const config = PLAYER_COUNT_TABLE[count];
  const roles = assignRoles(count, room.optionalRoles);
  room.players.forEach((p, i) => { p.role = roles[i]; p.ready = false; });
  room.gameId = crypto.randomUUID();
  room.quests = config.quests.map((size, i) => ({
    size, twoFail: config.twoFailQuest === i + 1, success: null, fails: null, team: null,
  }));
  room.leader = crypto.randomInt(count);
  room.team = null;
  room.votes = {};
  room.cards = {};
  room.rejects = 0;
  room.lastVote = null;
  room.end = null;
  setPhase(room, 'roles');
}

const questIndex = (room) => room.quests.findIndex((q) => q.success === null);

function markReady(room, seat) {
  room.players[seat].ready = true;
  if (room.players.every((p) => p.ready)) setPhase(room, 'proposing');
}

function castVote(room, seat, approve) {
  room.votes[seat] = approve;
  if (Object.keys(room.votes).length < room.players.length) return;

  const { approved } = tallyVotes(room.votes);
  room.lastVote = {
    approved, quest: questIndex(room), leader: room.leader, team: room.team,
    votes: room.players.map((_, i) => room.votes[i]),
  };
  room.votes = {};
  if (approved) {
    room.rejects = 0;
    room.cards = {};
    setPhase(room, 'questing');
    return;
  }
  room.rejects++;
  if (checkGameEnd({ questResults: [], rejectCountThisRound: room.rejects }).ended) {
    endGame(room, 'evil', 'five-rejects');
  } else {
    nextProposal(room);
  }
}

function playCard(room, seat, isFail) {
  room.cards[seat] = isFail;
  if (Object.keys(room.cards).length < room.team.length) return;

  const i = questIndex(room);
  const quest = room.quests[i];
  const { success, failCount } = resolveQuest(Object.values(room.cards), i + 1, quest.twoFail ? i + 1 : null);
  quest.success = success;
  quest.fails = failCount;
  quest.team = room.team;
  room.cards = {};

  const questResults = room.quests.map((q) => q.success);
  if (checkGameEnd({ questResults, rejectCountThisRound: 0 }).ended) endGame(room, 'evil', 'three-fails');
  else if (questResults.filter((r) => r === true).length >= 3) setPhase(room, 'assassin');
  else nextProposal(room);
}

function skipSeat(room, seat) {
  switch (room.phase) {
    case 'roles': markReady(room, seat); break;
    case 'proposing': nextProposal(room); break;
    case 'voting': castVote(room, seat, false); break;
    case 'questing': playCard(room, seat, false); break;
    case 'assassin': endGame(room, 'good', 'assassin-forfeit'); break;
  }
}

// Seats the Assassin already knows are not Merlin. Oberon is left out on purpose, or the list would expose him.
function guessableSeats(room, seat) {
  const known = computeKnowledge(room.players.map((p) => p.role))[seat].seesPlayerIndexes;
  return room.players.map((_, i) => i).filter((i) => i !== seat && !known.includes(i));
}

const ACTIONS = {
  setRoles: { phase: 'lobby', host: true, run(room, seat, { roles }) {
    if (!roles || typeof roles !== 'object') return fail('Something went wrong. Try again.');
    for (const key of ROLE_KEYS) room.optionalRoles[key] = roles[key] === true;
    return ok();
  } },
  remove: { phase: 'lobby', host: true, run(room, seat, { playerId }) {
    const target = room.players.find((p) => p.id === playerId);
    if (!target) return stale();
    if (target === room.players[seat]) return fail('You can\'t remove yourself.');
    removePlayer(room, playerId);
    return ok();
  } },
  start: { phase: 'lobby', host: true, run(room) {
    if (room.players.length < MIN_PLAYERS) return fail(`You need at least ${MIN_PLAYERS} players.`);
    const { valid, error } = validateOptionalRoles(room.players.length, room.optionalRoles);
    if (!valid) return fail(error);
    const offline = room.players.filter((p) => !p.connected).map((p) => p.name);
    if (offline.length) return fail(`Offline: ${offline.join(', ')}. Wait for them or remove them.`);
    startGame(room);
    return ok();
  } },
  ready: { phase: 'roles', run(room, seat) {
    if (!room.players[seat].ready) markReady(room, seat);
    return ok();
  } },
  propose: { phase: 'proposing', run(room, seat, { team }) {
    if (seat !== room.leader) return fail('Only the leader can propose a team.');
    const { size } = room.quests[questIndex(room)];
    const valid = Array.isArray(team) && team.length === size && new Set(team).size === size
      && team.every((i) => Number.isInteger(i) && i >= 0 && i < room.players.length);
    if (!valid) return fail(`Pick exactly ${size} players.`);
    room.team = [...team].sort((a, b) => a - b);
    room.votes = {};
    setPhase(room, 'voting');
    return ok();
  } },
  passLead: { phase: 'proposing', run(room, seat) {
    if (seat !== room.leader) return fail('Only the leader can do that.');
    nextProposal(room);
    return ok();
  } },
  vote: { phase: 'voting', run(room, seat, { approve }) {
    if (typeof approve !== 'boolean') return fail('Something went wrong. Try again.');
    castVote(room, seat, approve);
    return ok();
  } },
  card: { phase: 'questing', run(room, seat, { fail: isFail }) {
    if (typeof isFail !== 'boolean') return fail('Something went wrong. Try again.');
    if (!room.team.includes(seat)) return fail('You are not on this quest.');
    if (seat in room.cards) return ok();
    if (isFail && room.players[seat].role.alignment === 'good') {
      return fail('Good players can only play Success.');
    }
    playCard(room, seat, isFail);
    return ok();
  } },
  guess: { phase: 'assassin', run(room, seat, { seat: target }) {
    if (room.players[seat].role.role !== 'assassin') return fail('Only the Assassin can do that.');
    if (!guessableSeats(room, seat).includes(target)) return fail('Pick a player first.');
    const correct = room.players[target].role.role === 'merlin';
    endGame(room, correct ? 'evil' : 'good', correct ? 'assassin-correct' : 'assassin-wrong', target);
    return ok();
  } },
  forfeit: { phase: 'assassin', run(room, seat) {
    if (room.players[seat].role.role !== 'assassin') return fail('Only the Assassin can do that.');
    endGame(room, 'good', 'assassin-forfeit');
    return ok();
  } },
  skip: { host: true, run(room, _seat, { playerId }) {
    const now = Date.now();
    const seat = waitingSeats(room).find((i) => isOverdue(room.players[i], now)
      && (room.phase === 'assassin' || room.players[i].id === playerId));
    if (seat === undefined) return stale();
    skipSeat(room, seat);
    return ok();
  } },
  reset: { host: true, run(room, seat) {
    if (room.phase === 'lobby') return fail('The game has not started yet.');
    room.hostId = room.players[seat].id;
    room.players = room.players.filter((p) => !p.left);
    room.players.forEach((p) => { p.role = null; p.ready = false; });
    room.gameId = null;
    room.team = null;
    room.quests = [];
    room.votes = {};
    room.cards = {};
    room.rejects = 0;
    room.lastVote = null;
    room.end = null;
    setPhase(room, 'lobby');
    return ok();
  } },
  again: { phase: 'ended', host: true, run(room, seat) {
    room.hostId = room.players[seat].id;
    room.players = room.players.filter((p) => !p.left);
    room.players.forEach((p) => { p.role = null; p.ready = false; });
    room.team = null;
    room.quests = [];
    room.rejects = 0;
    room.lastVote = null;
    room.end = null;
    setPhase(room, 'lobby');
    return ok();
  } },
};

function act(room, player, action) {
  const rule = Object.hasOwn(ACTIONS, action.type) ? ACTIONS[action.type] : null;
  const seat = room.players.indexOf(player);
  if (!rule || seat === -1) return fail('Something went wrong. Try again.');
  // `turn` changes with every phase, so a late or repeated tap can never land on the wrong round.
  if (action.turn !== room.turn || (rule.phase && rule.phase !== room.phase)) return stale();
  if (rule.host && actingHost(room) !== player) return fail('Only the host can do that.');
  const result = rule.run(room, seat, action);
  if (result.ok) room.version++;
  return result;
}

// Everything one player is allowed to know, and nothing else.
function viewFor(room, player, now = Date.now()) {
  const seat = room.players.indexOf(player);
  const isHost = actingHost(room, now) === player;
  const waiting = waitingSeats(room);
  const ended = room.phase === 'ended';
  const view = {
    code: room.code, version: room.version, turn: room.turn, phase: room.phase, gameId: room.gameId,
    you: seat, isHost,
    host: room.players.indexOf(actingHost(room, now)),
    players: room.players.map((p) => ({
      id: p.id, name: p.name, online: p.connected,
      ...(ended ? { role: p.role.role, alignment: p.role.alignment } : {}),
    })),
    optionalRoles: room.optionalRoles,
    quests: room.quests, quest: questIndex(room), leader: room.leader, team: room.team,
    rejects: room.rejects, lastVote: room.lastVote, end: room.end,
    waiting: room.phase === 'assassin' ? [] : waiting,
    myTurn: waiting.includes(seat),
    role: null,
  };
  if (room.phase === 'lobby') {
    const count = room.players.length;
    view.evilCount = PLAYER_COUNT_TABLE[count]?.evil ?? null;
    view.problem = count < MIN_PLAYERS
      ? `Waiting for ${MIN_PLAYERS - count} more. You need at least ${MIN_PLAYERS} players.`
      : validateOptionalRoles(count, room.optionalRoles).error;
  } else {
    const { role, alignment } = player.role;
    const knows = computeKnowledge(room.players.map((p) => p.role))[seat];
    view.role = {
      role, alignment,
      sees: knows.seesPlayerIndexes.map((i) => room.players[i].name),
      maybeMerlin: knows.seesAsAmbiguous.map((i) => room.players[i].name),
    };
  }
  if (room.phase === 'voting' && seat in room.votes) view.myVote = room.votes[seat];
  if (room.phase === 'assassin' && view.myTurn) view.guessable = guessableSeats(room, seat);
  if (isHost) {
    const seatToSkip = waiting.find((i) => isOverdue(room.players[i], now));
    if (seatToSkip !== undefined) {
      const { id, name } = room.players[seatToSkip];
      view.skippable = room.phase === 'assassin' ? { id: null, name: 'The Assassin' } : { id, name };
    }
  }
  return view;
}

module.exports = {
  OFFLINE_GRACE_MS, MIN_PLAYERS, MAX_PLAYERS,
  createRoom, addPlayer, removePlayer, actingHost, waitingSeats, act, viewFor,
};
