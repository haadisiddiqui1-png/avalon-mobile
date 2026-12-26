const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const { RoomStore } = require('./rooms.js');
const { createBackup } = require('./backup.js');
const registerSocketHandlers = require('./socketHandlers.js');

const PUBLIC = path.join(__dirname, '..', 'public');
const ASSETS = {
  'client.js': path.join(PUBLIC, 'js', 'client.js'),
  'style.css': path.join(PUBLIC, 'css', 'style.css'),
  'jost.woff2': path.join(PUBLIC, 'fonts', 'jost.woff2'),
  'barlow-condensed.woff2': path.join(PUBLIC, 'fonts', 'barlow-condensed.woff2'),
  'socket.io.js': path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist', 'socket.io.min.js'),
};

function createApp() {
  const hash = crypto.createHash('sha256');
  for (const file of [...Object.values(ASSETS), path.join(PUBLIC, 'index.html')]) hash.update(fs.readFileSync(file));
  const version = hash.digest('hex').slice(0, 12);
  const fill = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8').replaceAll('__VERSION__', version);
  const page = fill('index.html');
  const worker = fill('sw.js');

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    next();
  });
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  app.get('/', (req, res) => res.set({ 'Cache-Control': 'no-cache', 'X-Avalon': version }).type('html').send(page));
  app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').type('js').send(worker));
  // The version is in the address, so phones can keep these files forever and never get a stale mix.
  app.get('/a/:version/:file', (req, res, next) => {
    const file = Object.hasOwn(ASSETS, req.params.file) && ASSETS[req.params.file];
    if (!file) return next();
    const isCurrent = req.params.version === version;
    res.sendFile(file, { cacheControl: false, headers: {
      'Cache-Control': isCurrent ? 'public, max-age=31536000, immutable' : 'no-store',
    } });
  });
  app.get(['/host.html', '/join.html', '/game.html', '/index.html'], (req, res) => res.redirect('/'));
  app.get('/icon.svg', (req, res) => res.sendFile(path.join(PUBLIC, 'icon.svg'), { maxAge: '7d' }));
  return app;
}

function createServer({ secret = process.env.STATE_SECRET } = {}) {
  const server = http.createServer(createApp());
  const io = new Server(server, {
    serveClient: false,
    pingInterval: 15_000,
    pingTimeout: 10_000,
    maxHttpBufferSize: 64 * 1024,
  });
  const store = new RoomStore();
  const backup = createBackup(secret);
  registerSocketHandlers(io, store, backup);
  setInterval(() => store.sweep(), 60_000).unref();
  return { server, io, store, backup };
}

function start() {
  const { server, io, backup } = createServer();
  if (!backup.enabled) console.warn('STATE_SECRET is not set: games will be lost if this server restarts.');
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log(`Avalon server listening on ${port} (backup ${backup.enabled ? 'on' : 'off'})`));
  process.on('SIGTERM', () => {
    io.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

if (require.main === module) start();

module.exports = { createApp, createServer };
