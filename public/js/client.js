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

const EVIL_COUNT_BY_PLAYERS = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4, 11: 4, 12: 4, 13: 4, 14: 5 };

function initHostSetup() {
  const slider = document.getElementById('playerCount');
  const countLabel = document.getElementById('countLabel');
  const evilCountLabel = document.getElementById('evilCountLabel');
  const updateEvilCount = () => { evilCountLabel.textContent = EVIL_COUNT_BY_PLAYERS[Number(slider.value)]; };
  slider.addEventListener('input', () => { countLabel.textContent = slider.value; updateEvilCount(); });
  updateEvilCount();

  document.getElementById('createBtn').addEventListener('click', () => {
    const hostName = document.getElementById('hostName').value.trim();
    if (!hostName) {
      document.getElementById('validationError').textContent = 'Please enter your name.';
      return;
    }
    socket.emit('host:create', {
      hostName,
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
    const name = document.getElementById('playerName').value.trim();
    if (!name) {
      document.getElementById('joinError').textContent = 'Please enter your name.';
      return;
    }
    socket.emit('player:join', { code, name });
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

const ROLE_DESCRIPTIONS = {
  merlin: 'You know who the Evil players are. Guide Good without giving yourself away — if Good wins 3 quests, the Assassin gets one guess at who you are, and a correct guess flips the win to Evil.',
  percival: 'You know who Merlin is (or, if Morgana is in play, you see two candidates and can\'t tell which is the real Merlin). Help protect Merlin\'s identity without confirming it to Evil.',
  servant: 'You have no special knowledge. Vote on teams and complete quests honestly to help Good win 3 quests.',
  mordred: 'You are Evil, and you know the other Evil players (except Oberon, if in play). You are hidden from Merlin\'s sight — Merlin cannot see that you are Evil.',
  morgana: 'You are Evil, and you know the other Evil players (except Oberon, if in play). You appear to Percival as a possible Merlin, creating confusion about who the real Merlin is.',
  oberon: 'You are Evil, but you do not know who the other Evil players are, and they do not know you. You must sabotage quests without any team coordination.',
  minion: 'You are Evil, and you know the other Evil players (except Oberon, if in play). Sabotage quests and vote to help Evil fail 3 quests or force 5 rejected proposals.',
  assassin: 'You are Evil, and you know the other Evil players (except Oberon, if in play). If Good completes 3 successful quests, you get one guess at who Merlin is — guess correctly and Evil wins anyway.',
};

function roleCardMarkup(role) {
  const knownList = role.seesPlayerNames.length
    ? `<p>You know: ${role.seesPlayerNames.join(', ')}</p>` : '';
  const ambiguousList = role.seesAsAmbiguousNames.length
    ? `<p>One of these is Merlin: ${role.seesAsAmbiguousNames.join(', ')}</p>` : '';
  const assassinDutyNote = role.assassinDuty
    ? '<p>No optional Evil roles are in play, so you also carry the Assassin\'s duty: if Good completes 3 quests, you get one guess at who Merlin is.</p>'
    : '';
  const description = ROLE_DESCRIPTIONS[role.role] || '';
  return `
    <h2>${role.role.toUpperCase()}</h2>
    <p>You are ${role.alignment === 'good' ? 'GOOD' : 'EVIL'}</p>
    <p class="role-description">${description}</p>
    ${knownList}
    ${ambiguousList}
    ${assassinDutyNote}
  `;
}

function renderRoleReveal(role, onContinue) {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="role-reveal">
      <div class="role-card" id="roleCard">
        ${roleCardMarkup(role)}
        <button id="continueBtn">Continue</button>
      </div>
    </div>
  `;
  document.getElementById('continueBtn').addEventListener('click', () => {
    addRoleViewButton(role);
    onContinue();
  });
}

// Persistent "View my role" button, attached to <body> (a sibling of #app) so that
// re-rendering #app on every phase transition doesn't wipe it out.
function addRoleViewButton(role) {
  if (document.getElementById('viewRoleBtn')) return;
  const btn = document.createElement('button');
  btn.id = 'viewRoleBtn';
  btn.textContent = 'View my role';
  btn.style.cssText = 'position:fixed;top:8px;right:8px;z-index:900;';
  btn.addEventListener('click', () => showRoleOverlay(role));
  document.body.appendChild(btn);
}

function showRoleOverlay(role) {
  if (document.getElementById('roleOverlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'roleOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);color:#fff;display:flex;align-items:center;justify-content:center;z-index:1000;';
  overlay.innerHTML = `
    <div class="role-card">
      ${roleCardMarkup(role)}
      <button id="closeRoleOverlayBtn">Close</button>
    </div>
  `;
  document.body.appendChild(overlay);
  document.getElementById('closeRoleOverlayBtn').addEventListener('click', () => overlay.remove());
}

// --- Acknowledgment gate: used by the role-reveal screen and by proposal/quest result
// screens so a phase-transition event that arrives while the player hasn't yet clicked
// "Continue" is buffered instead of silently overwriting what they're reading.
let awaitingAck = false;
let bufferedPhaseEvent = null;
let gateWaitingMessage = 'Waiting for the game to continue...';

function gate(renderGatedScreen, waitingMessage) {
  awaitingAck = true;
  bufferedPhaseEvent = null;
  gateWaitingMessage = waitingMessage || 'Waiting for the game to continue...';
  renderGatedScreen(continueFromGate);
}

function continueFromGate() {
  awaitingAck = false;
  if (bufferedPhaseEvent) {
    const next = bufferedPhaseEvent;
    bufferedPhaseEvent = null;
    next();
  } else {
    document.getElementById('app').innerHTML = `<div class="lobby"><p>${gateWaitingMessage}</p></div>`;
  }
}

function dispatchPhaseEvent(renderFn) {
  if (awaitingAck) {
    bufferedPhaseEvent = renderFn;
  } else {
    renderFn();
  }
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
      <button id="exitTurnBtn" class="exit-turn-button">Exit Game</button>
    </div>
  `;
  document.getElementById('proposeBtn').addEventListener('click', () => {
    const picked = Array.from(document.querySelectorAll('.teamPick:checked')).map((el) => Number(el.value));
    if (picked.length !== teamSize) { alert(`Pick exactly ${teamSize} players.`); return; }
    socket.emit('leader:propose', { code: localStorage.getItem('avalon:code'), teamPlayerIndexes: picked });
  });
  document.getElementById('exitTurnBtn').addEventListener('click', () => {
    if (!confirm('Exit and pass leadership to the next player?')) return;
    socket.emit('player:exitTurn', { code: localStorage.getItem('avalon:code') });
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
      <button id="exitTurnBtn" class="exit-turn-button">Exit Game</button>
    </div>
  `;
  document.getElementById('guessBtn').addEventListener('click', () => {
    const picked = document.querySelector('input[name="guess"]:checked');
    if (!picked) { alert('Pick a player first.'); return; }
    socket.emit('assassin:guess', { code: localStorage.getItem('avalon:code'), guessedPlayerIndex: Number(picked.value) });
  });
  document.getElementById('exitTurnBtn').addEventListener('click', () => {
    if (!confirm('Exit and let Good win the game?')) return;
    socket.emit('player:exitTurn', { code: localStorage.getItem('avalon:code') });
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

  socket.on('room:joined', ({ you }) => {
    if (you) myPlayerIndex = you.index;
  });

  socket.on('room:state', (state) => {
    latestPlayers = state.players;
    if (state.phase === 'lobby') renderLobby(state);
  });

  socket.on('proposal:new', ({ leaderIndex, questNumber, teamSize, teamPlayerIndexes }) => {
    dispatchPhaseEvent(() => renderVoting({ players: latestPlayers }, teamPlayerIndexes));
  });

  socket.on('proposal:result', ({ approved, votes }) => {
    const summary = Object.entries(votes).map(([name, v]) => `${name}: ${v ? 'Approve' : 'Reject'}`).join(', ');
    gate((cont) => {
      document.getElementById('app').innerHTML = `<div class="lobby"><p>${approved ? 'Approved' : 'Rejected'} — ${summary}</p><button id="continueResultBtn">Continue</button></div>`;
      document.getElementById('continueResultBtn').addEventListener('click', cont);
    }, 'Waiting for the next round...');
  });

  socket.on('proposal:rejected-next-leader', ({ leaderIndex, questNumber, teamSize }) => {
    dispatchPhaseEvent(() => renderProposing({ players: latestPlayers }, leaderIndex, questNumber, teamSize));
  });

  socket.on('role:yours', (role) => {
    myAlignment = role.alignment;
    myRolePayload = role;
    if (role.isReconnectRestore) {
      // Reconnect restore: the player already saw/acknowledged their role before. Just
      // store it (so the "View my role" overlay still works) and let whatever phase
      // event the server also re-emits render normally, without gating behind Continue.
      return;
    }
    gate((cont) => renderRoleReveal(role, cont), 'Waiting for the game to start...');
  });

  socket.on('assassin:phase-begin', () => {
    dispatchPhaseEvent(() => renderAssassinPhase(myPlayerIndex, latestPlayers, myRolePayload));
  });

  socket.on('game:ended', (result) => {
    pendingEndResult = result;
    dispatchPhaseEvent(tryRenderEndScreen);
  });

  socket.on('game:finalReveal', (finalReveal) => {
    pendingFinalReveal = finalReveal;
    dispatchPhaseEvent(tryRenderEndScreen);
  });

  socket.on('quest:begin', ({ teamPlayerIndexes }) => {
    dispatchPhaseEvent(() => {
      currentTeamPlayerIndexes = teamPlayerIndexes;
      renderQuesting(myPlayerIndex, teamPlayerIndexes);
    });
  });

  socket.on('quest:result', ({ questNumber, success, failCount }) => {
    gate((cont) => {
      document.getElementById('app').innerHTML = `<div class="lobby"><p>Quest ${questNumber}: ${success ? 'Success' : 'Fail'} (${failCount} fail card${failCount === 1 ? '' : 's'})</p><button id="continueResultBtn">Continue</button></div>`;
      document.getElementById('continueResultBtn').addEventListener('click', cont);
    }, 'Waiting for the next round...');
  });

  socket.on('error:message', ({ message, fatal }) => {
    if (fatal) {
      alert(message);
      window.location.href = '/';
      return;
    }
    showInlineError(message);
  });
}

// Recoverable in-game errors (e.g. "not enough players to start", "wrong team size")
// show as a dismissing banner instead of kicking the player back to the landing page.
function showInlineError(message) {
  let banner = document.getElementById('inGameError');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'inGameError';
    banner.className = 'in-game-error-banner';
    document.body.appendChild(banner);
  }
  banner.textContent = message;
  banner.style.display = 'block';
  clearTimeout(showInlineError._timer);
  showInlineError._timer = setTimeout(() => { banner.style.display = 'none'; }, 4000);
}
