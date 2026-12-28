'use strict';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// --- Storage. Falls back to memory when the browser blocks it. ---
const memory = {};
const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(`avalon:${key}`)); } catch { return memory[key] ?? null; }
  },
  set(key, value) {
    memory[key] = value;
    try { localStorage.setItem(`avalon:${key}`, JSON.stringify(value)); } catch { /* memory copy is enough */ }
  },
  clear(key) {
    delete memory[key];
    try { localStorage.removeItem(`avalon:${key}`); } catch { /* nothing stored */ }
  },
};

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const ROLES = {
  merlin: ['Merlin', 'You know who is evil. Steer the good players without being obvious. If good wins three quests, the Assassin gets one guess at who you are.'],
  percival: ['Percival', 'You know who Merlin might be. Protect Merlin, and don\'t give them away.'],
  servant: ['Loyal Servant', 'You have no secret knowledge. Watch the votes, find the evil players and keep them off quests.'],
  assassin: ['Assassin', 'Fail three quests to win. If good wins three quests first, you get one guess at who Merlin is.'],
  mordred: ['Mordred', 'Merlin can\'t see that you are evil. Fail three quests to win.'],
  morgana: ['Morgana', 'You look like Merlin to Percival. Fail three quests to win.'],
  oberon: ['Oberon', 'You don\'t know the other evil players and they don\'t know you. Fail three quests to win.'],
  minion: ['Minion of Mordred', 'You know the other evil players. Fail three quests to win.'],
};
const OPTIONAL = {
  percival: ['Percival', 'Good. Sees Merlin.'],
  morgana: ['Morgana', 'Evil. Looks like Merlin to Percival.'],
  mordred: ['Mordred', 'Evil. Hidden from Merlin.'],
  oberon: ['Oberon', 'Evil. Works alone, unknown to the other evil players.'],
};
const END_REASONS = {
  'three-fails': 'Three quests failed.',
  'five-rejects': 'Five teams in a row were rejected.',
  'assassin-correct': 'The Assassin found Merlin.',
  'assassin-wrong': 'The Assassin guessed wrong.',
  'assassin-forfeit': 'The Assassin gave up the guess.',
};

// --- State ---
let session = store.get('session'); // { code, token, name }
let view = null;                    // latest screen from the server
let pending = false;                // an action is on its way
let replaced = false;               // this game was opened in another tab
let claiming = null;                // waiting for the host to let us back in
let everConnected = false;
let offlineSince = Date.now();
let attempt = null;                 // token reused if a create or join has to be retried
const ui = { turn: null, picks: new Set(), card: null, guess: null, failFirst: false, peeked: null, form: {} };
ui.form.name = store.get('name') || '';
ui.form.code = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 5);

const socket = io({
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 4000,
  timeout: 20000,
});

// --- Talking to the server ---
function reconnectNow() {
  socket.disconnect();
  socket.connect();
}

const connected = () => new Promise((resolve) => {
  if (socket.connected) resolve();
  else socket.once('connect', resolve);
});

async function call(event, payload, timeout = 6000) {
  try {
    return await socket.timeout(timeout).emitWithAck(event, payload);
  } catch {
    if (socket.connected) reconnectNow();
    return { error: 'No answer from the server. Reconnecting.' };
  }
}

async function resume(timeout) {
  if (!session || replaced) return;
  const { code, token } = session;
  const saved = store.get('copy');
  const mine = saved && saved.code === code ? saved : null;
  let result = await call('resume', { code, token, version: mine ? mine.version : 0 }, timeout);
  if (result.needCopy) {
    result = await call('resume', { code, token, version: mine ? mine.version : 0, copy: mine ? mine.copy : '' }, timeout);
  }
  if (result.gone && session && session.token === token) {
    forget();
    toast(result.error);
  }
}

async function act(type, extra = {}) {
  if (pending || !view) return;
  if (!socket.connected) return toast('You\'re offline. Reconnecting now.');
  pending = true;
  render();
  const result = await call('act', { type, turn: drawnTurn, ...extra });
  pending = false;
  if (result.resync) resume();
  if (result.error && !result.stale) toast(result.error);
  render();
}

function forget() {
  session = null;
  view = null;
  attempt = null;
  store.clear('session');
  store.clear('copy');
  closeSheet();
  hidePeek();
  render();
}

async function enter(event) {
  if (pending) return;
  const { name, code } = ui.form;
  if (!name.trim()) return formError('Enter your name.', 'name');
  if (event === 'join' && code.length !== 5) return formError('Enter the 5-character game code.', 'code');
  store.set('name', name.trim());
  const key = `${event}:${code}:${name.trim()}`;
  if (!attempt || attempt.key !== key) attempt = { key, token: newToken() };
  const { token } = attempt;
  formError('');
  pending = true;
  render();
  await connected();
  const result = await call(event, { name, code, token });
  pending = false;
  if (result.ok) {
    session = { code: result.code, token, name: name.trim() };
    store.set('session', session);
    if (view) store.set('copy', { code: view.code, version: view.version, copy: lastCopy });
    attempt = null;
    history.replaceState(null, '', '/');
  } else if (result.canClaim) {
    ui.canClaim = { name: name.trim(), code };
    formError(result.error);
  } else {
    formError(result.error);
  }
  render();
}

function formError(message, field) {
  ui.form.error = message;
  if (field) $(field)?.focus();
  const el = $('formError');
  if (el) el.textContent = message;
}

async function askToReturn() {
  const target = ui.canClaim;
  const token = newToken();
  const result = await call('claim', { ...target, token });
  if (result.ok) claiming = { ...target, token };
  else formError(result.error);
  render();
}

// --- Socket events ---
socket.on('connect', () => {
  everConnected = true;
  showStatus();
  render();
  resume();
});

socket.on('disconnect', (reason) => {
  offlineSince = Date.now();
  if (claiming) {
    claiming = null;
    ui.form.error = 'The connection dropped. Ask again.';
    render();
  }
  if (reason === 'io server disconnect' && !replaced) socket.connect();
  setTimeout(showStatus, 1000);
});

let lastCopy = null;
socket.on('state', (next, copy) => {
  lastCopy = copy;
  const before = view;
  view = next;
  if (session && copy) store.set('copy', { code: next.code, version: next.version, copy });
  if (ui.turn !== `${next.gameId}:${next.turn}`) {
    ui.turn = `${next.gameId}:${next.turn}`;
    ui.picks.clear();
    closeSheet();
    ui.card = null;
    ui.guess = null;
    ui.failFirst = Math.random() < 0.5;
    if (before && next.myTurn && navigator.vibrate) navigator.vibrate(60);
    if (before && before.phase !== next.phase) window.scrollTo(0, 0);
  }
  if (next.phase === 'lobby') hidePeek();
  render();
  showQuestResult();
  keepAwake();
});

socket.on('replaced', () => {
  replaced = true;
  view = null;
  closeSheet();
  hidePeek();
  render();
  showStatus();
});
socket.on('removed', () => { forget(); toast('The host removed you from the game.'); });
socket.on('claim:approved', () => {
  if (!claiming) return;
  session = claiming;
  store.set('session', session);
  claiming = null;
  ui.canClaim = null;
});
socket.on('claim:denied', () => {
  claiming = null;
  ui.canClaim = null;
  formError('The host said no.');
  render();
});

// Phones freeze background tabs, and the connection can look alive when it isn't. Check on return.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return hidePeek();
  keepAwake();
  if (replaced) return;
  if (!socket.connected) reconnectNow();
  else resume(3000);
});
window.addEventListener('online', () => { if (!replaced && !socket.connected) reconnectNow(); });
window.addEventListener('pageshow', (e) => { if (e.persisted && !replaced && !socket.connected) reconnectNow(); });

let wakeLock = null;
async function keepAwake() {
  if (!view || wakeLock || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { wakeLock = null; }
}

// --- Status bar and toast ---
function showStatus() {
  const el = $('status');
  let text = '';
  if (!socket.connected && !replaced) {
    const waited = Date.now() - offlineSince;
    if (!everConnected && waited >= 2500) text = 'Waking the server up. This can take about a minute.';
    else if (everConnected && waited >= 900) text = 'Connection lost. Reconnecting.';
  }
  el.textContent = text;
  el.hidden = !text;
}
setTimeout(showStatus, 2600);

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}

// --- Role card: visible only while a finger is on the button ---
function showPeek() {
  if (!view || !view.role) return;
  const { role, alignment, sees, maybeMerlin } = view.role;
  const [name, about] = ROLES[role];
  let knows = '';
  if (sees.length) {
    knows = `<h3>${role === 'merlin' ? 'Evil players you can see' : 'The other evil players'}</h3><p class="names">${sees.map(esc).join('<br>')}</p>`;
  } else if (maybeMerlin.length) {
    knows = `<h3>${maybeMerlin.length > 1 ? 'One of these is Merlin' : 'Merlin'}</h3><p class="names">${maybeMerlin.map(esc).join('<br>')}</p>`;
  }
  $('peek').innerHTML = `<div class="rolecard"><p class="side">You are ${alignment}</p><h2>${name}</h2><p>${about}</p>${knows}</div>`;
  $('peek').hidden = false;
}
function hidePeek() {
  if ($('peek').hidden) return;
  $('peek').hidden = true;
  $('peek').innerHTML = '';
  if (view) ui.peeked = view.gameId;
  render();
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#peekBtn, [data-peek]') || e.button > 0) return;
  e.preventDefault();
  showPeek();
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, hidePeek);
window.addEventListener('blur', hidePeek);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('#peekBtn, [data-peek], #peek')) e.preventDefault(); });
document.addEventListener('keydown', (e) => {
  if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('#peekBtn, [data-peek]')) {
    e.preventDefault();
    if (!e.repeat) showPeek();
  }
});
document.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') hidePeek(); });

// --- Sheets ---
function openSheet(html) {
  const sheet = $('sheet');
  sheet.innerHTML = html;
  if (sheet.open) return;
  if (sheet.showModal) sheet.showModal();
  else sheet.setAttribute('open', '');
}
function closeSheet() {
  const sheet = $('sheet');
  if (!sheet.open) return;
  if (sheet.close) sheet.close();
  else sheet.removeAttribute('open');
}

function confirmSheet(title, text, action, label) {
  openSheet(`<h2>${title}</h2><p>${text}</p><div class="stack">
    <button type="button" class="btn danger" data-do="${action}">${label}</button>
    <button type="button" class="btn" data-do="close">Cancel</button></div>`);
}

function questDetails(i) {
  const q = view.quests[i];
  const cards = Array.from({ length: q.team.length }, (_, n) => (n >= q.team.length - q.fails
    ? '<span class="qcard bad">Fail</span>' : '<span class="qcard good">Success</span>')).join('');
  return `<h2 class="slab ${q.success ? '' : 'evil'}">Quest ${i + 1} ${q.success ? 'succeeded' : 'failed'}</h2>
    <div class="qcards">${cards}</div>
    ${q.success && q.fails ? '<p>This quest needed two Fail cards to fail.</p>' : ''}
    <p>Team: ${q.team.map((s) => esc(view.players[s].name)).join(', ')}</p>
    <button type="button" class="btn primary" data-do="close">Continue</button>`;
}

function showQuestResult() {
  if (!view || !view.gameId || view.phase === 'lobby') return;
  const done = view.quests.filter((q) => q.success !== null).length;
  const key = `${view.gameId}:${done}`;
  if (!done || store.get('seen') === key) return;
  store.set('seen', key);
  openSheet(questDetails(done - 1));
}

// --- Screens ---
const LOGO = '<svg class="logo" role="img" aria-label="Avalon" viewBox="0 0 640 200" fill="currentColor" fill-rule="evenodd"><path d="M84 14h38l34 128h-36l-7-28H79l-10 20 20-5L0 200l37-66-19 5z M101 52L87 92h22z"/><path d="M150 40h36l17 64 17-64h36l-34 102h-38z"/><path d="M270 40h36l34 102h-36l-5-18h-22l-5 18h-36z M288 70l-7 30h14z"/><path d="M348 40h34v73h38l-10 29h-62z"/><path d="M440 40h42l18 18v66l-18 18h-42l-18-18V58z M456 68v46h10V68z"/><path d="M508 40h32l22 46V14h34l8 116 19-5 17 75-76-64 14 2-36-66v70h-34z"/></svg>';
// White panel with the lightning-cut edge. Every screen opens with one.
const slab = (title, lead = '', kind = '') => `<div class="slab ${kind}"><h1>${title}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>`;
const cover = (lead) => `<div class="slab cover"><h1>${LOGO}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>`;
const button = (label, action, { kind = '', off = false, data = '' } = {}) =>
  `<button type="button" class="btn ${kind}" data-do="${action}" ${data} ${off || pending ? 'disabled' : ''}>${label}</button>`;

const midName = (seat) => (seat === view.you ? 'you' : esc(view.players[seat].name)); // inside a sentence
const nameOf = (seat) => (seat === view.you ? 'You' : esc(view.players[seat].name));

function homeScreen() {
    const waking = pending && !socket.connected;
  if (claiming) {
    return `<section class="home">${cover(`Asking the host to let you back in as ${esc(claiming.name)}.`)}
      ${button('Cancel', 'cancelClaim')}</section>`;
  }
  return `<section class="home">
    ${cover('5 to 14 players, in one room, each on their own phone.')}
    <form id="joinForm" autocomplete="off" novalidate>
      <label for="name">Your name</label>
      <input id="name" maxlength="20" autocomplete="off" autocapitalize="words" enterkeyhint="next">
      <label for="code">Game code</label>
      <input id="code" class="code" maxlength="5" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go">
      <p id="formError" class="error" role="alert"></p>
      ${ui.canClaim ? button('Ask the host to let me back in', 'claim', { kind: 'primary' }) : ''}
      <button class="btn ${ui.canClaim ? '' : 'primary'}" ${pending ? 'disabled' : ''}>${waking ? 'Waking the server' : 'Join game'}</button>
    </form>
        ${button('Host a new game', 'create')}
  </section>`;
}

function lobbyScreen() {
  const { players, optionalRoles, isHost, problem, evilCount } = view;
  const rows = players.map((p, i) => `<li>
    <span class="who">${esc(p.name)}${i === view.you ? ' (you)' : ''}</span>
    <span class="tag">${[i === view.host ? 'Host' : '', p.online ? '' : 'Offline'].filter(Boolean).join(', ')}</span>
    ${isHost && i !== view.you ? `<button type="button" class="mini" data-do="remove" data-id="${p.id}" aria-label="Remove ${esc(p.name)}" ${pending ? 'disabled' : ''}>Remove</button>` : ''}
  </li>`).join('');
  const roles = Object.entries(OPTIONAL).map(([key, [label, about]]) => `<label class="switch">
    <input type="checkbox" data-role="${key}" ${optionalRoles[key] ? 'checked' : ''} ${isHost && !pending ? '' : 'disabled'}>
    <span><b>${label}</b><small>${about}</small></span></label>`).join('');
  const setup = evilCount ? `${players.length} players: ${players.length - evilCount} good, ${evilCount} evil.` : '';
  return `<div class="slab codeslab"><h1><small>Game code</small><span class="bigcode">${view.code}</span></h1>
      ${button('Invite', 'invite', { kind: 'ink' })}</div>
    <section><h2>Players (${players.length})</h2><ul class="list">${rows}</ul></section>
    <section><h2>Extra roles</h2><p class="hint">Merlin and the Assassin are always in. ${setup}</p>${roles}</section>
    <footer class="actions"><p class="hint" role="status">${problem ? esc(problem) : (isHost ? 'Everyone here? Start when ready.' : 'Waiting for the host to start.')}</p>
      ${isHost ? button('Start game', 'start', { kind: 'primary', off: !!problem }) : ''}
      ${button('Leave', 'askLeave', { kind: 'quiet' })}</footer>`;
}

function board() {
  const quests = view.quests.map((q, i) => {
    const state = q.success === null ? (i === view.quest && !['assassin', 'ended'].includes(view.phase) ? 'now' : '') : (q.success ? 'good' : 'bad');
    const result = q.success === null ? plural(q.size, 'player') : (q.success ? 'Success' : 'Failed');
    const inner = `<svg viewBox="0 0 60 66" aria-hidden="true"><path d="M2 2h56l-4 42-24 20L6 44z"/></svg><b>${q.success === null ? q.size : (q.success ? '✓' : '✕')}</b>`;
    const label = `Quest ${i + 1}: ${result}${q.twoFail ? ', needs two fails to fail' : ''}`;
    const note = q.twoFail ? '<small>2 fails</small>' : '';
    return q.success === null
      ? `<li><div class="shield ${state}" role="img" aria-label="${label}">${inner}</div>${note}</li>`
      : `<li><button type="button" class="shield ${state}" data-do="quest" data-i="${i}" aria-label="${label}. Show team">${inner}</button>${note}</li>`;
  }).join('');
  const pips = Array.from({ length: 5 }, (_, i) => `<i class="${i < view.rejects ? 'on' : ''}"></i>`).join('');
  return `<header class="top slim"><span class="codeline">Game ${view.code}</span>
    <span class="topActions">${view.isHost ? button('Reset', 'askReset', { kind: 'quiet' }) : ''}${button('Leave', 'askLeave', { kind: 'quiet' })}</span></header>
    <ol class="quests">${quests}</ol>
    <p class="rejects ${view.rejects >= 4 ? 'hot' : ''}"><span class="pips" aria-hidden="true">${pips}</span>
      ${view.rejects} of 5 rejected${view.rejects >= 4 ? '. One more and evil wins.' : ''}</p>`;
}

// The player list doubles as the picker for teams and for the Assassin's guess.
function playerList({ pick = null, limit = 0, allowed = null } = {}) {
  const chosen = pick === 'guess' ? new Set([ui.guess]) : ui.picks;
  const full = pick === 'team' && chosen.size >= limit;
  return `<ul class="list">${view.players.map((p, i) => {
    const tags = [];
    if (view.phase !== 'assassin' && i === view.leader) tags.push('Leader');
    if (view.team && ['voting', 'questing'].includes(view.phase) && view.team.includes(i)) tags.push('On team');
    if (!p.online) tags.push('Offline');
    else if (['roles', 'voting', 'questing'].includes(view.phase)) {
      if (view.waiting.includes(i)) tags.push('Waiting');
    }
    const inner = `<span class="who">${esc(p.name)}${i === view.you ? ' (you)' : ''}</span><span class="tag">${tags.join(', ')}</span>`;
    if (!pick) return `<li>${inner}</li>`;
    const on = chosen.has(i);
    const off = pending || (allowed && !allowed.includes(i)) || (full && !on);
    return `<li><button type="button" class="pick ${on ? 'on' : ''}" aria-pressed="${on}" data-do="${pick}" data-i="${i}" ${off ? 'disabled' : ''}>${inner}</button></li>`;
  }).join('')}</ul>`;
}

function lastVote() {
  const v = view.lastVote;
  if (!v) return '';
  const names = (want) => v.votes.map((x, i) => (x === want ? esc(view.players[i].name) : null)).filter(Boolean).join(', ') || 'Nobody';
  return `<section class="last"><h3>Last vote: ${v.approved ? 'approved' : 'rejected'}</h3>
    <p class="hint">Team: ${v.team.map((i) => esc(view.players[i].name)).join(', ')}</p>
    <dl><dt>Approve</dt><dd>${names(true)}</dd><dt>Reject</dt><dd>${names(false)}</dd></dl></section>`;
}

function hostTools() {
  const parts = (view.claims || []).map((c) => `<section class="notice"><p><b>${esc(c.name)}</b> wants back in on a new phone. Is it really them?</p>
    <div class="pair">${button('No', 'deny', { data: `data-id="${c.playerId}"` })}${button('Yes, let them in', 'allow', { kind: 'primary', data: `data-id="${c.playerId}"` })}</div></section>`);
  if (view.skippable && !parts.length) {
    const effect = {
      roles: 'They can still look at their role later.',
      proposing: 'The next player becomes leader.',
      voting: 'Their vote counts as Reject.',
      questing: 'Their card counts as Success.',
      assassin: 'Good wins the game.',
    }[view.phase];
    parts.push(`<section class="notice"><p><b>${esc(view.skippable.name)}</b> is offline. Continue without them? ${effect}</p>
      ${button('Continue without them', 'skip', { data: `data-id="${view.skippable.id ?? ''}"` })}</section>`);
  }
  return parts.join('');
}

const PHASES = {
  roles() {
    const seen = ui.peeked === view.gameId;
    return `${slab(`Look at your role`, `Keep your screen away from everyone else.`)}
      <button type="button" class="facedown" data-peek>Hold here to see your role</button>
      ${view.myTurn ? button(seen ? 'I know my role' : 'Look at your role first', 'ready', { kind: 'primary', off: !seen })
        : `<p class="hint" role="status">Waiting for ${plural(view.waiting.length, 'player')}.</p>`}
      ${playerList()}`;
  },
  proposing() {
    const { size } = view.quests[view.quest];
    if (!view.myTurn) {
      return `${slab(`${esc(view.players[view.leader].name)} is picking a team`, `Quest ${view.quest + 1} needs ${size} players.`)}${playerList()}${lastVote()}`;
    }
    const n = ui.picks.size;
    return `${slab(`You are the leader`, `Pick ${size} players for quest ${view.quest + 1}.`)}
      ${playerList({ pick: 'team', limit: size })}
      ${button(n < size ? `Pick ${size - n} more` : 'Propose this team', 'propose', { kind: 'primary stick', off: n !== size })}
      ${button('Pass leadership', 'askPass', { kind: 'quiet' })}${lastVote()}`;
  },
  voting() {
    const mine = view.myVote;
    const vote = (approve, label) => button(mine === approve ? `${label} ✓` : label, 'vote', { kind: mine === approve ? 'chosen' : '', data: `data-approve="${approve}" aria-pressed="${mine === approve}"` });
    return `${slab(`Vote on this team`, `${view.leader === view.you ? 'You' : nameOf(view.leader)} picked <b>${view.team.map(midName).join(', ')}</b> for quest ${view.quest + 1}.`)}
      <div class="pair">${vote(true, 'Approve')}${vote(false, 'Reject')}</div>
      <p class="hint" role="status">${mine === undefined ? 'Votes are shown once everyone has voted.' : `You can change your vote. Waiting for ${plural(view.waiting.length, 'player')}.`}</p>
      ${playerList()}`;
  },
  questing() {
    const wait = `<p class="hint" role="status">Waiting for ${plural(view.waiting.length, 'card')}.</p>`;
    if (!view.team.includes(view.you)) return `${slab(`Quest ${view.quest + 1} is under way`)}${wait}${playerList()}${lastVote()}`;
    if (!view.myTurn) return `${slab(`Card played`)}${wait}${playerList()}${lastVote()}`;
    const cards = [['success', 'Success'], ['fail', 'Fail']];
    if (ui.failFirst) cards.reverse();
    return `${slab(`Play a quest card`, `Good players must play Success. The two cards swap sides at random, so nobody can tell from where you tap.`)}
      <div class="pair cards">${cards.map(([key, label]) => `<button type="button" class="play ${ui.card === key ? 'on' : ''}" aria-pressed="${ui.card === key}" data-do="card" data-card="${key}" ${pending ? 'disabled' : ''}>${label}</button>`).join('')}</div>
      ${button('Play this card', 'playCard', { kind: 'primary stick', off: !ui.card })}${playerList()}`;
  },
  assassin() {
    if (!view.myTurn) return slab('Good won three quests', 'Now the Assassin gets one guess at who Merlin is. If they are right, evil wins.');
    return `${slab(`Who is Merlin?`, `Talk it over with the other evil players, then make your one guess.`)}
      ${playerList({ pick: 'guess', allowed: view.guessable })}
      ${button('Name this player as Merlin', 'askGuess', { kind: 'primary stick', off: ui.guess === null })}
      ${button('Give up the guess', 'askForfeit', { kind: 'quiet' })}`;
  },
  ended() {
    const { winner, reason, guess } = view.end;
    const won = winner === view.role.alignment;
    return `${slab(`${winner === 'good' ? 'Good' : 'Evil'} wins`, `${END_REASONS[reason]}${guess === null ? '' : ` They named ${midName(guess)}.`} ${won ? 'You won.' : 'You lost.'}`, winner)}
      <ul class="list">${view.players.map((p, i) => `<li><span class="who">${esc(p.name)}${i === view.you ? ' (you)' : ''}</span><span class="tag ${p.alignment}">${ROLES[p.role][0]}, ${p.alignment}</span></li>`).join('')}</ul>
      ${view.isHost ? button('Play again', 'again', { kind: 'primary' }) : `<p class="hint">Waiting for ${esc(view.players[view.host].name)} to start another game.</p>`}
      ${lastVote()}`;
  },
};

let drawn = '';
let drawnScreen = '';
let enterTimer;
let drawnTurn = 0;    // the round the visible buttons belong to
let touching = false; // redrawing under a finger would swallow the tap, so wait until it lifts
document.addEventListener('pointerdown', () => { touching = true; });
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => setTimeout(() => { touching = false; render(); }, 60));
}

function render() {
  if (touching || !$('peek').hidden) return;
  let html;
  if (replaced) {
    html = `<section class="home">${cover('This game is open in another tab.')}${button('Use it here', 'useHere', { kind: 'primary' })}</section>`;
  } else if (!session) html = homeScreen();
  else if (!view) html = `<section class="home">${cover('Getting your game back.')}${button('Leave this game', 'giveUp', { kind: 'quiet' })}</section>`;
  else if (view.phase === 'lobby') html = lobbyScreen();
  else html = `${board()}${hostTools()}<section class="stage">${PHASES[view.phase]()}</section>`;

  $('dock').hidden = !(session && view && view.role && !['roles', 'ended'].includes(view.phase));
  drawnTurn = view ? view.turn : 0;
  if (html === drawn) return;
  drawn = html;
  const active = document.activeElement;
  const focusKey = active && $('app').contains(active)
    ? (active.id ? `#${active.id}` : ['do', 'i', 'id', 'card', 'approve', 'role'].filter((k) => k in active.dataset).map((k) => `[data-${k}="${CSS.escape(active.dataset[k])}"]`).join(''))
    : '';
  const cursor = active && active.tagName === 'INPUT' && active.type === 'text' ? active.selectionStart : null;
  $('app').innerHTML = html;
  // The entrance plays only when the screen really changes, never on routine updates.
  const screen = view ? `${view.gameId}:${view.turn}` : 'home';
  if (screen !== drawnScreen) {
    drawnScreen = screen;
    $('app').classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => $('app').classList.remove('enter'), 600);
  } else $('app').classList.remove('enter');
  // Filled in separately so typing never counts as a screen change that redraws the form.
  if ($('joinForm')) {
    $('name').value = ui.form.name;
    $('code').value = ui.form.code;
    $('formError').textContent = ui.form.error || '';
  }
  const target = focusKey && $('app').querySelector(focusKey);
  if (target) {
    target.focus({ preventScroll: true });
    if (cursor !== null && target.setSelectionRange) target.setSelectionRange(cursor, cursor);
  }
}

// --- Taps ---
async function invite() {
  const url = `${location.origin}/?room=${view.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Avalon', text: `Join my Avalon game. Code: ${view.code}`, url });
    else {
      await navigator.clipboard.writeText(url);
      toast('Invite link copied.');
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast(url);
  }
}

const TAPS = {
  create: () => enter('create'),
  claim: askToReturn,
  cancelClaim: () => { claiming = null; reconnectNow(); render(); },
  useHere: () => { replaced = false; reconnectNow(); render(); },
  giveUp: () => forget(),
  invite,
  start: () => act('start'),
  remove: (d) => act('remove', { playerId: d.id }),
  ready: () => act('ready'),
  team: (d) => {
    const i = Number(d.i);
    if (!ui.picks.delete(i)) ui.picks.add(i);
    render();
  },
  propose: () => act('propose', { team: [...ui.picks] }),
  vote: (d) => act('vote', { approve: d.approve === 'true' }),
  card: (d) => { ui.card = d.card; render(); },
  playCard: () => act('card', { fail: ui.card === 'fail' }),
  guess: (d) => { ui.guess = Number(d.i); render(); },
  askGuess: () => confirmSheet(`Name ${esc(view.players[ui.guess].name)} as Merlin?`, 'You only get one guess, and it decides the game.', 'guessNow', 'Yes, that is Merlin'),
  guessNow: () => { closeSheet(); act('guess', { seat: ui.guess }); },
  askForfeit: () => confirmSheet('Give up the guess?', 'Good wins the game.', 'forfeit', 'Give up'),
  forfeit: () => { closeSheet(); act('forfeit'); },
  askPass: () => confirmSheet('Pass leadership?', 'The next player picks the team instead.', 'passLead', 'Pass leadership'),
  passLead: () => { closeSheet(); act('passLead'); },
  skip: (d) => act('skip', { playerId: d.id }),
  allow: (d) => call('answerClaim', { playerId: d.id, allow: true }).then((r) => r.error && toast(r.error)),
  deny: (d) => call('answerClaim', { playerId: d.id, allow: false }).then((r) => r.error && toast(r.error)),
  again: () => act('again'),
  askReset: () => confirmSheet('Reset the game?', 'Everyone goes back to the lobby. Roles and quests are cleared.', 'resetNow', 'Reset game'),
  resetNow: () => { closeSheet(); act('reset'); },
  quest: (d) => openSheet(questDetails(Number(d.i))),
  close: closeSheet,
  askLeave: () => confirmSheet('Leave this game?', view.phase === 'lobby' ? 'You can join again with the code.' : 'The others can carry on without you. To come back, join with the same name.', 'leave', 'Leave'),
  leave: async () => {
    closeSheet();
    const result = await call('leave', {});
    if (result.ok) forget();
    else toast(result.error);
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (!el || el.disabled) return;
  touching = false;
  TAPS[el.dataset.do]?.(el.dataset);
  render();
});
document.addEventListener('submit', (e) => { e.preventDefault(); enter('join'); });
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') ui.form.name = e.target.value;
  if (e.target.id === 'code') {
    ui.form.code = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (e.target.value !== ui.form.code) e.target.value = ui.form.code;
  }
  if (ui.canClaim) { ui.canClaim = null; ui.form.error = ''; render(); }
});
document.addEventListener('change', (e) => {
  const role = e.target.dataset?.role;
  if (role) act('setRoles', { roles: { ...view.optionalRoles, [role]: e.target.checked } });
});

render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
