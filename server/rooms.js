const crypto = require('node:crypto');
const { createRoom } = require('./game.js');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
const MAX_ROOMS = 1000;
const EMPTY_ROOM_MS = 60 * 60 * 1000;

class RoomStore {
  constructor() {
    this.rooms = new Map();
  }

  get(code) {
    return this.rooms.get(code);
  }

  create(hostName, token) {
    if (this.rooms.size >= MAX_ROOMS) return null;
    let code;
    do {
      code = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    const room = createRoom(code, hostName, token);
    this.rooms.set(code, room);
    return room;
  }

  findByHostToken(token) {
    for (const room of this.rooms.values()) {
      if (room.players.some((p) => p.token === token && p.id === room.hostId)) return room;
    }
    return undefined;
  }

  // Puts a restored copy in place if it is newer than what we have. Every copy was written by
  // this server, so a higher version is always the later state of the same game.
  restore(copy) {
    const current = this.rooms.get(copy.code);
    if (current) {
      if (current.id !== copy.id || current.version >= copy.version) return current;
      for (const p of copy.players) {
        const live = current.players.find((c) => c.id === p.id);
        if (live && live.token === p.token) {
          p.socketId = live.socketId;
          p.connected = live.connected;
          p.offlineSince = live.offlineSince;
        }
      }
    } else if (this.rooms.size >= MAX_ROOMS) {
      return undefined;
    }
    copy.restoredAt = Date.now();
    this.rooms.set(copy.code, copy);
    return copy;
  }

  delete(code) {
    this.rooms.delete(code);
  }

  sweep(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      if (room.players.every((p) => !p.connected && now - p.offlineSince > EMPTY_ROOM_MS)) this.rooms.delete(code);
    }
  }
}

module.exports = { RoomStore, EMPTY_ROOM_MS };
