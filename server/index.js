// server/index.js
const path = require('node:path');
const express = require('express');

function createApp() {
  const app = express();
  app.use(express.static(path.join(__dirname, '..', 'public')));
  return app;
}

function start() {
  const app = createApp();
  const http = require('node:http').createServer(app);
  const { Server } = require('socket.io');
  const io = new Server(http);
  require('./socketHandlers.js')(io);

  const port = process.env.PORT || 3000;
  http.listen(port, () => console.log(`Avalon server listening on ${port}`));
}

if (require.main === module) {
  start();
}

module.exports = { createApp };
