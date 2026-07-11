// server/socketHandlers.js
const { createRoom, joinRoom, getRoom, findPlayerByToken } = require('./rooms.js');
const { validateOptionalRoles, assignRoles, computeKnowledge } = require('./roleConfig.js');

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
      socket.emit('room:joined', { code, reconnectToken: room.players[0].reconnectToken });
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
      socket.emit('room:joined', { code, reconnectToken: player.reconnectToken });
      broadcastState(io, getRoom(code));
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
      socket.emit('room:joined', { code, reconnectToken });
      if (player.role) {
        const knowledge = computeKnowledge(room.players.map((p) => p.role));
        const index = room.players.indexOf(player);
        socket.emit('role:yours', buildRolePayload(room, index, knowledge[index]));
      }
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

function buildRolePayload(room, playerIndex, knowledge) {
  const player = room.players[playerIndex];
  const playerNames = room.players.map((p) => p.name);
  return {
    role: player.role.role,
    alignment: player.role.alignment,
    assassinDuty: player.role.assassinDuty,
    seesPlayerNames: knowledge.seesPlayerIndexes.map((i) => playerNames[i]),
    seesAsAmbiguousNames: knowledge.seesAsAmbiguous.map((i) => playerNames[i]),
  };
}
