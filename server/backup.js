// Phones hold an encrypted copy of the game so it survives a server restart.
// Only the server can read or make one: AES-256-GCM keyed from STATE_SECRET.
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const BLOCK = 1024;

function createBackup(secret) {
  if (!secret) return { enabled: false, seal: () => null, open: () => null };
  const key = crypto.createHash('sha256').update(secret).digest();

  function seal(room) {
    const players = room.players.map(({ socketId, ...rest }) => rest);
    const body = zlib.deflateRawSync(JSON.stringify({ savedAt: Date.now(), room: { ...room, players } }));
    // Padded so the length can't hint at which cards were played.
    const padded = Buffer.alloc(Math.ceil((body.length + 4) / BLOCK) * BLOCK);
    padded.writeUInt32BE(body.length, 0);
    body.copy(padded, 4);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(padded), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  function open(text) {
    try {
      const raw = Buffer.from(text, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
      decipher.setAuthTag(raw.subarray(12, 28));
      const padded = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
      const body = padded.subarray(4, 4 + padded.readUInt32BE(0));
      const { savedAt, room } = JSON.parse(zlib.inflateRawSync(body, { maxOutputLength: 1_000_000 }));
      if (Date.now() - savedAt > MAX_AGE_MS) return null;
      room.players.forEach((p) => { p.socketId = null; p.connected = false; p.offlineSince = Date.now(); });
      return room;
    } catch {
      return null;
    }
  }

  return { enabled: true, seal, open };
}

module.exports = { createBackup };
