const { OFFLINE_GRACE_MS, addPlayer, removePlayer, actingHost, act, viewFor } = require('./game.js');

const RESTORE_SETTLE_MS = 2000;
const TOKEN = /^[A-Za-z0-9-]{20,64}$/;

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(/[\p{C}\s]+/gu, ' ').trim()).slice(0, 20).join('').trim();
}
const cleanCode = (value) => (typeof value === 'string' ? value.trim().toUpperCase().slice(0, 5) : '');

module.exports = function registerSocketHandlers(io, store, backup) {
  const claims = new Map(); // `${code}:${playerId}` -> { socketId, token, name }

  const socketOf = (player) => (player.socketId ? io.sockets.sockets.get(player.socketId) : undefined);
  const claimsFor = (room) => room.players
    .filter((p) => claims.has(`${room.code}:${p.id}`))
    .map((p) => ({ playerId: p.id, name: p.name }));

  function broadcast(room) {
    const copy = backup.seal(room);
    const now = Date.now();
    for (const player of room.players) {
      const socket = socketOf(player);
      if (!socket) continue;
      const view = viewFor(room, player, now);
      if (view.isHost) view.claims = claimsFor(room);
      socket.emit('state', view, copy);
    }
  }

  function detach(player) {
    player.connected = false;
    player.offlineSince = Date.now();
    player.socketId = null;
  }

  function current(socket) {
    const { code, playerId } = socket.data;
    const room = code && store.get(code);
    const player = room && room.players.find((p) => p.id === playerId);
    return player && player.socketId === socket.id ? { room, player } : null;
  }

  function dropFromSeat(socket) {
    const seat = current(socket);
    if (!seat) return;
    detach(seat.player);
    broadcast(seat.room);
  }

  function attach(socket, room, player) {
    const already = current(socket);
    if (already && already.player !== player) dropFromSeat(socket);
    const old = socketOf(player);
    if (old && old !== socket) {
      old.data = {};
      old.emit('replaced');
      old.disconnect();
    }
    player.socketId = socket.id;
    player.connected = true;
    player.left = false;
    socket.data = { ...socket.data, code: room.code, playerId: player.id };
    broadcast(room);
    return { ok: true, code: room.code };
  }

  function clearClaim(socket) {
    const key = socket.data.claim;
    if (!key) return;
    socket.data.claim = null;
    if (claims.get(key)?.socketId !== socket.id) return;
    claims.delete(key);
    const room = store.get(key.split(':')[0]);
    if (room) broadcast(room);
  }

  const handlers = {
    // The phone picks its own secret token, so repeating a create or join gives back the same seat.
    create(socket, { name, token }) {
      name = cleanName(name);
      if (!name) return { error: 'Enter your name.' };
      if (!TOKEN.test(token)) return { error: 'Something went wrong. Reload the page.' };
      const room = store.findByHostToken(token) || store.create(name, token);
      if (!room) return { error: 'The server is full right now. Try again later.' };
      return attach(socket, room, room.players.find((p) => p.token === token));
    },

    join(socket, { code, name, token }) {
      code = cleanCode(code);
      name = cleanName(name);
      if (!name) return { error: 'Enter your name.' };
      if (!TOKEN.test(token)) return { error: 'Something went wrong. Reload the page.' };
      const room = store.get(code);
      if (!room) return { error: `No game found with code ${code || '(blank)'}. Check it with the host.` };
      const mine = room.players.find((p) => p.token === token);
      if (mine) return attach(socket, room, mine);
      const result = addPlayer(room, name, token);
      return result.error ? result : attach(socket, room, result.player);
    },

    resume(socket, { code, token, version, copy }) {
      code = cleanCode(code);
      let room = store.get(code);
      if (backup.enabled && (!room || room.version < version)) {
        if (typeof copy !== 'string') return { needCopy: true };
        const restored = backup.open(copy);
        if (restored && restored.code === code && restored.players.some((p) => p.token === token)) {
          room = store.restore(restored) || room;
        }
      }
      const player = room && room.players.find((p) => p.token === token);
      if (!player) return { gone: true, error: room ? 'You are no longer in that game.' : 'That game has ended.' };
      return attach(socket, room, player);
    },

    // Someone lost their phone or browser mid-game. The host confirms it is really them.
    claim(socket, { code, name, token }) {
      const room = store.get(cleanCode(code));
      name = cleanName(name).toLocaleLowerCase();
      const player = room && room.players.find((p) => p.name.toLocaleLowerCase() === name);
      if (!player || player.connected || !TOKEN.test(token)) return { error: 'That seat is not free.' };
      if (current(socket)) return { error: 'You are already in a game.' };
      clearClaim(socket);
      const key = `${room.code}:${player.id}`;
      const previous = claims.get(key);
      if (previous) io.to(previous.socketId).emit('claim:denied');
      claims.set(key, { socketId: socket.id, token });
      socket.data.claim = key;
      broadcast(room);
      return { ok: true };
    },

    answerClaim(socket, { playerId, allow }) {
      const seat = current(socket);
      if (!seat || actingHost(seat.room) !== seat.player) return { error: 'Only the host can do that.' };
      const key = `${seat.room.code}:${playerId}`;
      const claim = claims.get(key);
      const player = seat.room.players.find((p) => p.id === playerId);
      claims.delete(key);
      const claimant = claim && io.sockets.sockets.get(claim.socketId);
      if (claimant) claimant.data.claim = null;
      if (allow === true && claimant && player && !player.connected) {
        player.token = claim.token;
        seat.room.version++;
        claimant.emit('claim:approved');
        attach(claimant, seat.room, player);
      } else {
        if (claimant) claimant.emit('claim:denied');
        broadcast(seat.room);
      }
      return { ok: true };
    },

    act(socket, action) {
      const seat = current(socket);
      if (!seat) return { resync: true, error: 'Reconnecting. Try again in a second.' };
      const { room, player } = seat;
      // After a restart, give every phone a moment to hand over its copy so the newest one wins.
      if (room.restoredAt && Date.now() - room.restoredAt < RESTORE_SETTLE_MS) {
        return { error: 'Restoring the game. Try again in a second.' };
      }
      const before = room.players;
      const result = act(room, player, action);
      if (result.ok) {
        for (const gone of before.filter((p) => !room.players.includes(p))) {
          const goneSocket = socketOf(gone);
          if (goneSocket) {
            goneSocket.data = {};
            goneSocket.emit('removed');
          }
        }
        broadcast(room);
      }
      return result;
    },

    leave(socket) {
      const seat = current(socket);
      if (!seat) return { ok: true };
      const { room, player } = seat;
      socket.data = {};
      if (room.phase === 'lobby') {
        removePlayer(room, player.id);
        if (!room.players.length) {
          store.delete(room.code);
          return { ok: true };
        }
      } else {
        detach(player);
        player.left = true;
        room.version++;
      }
      broadcast(room);
      return { ok: true };
    },
  };

  io.on('connection', (socket) => {
    let budget = 40;
    let refilledAt = Date.now();

    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event, (payload, reply) => {
        const respond = typeof reply === 'function' ? reply : () => {};
        const now = Date.now();
        budget = Math.min(40, budget + ((now - refilledAt) / 1000) * 10);
        refilledAt = now;
        if (budget < 1) return respond({ error: 'Slow down a little.' });
        budget--;
        try {
          respond(handler(socket, payload && typeof payload === 'object' ? payload : {}));
        } catch (err) {
          console.error(`Error handling "${event}"`, err);
          respond({ error: 'Something went wrong. Try again.' });
        }
      });
    }

    socket.on('disconnect', () => {
      try {
        const seat = current(socket);
        clearClaim(socket);
        dropFromSeat(socket);
        if (seat) {
          // Once the grace period passes, the host needs to see the "continue without them" button.
          setTimeout(() => {
            if (store.get(seat.room.code)?.players.some((p) => p.id === seat.player.id && !p.connected)) {
              broadcast(store.get(seat.room.code));
            }
          }, OFFLINE_GRACE_MS + 100).unref();
        }
      } catch (err) {
        console.error('Error handling disconnect', err);
      }
    });
  });
};
