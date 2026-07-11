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
    localStorage.setItem('avalon:name', document.getElementById('hostName')?.value || document.getElementById('playerName')?.value || 'Player');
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
    localStorage.setItem('avalon:name', document.getElementById('hostName')?.value || document.getElementById('playerName')?.value || 'Player');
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

let myPlayerIndex = -1;
let latestPlayers = [];

function renderProposing(state, leaderIndex, questNumber, teamSize) {
  const app = document.getElementById('app');
  const isLeader = myPlayerIndex === leaderIndex;
  if (!isLeader) {
    app.innerHTML = `<div class="lobby"><p>${state.players[leaderIndex].name} is proposing a team of ${teamSize} for quest ${questNumber}...</p></div>`;
    return;
  }
  const checkboxes = state.players.map((p, i) =>
    `<label><input type="checkbox" class="teamPick" value="${i}"> ${p.name}</label>`).join('<br>');
  app.innerHTML = `
    <div class="lobby">
      <h2>Propose a team of ${teamSize} (Quest ${questNumber})</h2>
      ${checkboxes}
      <button id="proposeBtn">Propose</button>
    </div>
  `;
  document.getElementById('proposeBtn').addEventListener('click', () => {
    const picked = Array.from(document.querySelectorAll('.teamPick:checked')).map((el) => Number(el.value));
    if (picked.length !== teamSize) { alert(`Pick exactly ${teamSize} players.`); return; }
    socket.emit('leader:propose', { code: localStorage.getItem('avalon:code'), teamPlayerIndexes: picked });
  });
}

function renderVoting(state, teamPlayerIndexes) {
  const app = document.getElementById('app');
  const names = teamPlayerIndexes.map((i) => state.players[i].name).join(', ');
  app.innerHTML = `
    <div class="lobby">
      <h2>Proposed team: ${names}</h2>
      <button id="approveBtn">Approve</button>
      <button id="rejectBtn">Reject</button>
    </div>
  `;
  document.getElementById('approveBtn').addEventListener('click', () => submitVote(true));
  document.getElementById('rejectBtn').addEventListener('click', () => submitVote(false));
}

function submitVote(approve) {
  socket.emit('player:vote', { code: localStorage.getItem('avalon:code'), approve });
  document.getElementById('app').innerHTML = '<div class="lobby"><p>Vote submitted. Waiting for others...</p></div>';
}

function initGame() {
  const code = localStorage.getItem('avalon:code');
  const token = localStorage.getItem('avalon:token');
  if (!code || !token) { window.location.href = '/'; return; }

  socket.emit('player:reconnect', { code, reconnectToken: token });

  socket.on('room:state', (state) => {
    latestPlayers = state.players;
    myPlayerIndex = state.players.findIndex((p) => p.name === localStorage.getItem('avalon:name'));
    if (state.phase === 'lobby') renderLobby(state);
  });

  socket.on('proposal:new', ({ leaderIndex, questNumber, teamSize, teamPlayerIndexes }) => {
    renderVoting({ players: latestPlayers }, teamPlayerIndexes);
  });

  socket.on('proposal:result', ({ approved, votes }) => {
    const summary = Object.entries(votes).map(([name, v]) => `${name}: ${v ? 'Approve' : 'Reject'}`).join(', ');
    document.getElementById('app').innerHTML = `<div class="lobby"><p>${approved ? 'Approved' : 'Rejected'} — ${summary}</p></div>`;
  });

  socket.on('proposal:rejected-next-leader', ({ leaderIndex, questNumber, teamSize }) => {
    renderProposing({ players: latestPlayers }, leaderIndex, questNumber, teamSize);
  });

  socket.on('role:yours', (role) => {
    renderRoleReveal(role);
  });

  socket.on('error:message', ({ message }) => {
    alert(message);
    window.location.href = '/';
  });
}
