// server/socketHandlers.js
const { createRoom, joinRoom, getRoom, findPlayerByToken } = require('./rooms.js');
const { validateOptionalRoles, assignRoles, computeKnowledge } = require('./roleConfig.js');
const { tallyVotes, nextLeaderIndex, checkGameEnd, resolveQuest, scheduleGracePeriodSkip } = require('./gameLogic.js');

const GRACE_PERIOD_MS = 60000;
const graceTimers = new Map(); // code -> timer handle

function startProposingGraceTimer(io, code) {
  const existing = graceTimers.get(code);
  if (existing) clearTimeout(existing);
  graceTimers.set(code, scheduleGracePeriodSkip(() => {
    const currentRoom = getRoom(code);
    if (!currentRoom || currentRoom.phase !== 'proposing') return;
    const leader = currentRoom.players[currentRoom.currentLeaderIndex];
    if (leader.connected) return; // leader is fine, just slow — don't force-skip a connected player
    currentRoom.currentLeaderIndex = nextLeaderIndex(currentRoom.currentLeaderIndex, currentRoom.players.length);
    const nextQuestNumber = currentRoom.questResults.length + 1;
    const nextTeamSize = currentRoom.questTeamSizes[nextQuestNumber - 1];
    io.to(code).emit('proposal:rejected-next-leader', {
      leaderIndex: currentRoom.currentLeaderIndex,
      questNumber: nextQuestNumber,
      teamSize: nextTeamSize,
    });
  }, GRACE_PERIOD_MS));
}

function startAssassinGraceTimer(io, code) {
  const existing = graceTimers.get(code);
  if (existing) clearTimeout(existing);
  graceTimers.set(code, scheduleGracePeriodSkip(() => {
    const currentRoom = getRoom(code);
    if (!currentRoom || currentRoom.phase !== 'assassin') return;
    const assassinPlayer = currentRoom.players.find((p) => p.role.role === 'assassin' || p.role.assassinDuty);
    if (assassinPlayer.connected) return;
    currentRoom.phase = 'ended';
    const result = { ended: true, winner: 'good', reason: 'assassin-timed-out' };
    io.to(code).emit('game:ended', result);
    emitFinalReveal(io, currentRoom);
  }, GRACE_PERIOD_MS));
}

function broadcastState(io, room) {
  io.to(room.code).emit('room:state', {
    phase: room.phase,
    players: room.players.map((p) => ({ name: p.name, connected: p.connected })),
  });
}

module.exports = function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    socket.on('host:create', ({ hostName, playerCount, optionalRoles }) => {
      const validation = validateOptionalRoles(playerCount, optionalRoles);
      if (!validation.valid) {
        socket.emit('error:message', { message: validation.error });
        return;
      }
      const { code, room } = createRoom(hostName, { playerCount, optionalRoles });
      room.players[0].socketId = socket.id;
      room.players[0].connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = room.players[0].reconnectToken;
      socket.emit('room:joined', { code, reconnectToken: room.players[0].reconnectToken, you: { index: 0 } });
      broadcastState(io, room);
    });

    socket.on('player:join', ({ code, name }) => {
      const { player, error } = joinRoom(code, name);
      if (error) {
        socket.emit('error:message', { message: error });
        return;
      }
      player.socketId = socket.id;
      player.connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = player.reconnectToken;
      const room = getRoom(code);
      const index = room.players.indexOf(player);
      socket.emit('room:joined', { code, reconnectToken: player.reconnectToken, you: { index } });
      broadcastState(io, room);
    });

    socket.on('player:reconnect', ({ code, reconnectToken }) => {
      const room = getRoom(code);
      const player = findPlayerByToken(code, reconnectToken);
      if (!room || !player) {
        socket.emit('error:message', { message: 'Could not reconnect to that game.' });
        return;
      }
      player.socketId = socket.id;
      player.connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = reconnectToken;
      const index = room.players.indexOf(player);
      socket.emit('room:joined', { code, reconnectToken, you: { index } });
      if (player.role) {
        const knowledge = computeKnowledge(room.players.map((p) => p.role));
        socket.emit('role:yours', buildRolePayload(room, index, knowledge[index], true));
      }
      reemitCurrentPhase(io, socket, room);
      broadcastState(io, room);
    });

    socket.on('host:start', ({ code }) => {
      const room = getRoom(code);
      if (!room || room.hostId !== room.players.find((p) => p.socketId === socket.id)?.id) return;
      if (room.players.length !== room.settings.playerCount) {
        socket.emit('error:message', { message: `Need ${room.settings.playerCount} players to start (${room.players.length} have joined).` });
        return;
      }
      const assignedRoles = assignRoles(room.settings.playerCount, room.settings.optionalRoles);
      room.players.forEach((player, i) => { player.role = assignedRoles[i]; });
      room.questTeamSizes = require('./roleConfig.js').PLAYER_COUNT_TABLE[room.settings.playerCount].quests;
      room.phase = 'roles';

      const knowledge = computeKnowledge(room.players.map((p) => p.role));
      room.players.forEach((player, i) => {
        io.to(player.socketId).emit('role:yours', buildRolePayload(room, i, knowledge[i]));
      });
      broadcastState(io, room);

      room.phase = 'proposing';
      const firstQuestNumber = room.questResults.length + 1;
      const firstTeamSize = room.questTeamSizes[firstQuestNumber - 1];
      io.to(code).emit('proposal:rejected-next-leader', {
        leaderIndex: room.currentLeaderIndex,
        questNumber: firstQuestNumber,
        teamSize: firstTeamSize,
      });
      startProposingGraceTimer(io, code);
    });

    socket.on('leader:propose', ({ code, teamPlayerIndexes }) => {
      clearTimeout(graceTimers.get(code));
      const room = getRoom(code);
      if (!room) return;
      const requestingPlayer = room.players.find((p) => p.socketId === socket.id);
      if (!requestingPlayer || room.players[room.currentLeaderIndex].id !== requestingPlayer.id) {
        socket.emit('error:message', { message: 'Only the current leader can propose a team.' });
        return;
      }
      const questNumber = room.questResults.length + 1;
      const requiredSize = room.questTeamSizes[questNumber - 1];
      if (teamPlayerIndexes.length !== requiredSize) {
        socket.emit('error:message', { message: `This quest needs exactly ${requiredSize} players.` });
        return;
      }
      room.phase = 'voting';
      room.currentProposal = { questNumber, teamPlayerIndexes, votes: {} };
      io.to(code).emit('proposal:new', {
        leaderIndex: room.currentLeaderIndex,
        questNumber,
        teamSize: requiredSize,
        teamPlayerIndexes,
      });
    });

    socket.on('player:vote', ({ code, approve }) => {
      const room = getRoom(code);
      if (!room || !room.currentProposal) return;
      const voterIndex = room.players.findIndex((p) => p.socketId === socket.id);
      if (voterIndex === -1 || voterIndex in room.currentProposal.votes) return; // ignore dupes
      room.currentProposal.votes[voterIndex] = approve;

      if (Object.keys(room.currentProposal.votes).length === room.players.length) {
        const { approved } = tallyVotes(room.currentProposal.votes);
        const votesByName = {};
        room.players.forEach((p, i) => { votesByName[p.name] = room.currentProposal.votes[i]; });
        io.to(code).emit('proposal:result', { approved, votes: votesByName });

        if (approved) {
          room.rejectCountThisRound = 0;
          room.phase = 'questing';
          io.to(code).emit('quest:begin', {
            questNumber: room.currentProposal.questNumber,
            teamPlayerIndexes: room.currentProposal.teamPlayerIndexes,
          });
        } else {
          room.rejectCountThisRound += 1;
          const gameEnd = checkGameEnd({
            questResults: room.questResults,
            rejectCountThisRound: room.rejectCountThisRound,
          });
          if (gameEnd.ended) {
            room.phase = 'ended';
            io.to(code).emit('game:ended', gameEnd);
            emitFinalReveal(io, room);
            return;
          }
          room.currentLeaderIndex = nextLeaderIndex(room.currentLeaderIndex, room.players.length);
          room.currentProposal = null;
          room.phase = 'proposing';
          const nextQuestNumber = room.questResults.length + 1;
          const nextTeamSize = room.questTeamSizes[nextQuestNumber - 1];
          io.to(code).emit('proposal:rejected-next-leader', {
            leaderIndex: room.currentLeaderIndex,
            questNumber: nextQuestNumber,
            teamSize: nextTeamSize,
          });
          startProposingGraceTimer(io, code);
        }
      }
    });

    socket.on('quest:submitCard', ({ code, fail }) => {
      const room = getRoom(code);
      if (!room || room.phase !== 'questing' || !room.currentProposal) return;
      const playerIndex = room.players.findIndex((p) => p.socketId === socket.id);
      if (!room.currentProposal.teamPlayerIndexes.includes(playerIndex)) return;

      const player = room.players[playerIndex];
      if (player.role.alignment === 'good' && fail) return; // Good can never submit Fail, even if asked to.

      room.currentProposal.cards = room.currentProposal.cards || {};
      if (playerIndex in room.currentProposal.cards) return; // ignore duplicate submits
      room.currentProposal.cards[playerIndex] = fail;

      const teamSize = room.currentProposal.teamPlayerIndexes.length;
      if (Object.keys(room.currentProposal.cards).length === teamSize) {
        const questNumber = room.currentProposal.questNumber;
        const config = require('./roleConfig.js').PLAYER_COUNT_TABLE[room.settings.playerCount];
        const cardsArray = Object.values(room.currentProposal.cards);
        const { success, failCount } = resolveQuest(cardsArray, questNumber, config.twoFailQuest);

        room.questResults.push(success);
        io.to(code).emit('quest:result', { questNumber, success, failCount });

        const gameEnd = checkGameEnd({ questResults: room.questResults, rejectCountThisRound: 0 });
        if (gameEnd.ended) {
          room.phase = 'ended';
          io.to(code).emit('game:ended', gameEnd);
          emitFinalReveal(io, room);
          return;
        }

        const successCount = room.questResults.filter((r) => r === true).length;
        if (successCount >= 3) {
          room.phase = 'assassin';
          io.to(code).emit('assassin:phase-begin', {});
          startAssassinGraceTimer(io, code);
          return;
        }

        room.currentLeaderIndex = nextLeaderIndex(room.currentLeaderIndex, room.players.length);
        room.currentProposal = null;
        room.phase = 'proposing';
        const nextQuestNumber = room.questResults.length + 1;
        const nextTeamSize = room.questTeamSizes[nextQuestNumber - 1];
        io.to(code).emit('proposal:rejected-next-leader', {
          leaderIndex: room.currentLeaderIndex,
          questNumber: nextQuestNumber,
          teamSize: nextTeamSize,
        });
        startProposingGraceTimer(io, code);
      }
    });

    socket.on('assassin:guess', ({ code, guessedPlayerIndex }) => {
      clearTimeout(graceTimers.get(code));
      const room = getRoom(code);
      if (!room || room.phase !== 'assassin') return;
      const guesser = room.players.find((p) => p.socketId === socket.id);
      if (!guesser || !(guesser.role.role === 'assassin' || guesser.role.assassinDuty)) return;

      const guessedPlayer = room.players[guessedPlayerIndex];
      if (!guessedPlayer) {
        socket.emit('error:message', { message: 'Invalid guess.' });
        return;
      }
      const correct = guessedPlayer.role.role === 'merlin';
      room.phase = 'ended';
      const result = {
        ended: true,
        winner: correct ? 'evil' : 'good',
        reason: correct ? 'assassin-correct' : 'assassin-wrong',
      };
      io.to(code).emit('game:ended', result);
      emitFinalReveal(io, room);
    });

    socket.on('disconnect', () => {
      const room = getRoom(socket.data.code);
      if (!room) return;
      const player = room.players.find((p) => p.socketId === socket.id);
      if (player) player.connected = false;
      broadcastState(io, room);
    });
  });
};

function reemitCurrentPhase(io, socket, room) {
  if (room.phase === 'proposing') {
    const questNumber = room.questResults.length + 1;
    const teamSize = room.questTeamSizes[questNumber - 1];
    socket.emit('proposal:rejected-next-leader', {
      leaderIndex: room.currentLeaderIndex,
      questNumber,
      teamSize,
    });
  } else if (room.phase === 'voting' && room.currentProposal) {
    socket.emit('proposal:new', {
      leaderIndex: room.currentLeaderIndex,
      questNumber: room.currentProposal.questNumber,
      teamSize: room.currentProposal.teamPlayerIndexes.length,
      teamPlayerIndexes: room.currentProposal.teamPlayerIndexes,
    });
  } else if (room.phase === 'questing' && room.currentProposal) {
    socket.emit('quest:begin', {
      questNumber: room.currentProposal.questNumber,
      teamPlayerIndexes: room.currentProposal.teamPlayerIndexes,
    });
  } else if (room.phase === 'assassin') {
    socket.emit('assassin:phase-begin', {});
  }
  // phase === 'ended': winner/reason/full role reveal aren't stored on the room object,
  // so we can't reconstruct game:ended/game:finalReveal payloads here. Known gap — see report.
}

function emitFinalReveal(io, room) {
  io.to(room.code).emit('game:finalReveal', {
    players: room.players.map((p) => ({ name: p.name, role: p.role.role, alignment: p.role.alignment })),
  });
}

function buildRolePayload(room, playerIndex, knowledge, isReconnectRestore = false) {
  const player = room.players[playerIndex];
  const playerNames = room.players.map((p) => p.name);
  return {
    role: player.role.role,
    alignment: player.role.alignment,
    assassinDuty: player.role.assassinDuty,
    seesPlayerNames: knowledge.seesPlayerIndexes.map((i) => playerNames[i]),
    seesAsAmbiguousNames: knowledge.seesAsAmbiguous.map((i) => playerNames[i]),
    isReconnectRestore,
  };
}
