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
let myAlignment = null; // set in the role:yours handler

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

function renderQuesting(myPlayerIndex, teamPlayerIndexes) {
  const app = document.getElementById('app');
  if (!teamPlayerIndexes.includes(myPlayerIndex)) {
    app.innerHTML = '<div class="lobby"><p>Waiting for the quest team to submit their cards...</p></div>';
    return;
  }
  app.innerHTML = `
    <div class="lobby">
      <h2>Submit your quest card</h2>
      <button id="successBtn">Success</button>
      <button id="failBtn" ${myAlignment === 'good' ? 'disabled' : ''}>Fail</button>
    </div>
  `;
  document.getElementById('successBtn').addEventListener('click', () => submitCard(false));
  document.getElementById('failBtn').addEventListener('click', () => submitCard(true));
}

function submitCard(fail) {
  socket.emit('quest:submitCard', { code: localStorage.getItem('avalon:code'), fail });
  document.getElementById('app').innerHTML = '<div class="lobby"><p>Card submitted. Waiting for the rest of the team...</p></div>';
}

function renderAssassinPhase(myPlayerIndex, players, myRole) {
  const app = document.getElementById('app');
  const isAssassin = myRole && (myRole.role === 'assassin' || myRole.assassinDuty);
  if (!isAssassin) {
    app.innerHTML = '<div class="lobby"><p>Good has completed 3 quests. The Assassin is deciding who Merlin is...</p></div>';
    return;
  }
  const options = players.map((p, i) => `<label><input type="radio" name="guess" value="${i}"> ${p.name}</label>`).join('<br>');
  app.innerHTML = `
    <div class="lobby">
      <h2>Who is Merlin?</h2>
      ${options}
      <button id="guessBtn">Confirm Guess</button>
    </div>
  `;
  document.getElementById('guessBtn').addEventListener('click', () => {
    const picked = document.querySelector('input[name="guess"]:checked');
    if (!picked) { alert('Pick a player first.'); return; }
    socket.emit('assassin:guess', { code: localStorage.getItem('avalon:code'), guessedPlayerIndex: Number(picked.value) });
  });
}

function renderEndScreen(endResult, finalReveal) {
  const app = document.getElementById('app');
  const rows = finalReveal.players.map((p) => `<li>${p.name} — ${p.role} (${p.alignment})</li>`).join('');
  app.innerHTML = `
    <div class="lobby">
      <h1>${endResult.winner.toUpperCase()} WINS</h1>
      <p>${endResult.reason}</p>
      <ul>${rows}</ul>
    </div>
  `;
}

function initGame() {
  const code = localStorage.getItem('avalon:code');
  const token = localStorage.getItem('avalon:token');
  if (!code || !token) { window.location.href = '/'; return; }

  socket.emit('player:reconnect', { code, reconnectToken: token });

  let currentTeamPlayerIndexes = [];
  let myRolePayload = null;
  let pendingEndResult = null;
  let pendingFinalReveal = null;

  function tryRenderEndScreen() {
    if (pendingEndResult && pendingFinalReveal) {
      renderEndScreen(pendingEndResult, pendingFinalReveal);
    }
  }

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
    myAlignment = role.alignment;
    myRolePayload = role;
    renderRoleReveal(role);
  });

  socket.on('assassin:phase-begin', () => {
    renderAssassinPhase(myPlayerIndex, latestPlayers, myRolePayload);
  });

  socket.on('game:ended', (result) => {
    pendingEndResult = result;
    tryRenderEndScreen();
  });

  socket.on('game:finalReveal', (finalReveal) => {
    pendingFinalReveal = finalReveal;
    tryRenderEndScreen();
  });

  socket.on('quest:begin', ({ teamPlayerIndexes }) => {
    currentTeamPlayerIndexes = teamPlayerIndexes;
    renderQuesting(myPlayerIndex, teamPlayerIndexes);
  });

  socket.on('quest:result', ({ questNumber, success, failCount }) => {
    document.getElementById('app').innerHTML = `<div class="lobby"><p>Quest ${questNumber}: ${success ? 'Success' : 'Fail'} (${failCount} fail card${failCount === 1 ? '' : 's'})</p></div>`;
  });

  socket.on('error:message', ({ message }) => {
    alert(message);
    window.location.href = '/';
  });
}
