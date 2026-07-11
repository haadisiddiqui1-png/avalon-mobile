// public/js/client.js
const socket = io();

function readOptionalRoles() {
  return {
    percival: document.getElementById('percival').checked,
    mordred: document.getElementById('mordred').checked,
    morgana: document.getElementById('morgana').checked,
    oberon: document.getElementById('oberon').checked,
  };
}

function initHostSetup() {
  const slider = document.getElementById('playerCount');
  const countLabel = document.getElementById('countLabel');
  slider.addEventListener('input', () => { countLabel.textContent = slider.value; });

  document.getElementById('createBtn').addEventListener('click', () => {
    socket.emit('host:create', {
      hostName: document.getElementById('hostName').value || 'Host',
      playerCount: Number(slider.value),
      optionalRoles: readOptionalRoles(),
    });
  });

  socket.on('room:joined', ({ code, reconnectToken }) => {
    localStorage.setItem('avalon:code', code);
    localStorage.setItem('avalon:token', reconnectToken);
    localStorage.setItem('avalon:isHost', 'true');
    window.location.href = '/game.html';
  });

  socket.on('error:message', ({ message }) => {
    document.getElementById('validationError').textContent = message;
  });
}

function initJoin() {
  document.getElementById('joinBtn').addEventListener('click', () => {
    const code = document.getElementById('roomCode').value.toUpperCase();
    socket.emit('player:join', { code, name: document.getElementById('playerName').value || 'Player' });
  });

  socket.on('room:joined', ({ code, reconnectToken }) => {
    localStorage.setItem('avalon:code', code);
    localStorage.setItem('avalon:token', reconnectToken);
    localStorage.setItem('avalon:isHost', 'false');
    window.location.href = '/game.html';
  });

  socket.on('error:message', ({ message }) => {
    document.getElementById('joinError').textContent = message;
  });
}

function renderLobby(state) {
  const app = document.getElementById('app');
  const rows = state.players.map((p) => `<li>${p.name} ${p.connected ? '' : '(disconnected)'}</li>`).join('');
  const isHost = localStorage.getItem('avalon:isHost') === 'true';
  const startControl = isHost
    ? '<button id="startBtn">Start Game</button>'
    : '<p>Waiting for the host to start...</p>';
  app.innerHTML = `
    <div class="lobby">
      <h1>Room ${localStorage.getItem('avalon:code')}</h1>
      <ul>${rows}</ul>
      ${startControl}
    </div>
  `;
  if (isHost) {
    document.getElementById('startBtn').addEventListener('click', () => {
      socket.emit('host:start', { code: localStorage.getItem('avalon:code') });
    });
  }
}

function renderRoleReveal(role) {
  const app = document.getElementById('app');
  const knownList = role.seesPlayerNames.length
    ? `<p>You know: ${role.seesPlayerNames.join(', ')}</p>` : '';
  const ambiguousList = role.seesAsAmbiguousNames.length
    ? `<p>One of these is Merlin: ${role.seesAsAmbiguousNames.join(', ')}</p>` : '';
  app.innerHTML = `
    <div class="role-reveal">
      <div class="role-card" id="roleCard">
        <h2>${role.role.toUpperCase()}</h2>
        <p>You are ${role.alignment === 'good' ? 'GOOD' : 'EVIL'}</p>
        ${knownList}
        ${ambiguousList}
        <button id="hideBtn">Hide</button>
      </div>
    </div>
  `;
  document.getElementById('hideBtn').addEventListener('click', () => {
    app.innerHTML = '<button id="peekBtn">Tap to view your role again</button>';
    document.getElementById('peekBtn').addEventListener('click', () => renderRoleReveal(role));
  });
}

function initGame() {
  const code = localStorage.getItem('avalon:code');
  const token = localStorage.getItem('avalon:token');
  if (!code || !token) { window.location.href = '/'; return; }

  socket.emit('player:reconnect', { code, reconnectToken: token });

  socket.on('room:state', (state) => {
    if (state.phase === 'lobby') renderLobby(state);
  });

  socket.on('role:yours', (role) => {
    renderRoleReveal(role);
  });

  socket.on('error:message', ({ message }) => {
    alert(message);
    window.location.href = '/';
  });
}
