# Avalon Mobile (5-14 Players) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a mobile-web-browser Avalon game for 5-14 players, playable by each person joining a room code on their own phone, matching the design spec at `docs/superpowers/specs/2026-07-10-avalon-mobile-design.md`.

**Architecture:** Single Node.js process (Express + Socket.IO) serves a static frontend and holds one live WebSocket per connected player. All game state lives in server memory keyed by room code — no database.

**Tech Stack:** Node.js, Express, Socket.IO, vanilla HTML/CSS/JS on the frontend, Node's built-in `node:test` runner for automated tests (no extra test framework dependency).

## Global Constraints
- Player count range: 5-14 only (spec: "Non-goals").
- Official 5-10 player Good/Evil/quest numbers must match the spec's table exactly, unchanged.
- Good players' quest-card UI must make Fail impossible to select, not just discouraged (spec: Quest resolution).
- Quest results shown to the room must only ever show success/fail counts, never who chose what (spec: Quest resolution).
- No chat, no spectator mode, no accounts/persistence across game nights (spec: Non-goals).
- Reconnect must work via a `reconnectToken` stored in the browser, not a login (spec: Reconnect & Error Handling).
- Disconnected leader/Assassin mid-turn: 60-second grace period before auto-skip (spec: Reconnect & Error Handling).

---

## File Structure

```
AvalonExpanded/
  package.json
  server/
    index.js          # Express app + Socket.IO server bootstrap, serves /public
    roleConfig.js      # PLAYER_COUNT_TABLE, validateOptionalRoles, assignRoles, computeKnowledge
    gameLogic.js       # leader rotation, vote tally, quest resolution, win/loss checks
    rooms.js           # in-memory room store: create/join/get/remove, code + token generation
    socketHandlers.js  # wires Socket.IO events to rooms.js + gameLogic.js + roleConfig.js
  public/
    index.html         # landing page
    host.html          # host setup screen
    join.html          # join screen
    game.html           # single in-game page, renders whichever phase is active
    css/style.css
    js/client.js        # socket connection, screen rendering per phase, localStorage token
  tests/
    roleConfig.test.js
    gameLogic.test.js
    rooms.test.js
```

---

### Task 1: Project scaffold + server boots and serves the landing page

**Files:**
- Create: `package.json`
- Create: `server/index.js`
- Create: `public/index.html`
- Test: `tests/server.test.js`

**Interfaces:**
- Produces: `createApp()` exported from `server/index.js`, returns an Express `app` instance (not yet listening), so tests can exercise it without binding a real port.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "avalon-mobile",
  "version": "1.0.0",
  "private": true,
  "type": "commonjs",
  "scripts": {
    "start": "node server/index.js",
    "test": "node --test tests/"
  },
  "dependencies": {
    "express": "^4.19.2",
    "socket.io": "^4.7.5"
  }
}
```

- [ ] **Step 2: Install dependencies**

Run: `cd ~/Desktop/AvalonExpanded && npm install`
Expected: creates `node_modules/` and `package-lock.json`, no errors.

- [ ] **Step 3: Write the failing test**

```javascript
// tests/server.test.js
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createApp } = require('../server/index.js');

test('GET / serves the landing page', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const body = await new Promise((resolve, reject) => {
    http.get(`http://localhost:${port}/`, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });

  assert.ok(body.includes('Host a Game'));
  server.close();
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../server/index.js'`

- [ ] **Step 5: Create `public/index.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Avalon</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main class="landing">
    <h1>Avalon</h1>
    <a class="button" href="/host.html">Host a Game</a>
    <a class="button" href="/join.html">Join a Game</a>
  </main>
</body>
</html>
```

- [ ] **Step 6: Create `server/index.js`**

```javascript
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
```

- [ ] **Step 7: Run test to verify it passes**

Run: `npm test`
Expected: PASS (1 test)

Note: this test will fail again once Step 6 requires `./socketHandlers.js`, which doesn't exist yet. Stub it now so Task 1 is independently green:

- [ ] **Step 8: Create a stub `server/socketHandlers.js`**

```javascript
// server/socketHandlers.js
module.exports = function registerSocketHandlers(io) {
  // Real handlers added in Task 6-9.
};
```

- [ ] **Step 9: Re-run test to confirm still passing**

Run: `npm test`
Expected: PASS (1 test)

- [ ] **Step 10: Commit**

```bash
git add package.json package-lock.json server/index.js server/socketHandlers.js public/index.html tests/server.test.js
git commit -m "Scaffold Express server serving the landing page"
```

---

### Task 2: Player-count table + optional-role validation

**Files:**
- Create: `server/roleConfig.js`
- Test: `tests/roleConfig.test.js`

**Interfaces:**
- Produces:
  - `PLAYER_COUNT_TABLE`: object keyed by player count (5-14), each value `{ good: number, evil: number, quests: number[5], twoFailQuest: number|null }`.
  - `validateOptionalRoles(playerCount, optionalRoles)` → `{ valid: boolean, error: string|null }`, where `optionalRoles = { percival: boolean, mordred: boolean, morgana: boolean, oberon: boolean }`.

- [ ] **Step 1: Write the failing tests**

```javascript
// tests/roleConfig.test.js
const test = require('node:test');
const assert = require('node:assert');
const { PLAYER_COUNT_TABLE, validateOptionalRoles } = require('../server/roleConfig.js');

test('5-player table matches official rules', () => {
  assert.deepStrictEqual(PLAYER_COUNT_TABLE[5], {
    good: 3, evil: 2, quests: [2, 3, 2, 3, 3], twoFailQuest: null,
  });
});

test('10-player table matches official rules', () => {
  assert.deepStrictEqual(PLAYER_COUNT_TABLE[10], {
    good: 6, evil: 4, quests: [3, 4, 4, 5, 5], twoFailQuest: 4,
  });
});

test('14-player table uses the extrapolated numbers', () => {
  assert.deepStrictEqual(PLAYER_COUNT_TABLE[14], {
    good: 9, evil: 5, quests: [4, 5, 5, 6, 6], twoFailQuest: 4,
  });
});

test('valid: no optional roles at all', () => {
  const result = validateOptionalRoles(5, { percival: false, mordred: false, morgana: false, oberon: false });
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.error, null);
});

test('valid: all optional evil roles at 10 players (4 evil slots)', () => {
  const result = validateOptionalRoles(10, { percival: true, mordred: true, morgana: true, oberon: true });
  assert.strictEqual(result.valid, true);
});

test('invalid: all optional evil roles at 5 players (only 2 evil slots)', () => {
  const result = validateOptionalRoles(5, { percival: false, mordred: true, morgana: true, oberon: true });
  assert.strictEqual(result.valid, false);
  assert.match(result.error, /too many special evil roles/i);
});

test('invalid: unsupported player count', () => {
  const result = validateOptionalRoles(4, { percival: false, mordred: false, morgana: false, oberon: false });
  assert.strictEqual(result.valid, false);
  assert.match(result.error, /player count/i);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '../server/roleConfig.js'`

- [ ] **Step 3: Write the implementation**

```javascript
// server/roleConfig.js

const PLAYER_COUNT_TABLE = {
  5:  { good: 3, evil: 2, quests: [2, 3, 2, 3, 3], twoFailQuest: null },
  6:  { good: 4, evil: 2, quests: [2, 3, 4, 3, 4], twoFailQuest: null },
  7:  { good: 4, evil: 3, quests: [2, 3, 3, 4, 4], twoFailQuest: 4 },
  8:  { good: 5, evil: 3, quests: [3, 4, 4, 5, 5], twoFailQuest: 4 },
  9:  { good: 6, evil: 3, quests: [3, 4, 4, 5, 5], twoFailQuest: 4 },
  10: { good: 6, evil: 4, quests: [3, 4, 4, 5, 5], twoFailQuest: 4 },
  11: { good: 7, evil: 4, quests: [3, 4, 4, 5, 5], twoFailQuest: 4 },
  12: { good: 8, evil: 4, quests: [3, 4, 5, 5, 6], twoFailQuest: 4 },
  13: { good: 9, evil: 4, quests: [3, 5, 5, 6, 6], twoFailQuest: 4 },
  14: { good: 9, evil: 5, quests: [4, 5, 5, 6, 6], twoFailQuest: 4 },
};

function validateOptionalRoles(playerCount, optionalRoles) {
  const config = PLAYER_COUNT_TABLE[playerCount];
  if (!config) {
    return { valid: false, error: `Player count must be between 5 and 14 (got ${playerCount}).` };
  }

  const specialEvilCount =
    (optionalRoles.mordred ? 1 : 0) +
    (optionalRoles.morgana ? 1 : 0) +
    (optionalRoles.oberon ? 1 : 0);
  // Assassin is automatically added whenever any optional evil role is chosen.
  const totalSpecialEvil = specialEvilCount > 0 ? specialEvilCount + 1 : 0;

  if (totalSpecialEvil > config.evil) {
    return {
      valid: false,
      error: `Too many special evil roles for ${playerCount} players (max ${config.evil} evil slots, ${totalSpecialEvil} requested).`,
    };
  }

  return { valid: true, error: null };
}

module.exports = { PLAYER_COUNT_TABLE, validateOptionalRoles };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (all tests in this file)

- [ ] **Step 5: Commit**

```bash
git add server/roleConfig.js tests/roleConfig.test.js
git commit -m "Add player-count table and optional-role validation"
```

---

### Task 3: Role assignment + knowledge mapping

**Files:**
- Modify: `server/roleConfig.js`
- Modify: `tests/roleConfig.test.js`

**Interfaces:**
- Consumes: `PLAYER_COUNT_TABLE` from Task 2.
- Produces: `assignRoles(playerCount, optionalRoles)` → array of `playerCount` role objects `{ role: string, alignment: 'good'|'evil', assassinDuty: boolean }` in randomized order. `computeKnowledge(roles)` → given that array, returns a parallel array where each entry is `{ seesPlayerIndexes: number[], seesAsAmbiguous: number[] }` (the second field is only non-empty for Percival, holding Merlin + Morgana's indexes together).

- [ ] **Step 1: Write the failing tests**

```javascript
// append to tests/roleConfig.test.js
const { assignRoles, computeKnowledge } = require('../server/roleConfig.js');

test('assignRoles produces the right counts and always includes Merlin', () => {
  const roles = assignRoles(10, { percival: true, mordred: true, morgana: true, oberon: true });
  assert.strictEqual(roles.length, 10);
  const good = roles.filter((r) => r.alignment === 'good');
  const evil = roles.filter((r) => r.alignment === 'evil');
  assert.strictEqual(good.length, 6);
  assert.strictEqual(evil.length, 4);
  assert.strictEqual(roles.filter((r) => r.role === 'merlin').length, 1);
  assert.strictEqual(roles.filter((r) => r.role === 'percival').length, 1);
  assert.strictEqual(roles.filter((r) => r.role === 'mordred').length, 1);
  assert.strictEqual(roles.filter((r) => r.role === 'morgana').length, 1);
  assert.strictEqual(roles.filter((r) => r.role === 'oberon').length, 1);
  assert.strictEqual(roles.filter((r) => r.role === 'assassin').length, 1);
});

test('assignRoles with no optional evil roles gives a minion the assassin duty', () => {
  const roles = assignRoles(5, { percival: false, mordred: false, morgana: false, oberon: false });
  assert.strictEqual(roles.filter((r) => r.role === 'assassin').length, 0);
  assert.strictEqual(roles.filter((r) => r.assassinDuty).length, 1);
  assert.strictEqual(roles.find((r) => r.assassinDuty).alignment, 'evil');
});

test('computeKnowledge: Merlin sees Evil except Mordred', () => {
  const roles = [
    { role: 'merlin', alignment: 'good' },
    { role: 'mordred', alignment: 'evil' },
    { role: 'minion', alignment: 'evil' },
    { role: 'servant', alignment: 'good' },
    { role: 'servant', alignment: 'good' },
  ];
  const knowledge = computeKnowledge(roles);
  assert.deepStrictEqual(knowledge[0].seesPlayerIndexes.sort(), [2]);
});

test('computeKnowledge: Percival sees Merlin and Morgana together, ambiguously', () => {
  const roles = [
    { role: 'merlin', alignment: 'good' },
    { role: 'percival', alignment: 'good' },
    { role: 'morgana', alignment: 'evil' },
    { role: 'servant', alignment: 'good' },
    { role: 'minion', alignment: 'evil' },
  ];
  const knowledge = computeKnowledge(roles);
  assert.deepStrictEqual(knowledge[1].seesAsAmbiguous.sort(), [0, 2]);
});

test('computeKnowledge: Oberon sees no evil, and no evil sees Oberon', () => {
  const roles = [
    { role: 'merlin', alignment: 'good' },
    { role: 'oberon', alignment: 'evil' },
    { role: 'minion', alignment: 'evil' },
    { role: 'servant', alignment: 'good' },
    { role: 'servant', alignment: 'good' },
  ];
  const knowledge = computeKnowledge(roles);
  assert.deepStrictEqual(knowledge[1].seesPlayerIndexes, []);
  assert.deepStrictEqual(knowledge[2].seesPlayerIndexes, []);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `assignRoles is not a function`

- [ ] **Step 3: Add the implementation to `server/roleConfig.js`**

```javascript
// append to server/roleConfig.js

function shuffle(array) {
  const copy = array.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function assignRoles(playerCount, optionalRoles) {
  const config = PLAYER_COUNT_TABLE[playerCount];
  const roleList = [];

  // Good side
  roleList.push({ role: 'merlin', alignment: 'good', assassinDuty: false });
  if (optionalRoles.percival) {
    roleList.push({ role: 'percival', alignment: 'good', assassinDuty: false });
  }
  while (roleList.filter((r) => r.alignment === 'good').length < config.good) {
    roleList.push({ role: 'servant', alignment: 'good', assassinDuty: false });
  }

  // Evil side
  const evilSpecials = [];
  if (optionalRoles.mordred) evilSpecials.push('mordred');
  if (optionalRoles.morgana) evilSpecials.push('morgana');
  if (optionalRoles.oberon) evilSpecials.push('oberon');
  if (evilSpecials.length > 0) evilSpecials.push('assassin');

  evilSpecials.forEach((role) => roleList.push({ role, alignment: 'evil', assassinDuty: false }));
  while (roleList.filter((r) => r.alignment === 'evil').length < config.evil) {
    roleList.push({ role: 'minion', alignment: 'evil', assassinDuty: false });
  }

  // If no dedicated Assassin, a random Minion carries the end-game guess duty.
  if (evilSpecials.length === 0) {
    const minions = roleList.filter((r) => r.role === 'minion');
    const chosen = minions[Math.floor(Math.random() * minions.length)];
    chosen.assassinDuty = true;
  }

  return shuffle(roleList);
}

function computeKnowledge(roles) {
  return roles.map((viewer, viewerIndex) => {
    const seesPlayerIndexes = [];
    const seesAsAmbiguous = [];

    if (viewer.role === 'merlin') {
      roles.forEach((other, i) => {
        if (other.alignment === 'evil' && other.role !== 'mordred') seesPlayerIndexes.push(i);
      });
    }

    if (viewer.role === 'percival') {
      roles.forEach((other, i) => {
        if (other.role === 'merlin' || other.role === 'morgana') seesAsAmbiguous.push(i);
      });
    }

    if (viewer.alignment === 'evil' && viewer.role !== 'oberon') {
      roles.forEach((other, i) => {
        if (i !== viewerIndex && other.alignment === 'evil' && other.role !== 'oberon') {
          seesPlayerIndexes.push(i);
        }
      });
    }

    return { seesPlayerIndexes, seesAsAmbiguous };
  });
}

module.exports = { PLAYER_COUNT_TABLE, validateOptionalRoles, assignRoles, computeKnowledge };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (all tests). Note the `assignRoles` count/composition tests are deterministic despite shuffling since they check counts and filters, not order.

- [ ] **Step 5: Commit**

```bash
git add server/roleConfig.js tests/roleConfig.test.js
git commit -m "Add role assignment and per-role knowledge mapping"
```

---

### Task 4: Game logic — leader rotation, vote tally, quest resolution, win/loss

**Files:**
- Create: `server/gameLogic.js`
- Test: `tests/gameLogic.test.js`

**Interfaces:**
- Consumes: `PLAYER_COUNT_TABLE` shape from Task 2 (`quests`, `twoFailQuest`).
- Produces:
  - `tallyVotes(votes)` where `votes` is `{ [playerIndex]: boolean }` → `{ approved: boolean }` (ties reject).
  - `resolveQuest(cards, questNumber, twoFailQuest)` where `cards` is `boolean[]` (`true` = fail) → `{ success: boolean, failCount: number }`.
  - `nextLeaderIndex(currentLeaderIndex, playerCount)` → `number` (wraps around).
  - `checkGameEnd({ questResults, rejectCountThisRound })` → `{ ended: boolean, winner: 'good'|'evil'|null, reason: string|null }` where `reason` is one of `'three-fails'`, `'five-rejects'`, `null` (game not yet decided by quest results alone — Assassin phase handled separately in Task 9).

- [ ] **Step 1: Write the failing tests**

```javascript
// tests/gameLogic.test.js
const test = require('node:test');
const assert = require('node:assert');
const { tallyVotes, resolveQuest, nextLeaderIndex, checkGameEnd } = require('../server/gameLogic.js');

test('tallyVotes: majority approve passes', () => {
  assert.deepStrictEqual(tallyVotes({ 0: true, 1: true, 2: false }), { approved: true });
});

test('tallyVotes: tie rejects', () => {
  assert.deepStrictEqual(tallyVotes({ 0: true, 1: false }), { approved: false });
});

test('resolveQuest: any single fail fails a normal quest', () => {
  assert.deepStrictEqual(resolveQuest([false, false, true], 2, null), { success: false, failCount: 1 });
});

test('resolveQuest: all success succeeds', () => {
  assert.deepStrictEqual(resolveQuest([false, false, false], 2, null), { success: true, failCount: 0 });
});

test('resolveQuest: on the two-fail quest, a single fail still succeeds', () => {
  assert.deepStrictEqual(resolveQuest([true, false, false, false], 4, 4), { success: true, failCount: 1 });
});

test('resolveQuest: on the two-fail quest, two fails fails it', () => {
  assert.deepStrictEqual(resolveQuest([true, true, false, false], 4, 4), { success: false, failCount: 2 });
});

test('nextLeaderIndex wraps around', () => {
  assert.strictEqual(nextLeaderIndex(4, 5), 0);
  assert.strictEqual(nextLeaderIndex(2, 5), 3);
});

test('checkGameEnd: three quest fails ends the game for evil', () => {
  const result = checkGameEnd({ questResults: [true, false, false, false], rejectCountThisRound: 0 });
  assert.deepStrictEqual(result, { ended: true, winner: 'evil', reason: 'three-fails' });
});

test('checkGameEnd: five rejects in a round ends the game for evil', () => {
  const result = checkGameEnd({ questResults: [], rejectCountThisRound: 5 });
  assert.deepStrictEqual(result, { ended: true, winner: 'evil', reason: 'five-rejects' });
});

test('checkGameEnd: three quest successes is not decided yet (Assassin phase pending)', () => {
  const result = checkGameEnd({ questResults: [true, true, true], rejectCountThisRound: 0 });
  assert.deepStrictEqual(result, { ended: false, winner: null, reason: null });
});

test('checkGameEnd: game still in progress', () => {
  const result = checkGameEnd({ questResults: [true, false], rejectCountThisRound: 2 });
  assert.deepStrictEqual(result, { ended: false, winner: null, reason: null });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '../server/gameLogic.js'`

- [ ] **Step 3: Write the implementation**

```javascript
// server/gameLogic.js

function tallyVotes(votes) {
  const values = Object.values(votes);
  const approveCount = values.filter((v) => v === true).length;
  const rejectCount = values.filter((v) => v === false).length;
  return { approved: approveCount > rejectCount };
}

function resolveQuest(cards, questNumber, twoFailQuest) {
  const failCount = cards.filter((c) => c === true).length;
  const failsNeeded = questNumber === twoFailQuest ? 2 : 1;
  return { success: failCount < failsNeeded, failCount };
}

function nextLeaderIndex(currentLeaderIndex, playerCount) {
  return (currentLeaderIndex + 1) % playerCount;
}

function checkGameEnd({ questResults, rejectCountThisRound }) {
  const failCount = questResults.filter((r) => r === false).length;
  const successCount = questResults.filter((r) => r === true).length;

  if (failCount >= 3) {
    return { ended: true, winner: 'evil', reason: 'three-fails' };
  }
  if (rejectCountThisRound >= 5) {
    return { ended: true, winner: 'evil', reason: 'five-rejects' };
  }
  // Three successes doesn't end the game outright — the Assassin phase (Task 9) decides it.
  return { ended: false, winner: null, reason: null };
}

module.exports = { tallyVotes, resolveQuest, nextLeaderIndex, checkGameEnd };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add server/gameLogic.js tests/gameLogic.test.js
git commit -m "Add vote tally, quest resolution, leader rotation, and win/loss checks"
```

---

### Task 5: In-memory room store

**Files:**
- Create: `server/rooms.js`
- Test: `tests/rooms.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks (pure state container).
- Produces:
  - `createRoom(hostName, settings)` → `{ code: string, room: Room }` where `Room` matches the spec's data model.
  - `joinRoom(code, playerName)` → `{ player, error }` (`error` set if room not found or already started).
  - `getRoom(code)` → `Room|undefined`.
  - `removeRoom(code)` → `void`.
  - `findPlayerByToken(code, reconnectToken)` → `player|undefined`.

- [ ] **Step 1: Write the failing tests**

```javascript
// tests/rooms.test.js
const test = require('node:test');
const assert = require('node:assert');
const { createRoom, joinRoom, getRoom, removeRoom, findPlayerByToken } = require('../server/rooms.js');

test('createRoom generates a room with a 5-character code and the host as first player', () => {
  const { code, room } = createRoom('Alice', { playerCount: 5, optionalRoles: { percival: false, mordred: false, morgana: false, oberon: false } });
  assert.strictEqual(code.length, 5);
  assert.strictEqual(room.phase, 'lobby');
  assert.strictEqual(room.players.length, 1);
  assert.strictEqual(room.players[0].name, 'Alice');
  assert.ok(room.players[0].reconnectToken);
  removeRoom(code);
});

test('joinRoom adds a player to an existing room', () => {
  const { code } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  const { player, error } = joinRoom(code, 'Bob');
  assert.strictEqual(error, undefined);
  assert.strictEqual(player.name, 'Bob');
  assert.strictEqual(getRoom(code).players.length, 2);
  removeRoom(code);
});

test('joinRoom errors on unknown room code', () => {
  const { error } = joinRoom('ZZZZZ', 'Bob');
  assert.match(error, /not found/i);
});

test('findPlayerByToken finds a player by their reconnect token', () => {
  const { code, room } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  const token = room.players[0].reconnectToken;
  const found = findPlayerByToken(code, token);
  assert.strictEqual(found.name, 'Alice');
  removeRoom(code);
});

test('removeRoom deletes the room', () => {
  const { code } = createRoom('Alice', { playerCount: 5, optionalRoles: {} });
  removeRoom(code);
  assert.strictEqual(getRoom(code), undefined);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '../server/rooms.js'`

- [ ] **Step 3: Write the implementation**

```javascript
// server/rooms.js
const crypto = require('node:crypto');

const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion

function generateCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function makePlayer(name, id) {
  return {
    id,
    name,
    socketId: null,
    reconnectToken: crypto.randomUUID(),
    role: null,
    connected: false,
  };
}

function createRoom(hostName, settings) {
  const code = generateCode();
  const hostPlayer = makePlayer(hostName, crypto.randomUUID());
  const room = {
    code,
    hostId: hostPlayer.id,
    phase: 'lobby',
    players: [hostPlayer],
    settings,
    questTeamSizes: [],
    questResults: [],
    currentLeaderIndex: 0,
    currentProposal: null,
    rejectCountThisRound: 0,
  };
  rooms.set(code, room);
  return { code, room };
}

function joinRoom(code, playerName) {
  const room = rooms.get(code);
  if (!room) return { error: `Room ${code} not found.` };
  if (room.phase !== 'lobby') return { error: 'This game has already started.' };
  const player = makePlayer(playerName, crypto.randomUUID());
  room.players.push(player);
  return { player };
}

function getRoom(code) {
  return rooms.get(code);
}

function removeRoom(code) {
  rooms.delete(code);
}

function findPlayerByToken(code, reconnectToken) {
  const room = rooms.get(code);
  if (!room) return undefined;
  return room.players.find((p) => p.reconnectToken === reconnectToken);
}

module.exports = { createRoom, joinRoom, getRoom, removeRoom, findPlayerByToken };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add server/rooms.js tests/rooms.test.js
git commit -m "Add in-memory room store with join/reconnect lookup"
```

---

### Task 6: Socket wiring — host create, join, lobby, start game, role reveal

**Files:**
- Modify: `server/socketHandlers.js`
- Modify: `public/host.html` (create)
- Modify: `public/join.html` (create)
- Modify: `public/game.html` (create)
- Modify: `public/js/client.js` (create)
- Modify: `public/css/style.css` (create)

**Interfaces:**
- Consumes: `createRoom`, `joinRoom`, `getRoom`, `findPlayerByToken` (Task 5); `validateOptionalRoles`, `assignRoles`, `computeKnowledge`, `PLAYER_COUNT_TABLE` (Tasks 2-3).
- Produces socket events:
  - Client → server: `host:create {hostName, playerCount, optionalRoles}`, `player:join {code, name}`, `player:reconnect {code, reconnectToken}`, `host:start {code}`.
  - Server → client: `room:created {code}`, `room:joined {code, reconnectToken}`, `room:state {phase, players}` (broadcast to room on any roster change), `role:yours {role, alignment, seesPlayerIndexes, seesAsAmbiguous, playerNames}` (sent privately per-socket on start), `error:message {message}`.

This task has no separate automated test file — Socket.IO event wiring is exercised manually per the spec's testing approach ("manual click-through testing... using multiple phone-sized browser windows"). Tasks 2-5's automated tests already cover the logic this task calls into.

- [ ] **Step 1: Add room/lobby event handlers to `server/socketHandlers.js`**

```javascript
// server/socketHandlers.js
const { createRoom, joinRoom, getRoom, findPlayerByToken } = require('./rooms.js');
const { validateOptionalRoles, assignRoles, computeKnowledge } = require('./roleConfig.js');

function broadcastState(io, room) {
  io.to(room.code).emit('room:state', {
    phase: room.phase,
    players: room.players.map((p) => ({ name: p.name, connected: p.connected })),
  });
}

module.exports = function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    socket.on('host:create', ({ hostName, playerCount, optionalRoles }) => {
      const validation = validateOptionalRoles(playerCount, optionalRoles);
      if (!validation.valid) {
        socket.emit('error:message', { message: validation.error });
        return;
      }
      const { code, room } = createRoom(hostName, { playerCount, optionalRoles });
      room.players[0].socketId = socket.id;
      room.players[0].connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = room.players[0].reconnectToken;
      socket.emit('room:joined', { code, reconnectToken: room.players[0].reconnectToken });
      broadcastState(io, room);
    });

    socket.on('player:join', ({ code, name }) => {
      const { player, error } = joinRoom(code, name);
      if (error) {
        socket.emit('error:message', { message: error });
        return;
      }
      player.socketId = socket.id;
      player.connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = player.reconnectToken;
      socket.emit('room:joined', { code, reconnectToken: player.reconnectToken });
      broadcastState(io, getRoom(code));
    });

    socket.on('player:reconnect', ({ code, reconnectToken }) => {
      const room = getRoom(code);
      const player = findPlayerByToken(code, reconnectToken);
      if (!room || !player) {
        socket.emit('error:message', { message: 'Could not reconnect to that game.' });
        return;
      }
      player.socketId = socket.id;
      player.connected = true;
      socket.join(code);
      socket.data.code = code;
      socket.data.reconnectToken = reconnectToken;
      socket.emit('room:joined', { code, reconnectToken });
      if (player.role) {
        const knowledge = computeKnowledge(room.players.map((p) => p.role));
        const index = room.players.indexOf(player);
        socket.emit('role:yours', buildRolePayload(room, index, knowledge[index]));
      }
      broadcastState(io, room);
    });

    socket.on('host:start', ({ code }) => {
      const room = getRoom(code);
      if (!room || room.hostId !== room.players.find((p) => p.socketId === socket.id)?.id) return;
      const assignedRoles = assignRoles(room.settings.playerCount, room.settings.optionalRoles);
      room.players.forEach((player, i) => { player.role = assignedRoles[i]; });
      room.questTeamSizes = require('./roleConfig.js').PLAYER_COUNT_TABLE[room.settings.playerCount].quests;
      room.phase = 'roles';

      const knowledge = computeKnowledge(room.players.map((p) => p.role));
      room.players.forEach((player, i) => {
        io.to(player.socketId).emit('role:yours', buildRolePayload(room, i, knowledge[i]));
      });
      broadcastState(io, room);
    });

    socket.on('disconnect', () => {
      const room = getRoom(socket.data.code);
      if (!room) return;
      const player = room.players.find((p) => p.socketId === socket.id);
      if (player) player.connected = false;
      broadcastState(io, room);
    });
  });
};

function buildRolePayload(room, playerIndex, knowledge) {
  const player = room.players[playerIndex];
  const playerNames = room.players.map((p) => p.name);
  return {
    role: player.role.role,
    alignment: player.role.alignment,
    assassinDuty: player.role.assassinDuty,
    seesPlayerNames: knowledge.seesPlayerIndexes.map((i) => playerNames[i]),
    seesAsAmbiguousNames: knowledge.seesAsAmbiguous.map((i) => playerNames[i]),
  };
}
```

- [ ] **Step 2: Create `public/css/style.css`**

```css
:root {
  color-scheme: dark;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
body {
  margin: 0;
  background: #14141c;
  color: #f2f2f5;
}
.landing, .setup, .lobby, .role-reveal {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  padding: 1.5rem;
  box-sizing: border-box;
  text-align: center;
}
.button, button {
  font-size: 1.1rem;
  padding: 0.9rem 1.5rem;
  border-radius: 0.75rem;
  border: none;
  background: #5865f2;
  color: white;
  text-decoration: none;
  cursor: pointer;
  min-width: 200px;
}
button:disabled { background: #3a3a45; color: #888; }
input {
  font-size: 1.1rem;
  padding: 0.7rem;
  border-radius: 0.5rem;
  border: 1px solid #444;
  width: 100%;
  max-width: 280px;
  box-sizing: border-box;
}
.role-card {
  border: 2px solid #5865f2;
  border-radius: 1rem;
  padding: 1.5rem;
  max-width: 320px;
}
.error { color: #ff6b6b; }
```

- [ ] **Step 3: Create `public/host.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Host a Game — Avalon</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main class="setup">
    <h1>Host a Game</h1>
    <input id="hostName" placeholder="Your name" maxlength="20">
    <label>Players: <span id="countLabel">7</span></label>
    <input type="range" id="playerCount" min="5" max="14" value="7">
    <label><input type="checkbox" id="percival"> Percival</label>
    <label><input type="checkbox" id="mordred"> Mordred</label>
    <label><input type="checkbox" id="morgana"> Morgana</label>
    <label><input type="checkbox" id="oberon"> Oberon</label>
    <p id="validationError" class="error"></p>
    <button id="createBtn">Create Game</button>
  </main>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/js/client.js"></script>
  <script>
    initHostSetup();
  </script>
</body>
</html>
```

- [ ] **Step 4: Create `public/join.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Join a Game — Avalon</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main class="setup">
    <h1>Join a Game</h1>
    <input id="roomCode" placeholder="Room code" maxlength="5" style="text-transform:uppercase">
    <input id="playerName" placeholder="Your name" maxlength="20">
    <p id="joinError" class="error"></p>
    <button id="joinBtn">Join</button>
  </main>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/js/client.js"></script>
  <script>
    initJoin();
  </script>
</body>
</html>
```

- [ ] **Step 5: Create `public/game.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Avalon</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main id="app"></main>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/js/client.js"></script>
  <script>
    initGame();
  </script>
</body>
</html>
```

- [ ] **Step 6: Create `public/js/client.js`** (lobby + role-reveal portion; team/vote/quest/assassin/end phases added in Tasks 7-9)

```javascript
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
    window.location.href = '/game.html';
  });

  socket.on('error:message', ({ message }) => {
    document.getElementById('joinError').textContent = message;
  });
}

function renderLobby(state) {
  const app = document.getElementById('app');
  const rows = state.players.map((p) => `<li>${p.name} ${p.connected ? '' : '(disconnected)'}</li>`).join('');
  app.innerHTML = `
    <div class="lobby">
      <h1>Room ${localStorage.getItem('avalon:code')}</h1>
      <ul>${rows}</ul>
      <button id="startBtn">Start Game</button>
    </div>
  `;
  document.getElementById('startBtn').addEventListener('click', () => {
    socket.emit('host:start', { code: localStorage.getItem('avalon:code') });
  });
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
```

- [ ] **Step 7: Manual test**

Run: `npm start`, then open `http://localhost:3000` in three separate browser windows (or one regular + two incognito windows to get separate localStorage). In window 1, host a 5-player game with no optional roles. Join with the other two windows plus two more, using the room code shown. Confirm the lobby list updates live as each joins, then confirm Start Game sends each window a different private role.

Expected: all 5 windows show a role card with a role from the 5-player table (3 good, 2 evil, one of the evil players' card shows no "you know" list unless assassinDuty applies — 5-player default has no optional roles, so nobody has additional knowledge beyond alignment).

- [ ] **Step 8: Commit**

```bash
git add server/socketHandlers.js public/host.html public/join.html public/game.html public/js/client.js public/css/style.css
git commit -m "Wire up room creation, joining, lobby, and private role reveal"
```

---

### Task 7: Team proposal + voting

**Files:**
- Modify: `server/socketHandlers.js`
- Modify: `public/js/client.js`

**Interfaces:**
- Consumes: `nextLeaderIndex`, `tallyVotes` (Task 4); `room.questTeamSizes`, `room.currentLeaderIndex`, `room.currentProposal`, `room.rejectCountThisRound` (Task 5 data model).
- Produces socket events:
  - Client → server: `leader:propose {code, teamPlayerIndexes}`, `player:vote {code, approve}`.
  - Server → client: `proposal:new {leaderIndex, questNumber, teamSize, teamPlayerIndexes}`, `proposal:result {approved, votes}` (votes keyed by player name, revealed only after all votes are in).

- [ ] **Step 1: Add proposal/voting handlers to `server/socketHandlers.js`** (inside `registerSocketHandlers`, alongside the existing handlers)

```javascript
    socket.on('leader:propose', ({ code, teamPlayerIndexes }) => {
      const room = getRoom(code);
      if (!room) return;
      const questNumber = room.questResults.length + 1;
      const requiredSize = room.questTeamSizes[questNumber - 1];
      if (teamPlayerIndexes.length !== requiredSize) {
        socket.emit('error:message', { message: `This quest needs exactly ${requiredSize} players.` });
        return;
      }
      room.phase = 'voting';
      room.currentProposal = { questNumber, teamPlayerIndexes, votes: {} };
      io.to(code).emit('proposal:new', {
        leaderIndex: room.currentLeaderIndex,
        questNumber,
        teamSize: requiredSize,
        teamPlayerIndexes,
      });
    });

    socket.on('player:vote', ({ code, approve }) => {
      const room = getRoom(code);
      if (!room || !room.currentProposal) return;
      const voterIndex = room.players.findIndex((p) => p.socketId === socket.id);
      if (voterIndex === -1 || voterIndex in room.currentProposal.votes) return; // ignore dupes
      room.currentProposal.votes[voterIndex] = approve;

      if (Object.keys(room.currentProposal.votes).length === room.players.length) {
        const { approved } = tallyVotes(room.currentProposal.votes);
        const votesByName = {};
        room.players.forEach((p, i) => { votesByName[p.name] = room.currentProposal.votes[i]; });
        io.to(code).emit('proposal:result', { approved, votes: votesByName });

        if (approved) {
          room.rejectCountThisRound = 0;
          room.phase = 'questing';
          io.to(code).emit('quest:begin', {
            questNumber: room.currentProposal.questNumber,
            teamPlayerIndexes: room.currentProposal.teamPlayerIndexes,
          });
        } else {
          room.rejectCountThisRound += 1;
          const gameEnd = checkGameEnd({
            questResults: room.questResults,
            rejectCountThisRound: room.rejectCountThisRound,
          });
          if (gameEnd.ended) {
            room.phase = 'ended';
            io.to(code).emit('game:ended', gameEnd);
            return;
          }
          room.currentLeaderIndex = nextLeaderIndex(room.currentLeaderIndex, room.players.length);
          room.currentProposal = null;
          room.phase = 'proposing';
          io.to(code).emit('proposal:rejected-next-leader', { leaderIndex: room.currentLeaderIndex });
        }
      }
    });
```

Add the two new imports at the top of `server/socketHandlers.js`:

```javascript
const { tallyVotes, nextLeaderIndex, checkGameEnd } = require('./gameLogic.js');
```

- [ ] **Step 2: Extend `public/js/client.js`** — replace the `initGame` function's `room:state` handler and add proposal/voting rendering

```javascript
// add alongside the other render* functions in client.js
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
```

Update `initGame` to track `latestPlayers`/`myPlayerIndex` and wire the new events:

```javascript
// replace the socket.on('room:state', ...) block inside initGame with:
  socket.on('room:state', (state) => {
    latestPlayers = state.players;
    myPlayerIndex = state.players.findIndex((p) => p.name === localStorage.getItem('avalon:name'));
    if (state.phase === 'lobby') renderLobby(state);
  });

  socket.on('proposal:new', ({ leaderIndex, questNumber, teamSize }) => {
    renderProposing({ players: latestPlayers }, leaderIndex, questNumber, teamSize);
  });

  socket.on('proposal:result', ({ approved, votes }) => {
    const summary = Object.entries(votes).map(([name, v]) => `${name}: ${v ? 'Approve' : 'Reject'}`).join(', ');
    document.getElementById('app').innerHTML = `<div class="lobby"><p>${approved ? 'Approved' : 'Rejected'} — ${summary}</p></div>`;
  });

  socket.on('proposal:rejected-next-leader', () => {
    // proposing screen re-renders on the next 'proposal:new' broadcast the new leader triggers
  });
```

Also store the player's own name on join so `myPlayerIndex` can be found — add this line inside both `initHostSetup`'s and `initJoin`'s `room:joined` handlers, right before `localStorage.setItem('avalon:code', code)`:

```javascript
    localStorage.setItem('avalon:name', document.getElementById('hostName')?.value || document.getElementById('playerName')?.value || 'Player');
```

- [ ] **Step 3: Manual test**

Run: `npm start`. With the 5 windows from Task 6's manual test still open (or a fresh 5-window setup), start the game, then as the first quest's leader propose a team and have all 5 windows vote.

Expected: non-leader windows see the "is proposing" waiting message while the leader picks; once proposed, all 5 windows show Approve/Reject; once all vote, all windows show the same approved/rejected summary; on reject, the next player becomes leader and a new proposal round begins; 5 straight rejects ends the game (`game:ended` with `reason: 'five-rejects'` — confirmable via the browser console since Task 9 adds the visual end screen).

- [ ] **Step 4: Commit**

```bash
git add server/socketHandlers.js public/js/client.js
git commit -m "Add team proposal and voting flow"
```

---

### Task 8: Quest resolution

**Files:**
- Modify: `server/socketHandlers.js`
- Modify: `public/js/client.js`

**Interfaces:**
- Consumes: `resolveQuest`, `checkGameEnd` (Task 4); `room.questTeamSizes`, `room.settings` (Task 5).
- Produces socket events:
  - Client → server: `quest:submitCard {code, fail}` (only accepted from players on the current quest team; server rejects `fail: true` from Good-aligned players outright, not just the UI).
  - Server → client: `quest:result {questNumber, success, failCount}`, `game:ended {ended, winner, reason}` on a 3-fail loss.

- [ ] **Step 1: Add quest handler to `server/socketHandlers.js`**

```javascript
    socket.on('quest:submitCard', ({ code, fail }) => {
      const room = getRoom(code);
      if (!room || room.phase !== 'questing' || !room.currentProposal) return;
      const playerIndex = room.players.findIndex((p) => p.socketId === socket.id);
      if (!room.currentProposal.teamPlayerIndexes.includes(playerIndex)) return;

      const player = room.players[playerIndex];
      if (player.role.alignment === 'good' && fail) return; // Good can never submit Fail, even if asked to.

      room.currentProposal.cards = room.currentProposal.cards || {};
      if (playerIndex in room.currentProposal.cards) return; // ignore duplicate submits
      room.currentProposal.cards[playerIndex] = fail;

      const teamSize = room.currentProposal.teamPlayerIndexes.length;
      if (Object.keys(room.currentProposal.cards).length === teamSize) {
        const questNumber = room.currentProposal.questNumber;
        const config = require('./roleConfig.js').PLAYER_COUNT_TABLE[room.settings.playerCount];
        const cardsArray = Object.values(room.currentProposal.cards);
        const { success, failCount } = resolveQuest(cardsArray, questNumber, config.twoFailQuest);

        room.questResults.push(success);
        io.to(code).emit('quest:result', { questNumber, success, failCount });

        const gameEnd = checkGameEnd({ questResults: room.questResults, rejectCountThisRound: 0 });
        if (gameEnd.ended) {
          room.phase = 'ended';
          io.to(code).emit('game:ended', gameEnd);
          return;
        }

        const successCount = room.questResults.filter((r) => r === true).length;
        if (successCount >= 3) {
          room.phase = 'assassin';
          io.to(code).emit('assassin:phase-begin', {});
          return;
        }

        room.currentLeaderIndex = nextLeaderIndex(room.currentLeaderIndex, room.players.length);
        room.currentProposal = null;
        room.phase = 'proposing';
        io.to(code).emit('proposal:rejected-next-leader', { leaderIndex: room.currentLeaderIndex });
      }
    });
```

Add the new import at the top of `server/socketHandlers.js`:

```javascript
const { tallyVotes, nextLeaderIndex, checkGameEnd, resolveQuest } = require('./gameLogic.js');
```

(replacing the Task 7 import line of the same name.)

- [ ] **Step 2: Extend `public/js/client.js`** — render the quest card screen and result

```javascript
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
      <button id="failBtn">Fail</button>
    </div>
  `;
  document.getElementById('successBtn').addEventListener('click', () => submitCard(false));
  document.getElementById('failBtn').addEventListener('click', () => submitCard(true));
}

function submitCard(fail) {
  socket.emit('quest:submitCard', { code: localStorage.getItem('avalon:code'), fail });
  document.getElementById('app').innerHTML = '<div class="lobby"><p>Card submitted. Waiting for the rest of the team...</p></div>';
}
```

Add these event bindings inside `initGame`, alongside the Task 7 ones:

```javascript
  let currentTeamPlayerIndexes = [];

  socket.on('quest:begin', ({ teamPlayerIndexes }) => {
    currentTeamPlayerIndexes = teamPlayerIndexes;
    renderQuesting(myPlayerIndex, teamPlayerIndexes);
  });

  socket.on('quest:result', ({ questNumber, success, failCount }) => {
    document.getElementById('app').innerHTML = `<div class="lobby"><p>Quest ${questNumber}: ${success ? 'Success' : 'Fail'} (${failCount} fail card${failCount === 1 ? '' : 's'})</p></div>`;
  });
```

Note: the Good-player UI still shows a Fail button here per usability, but per the spec's requirement, Good players must not be able to actually submit Fail — that enforcement already happens server-side in Step 1 (`if (player.role.alignment === 'good' && fail) return;`). To satisfy the spec's UI requirement directly (disabled, not just discouraged), replace `renderQuesting`'s button markup with a check using the role payload saved from `role:yours`. Add a module-level variable to `client.js`:

```javascript
let myAlignment = null; // set in the role:yours handler
```

Add `myAlignment = role.alignment;` as the first line inside the existing `socket.on('role:yours', (role) => { ... })` handler in `initGame`. Then update `renderQuesting`'s team-member branch:

```javascript
  app.innerHTML = `
    <div class="lobby">
      <h2>Submit your quest card</h2>
      <button id="successBtn">Success</button>
      <button id="failBtn" ${myAlignment === 'good' ? 'disabled' : ''}>Fail</button>
    </div>
  `;
```

- [ ] **Step 3: Manual test**

Run: `npm start`. Play through a full 5-window game to the point of a quest team being approved; submit cards from each team member. Confirm: Good-aligned team members see the Fail button disabled and cannot submit a fail even by trying; Evil team members can pick either; the result broadcasts a success/fail count to all 5 windows without revealing who chose what; on the 3rd successful quest, all windows receive `assassin:phase-begin` (visual screen added in Task 9); on the 3rd failed quest, `game:ended` fires with `reason: 'three-fails'`.

- [ ] **Step 4: Commit**

```bash
git add server/socketHandlers.js public/js/client.js
git commit -m "Add quest card submission and resolution, enforcing Good-cannot-fail server-side"
```

---

### Task 9: Assassin phase + end screen

**Files:**
- Modify: `server/socketHandlers.js`
- Modify: `public/js/client.js`

**Interfaces:**
- Consumes: `room.players` role data (Task 3/5).
- Produces socket events:
  - Client → server: `assassin:guess {code, guessedPlayerIndex}`.
  - Server → client: `game:ended {ended, winner, reason}` with `reason` extended to include `'assassin-correct'` and `'assassin-wrong'`; `game:finalReveal {players: [{name, role, alignment}]}` sent to everyone once the game ends by any path.

- [ ] **Step 1: Add the assassin-guess handler to `server/socketHandlers.js`**, and send the final reveal on every path that ends the game

```javascript
    socket.on('assassin:guess', ({ code, guessedPlayerIndex }) => {
      const room = getRoom(code);
      if (!room || room.phase !== 'assassin') return;
      const guesser = room.players.find((p) => p.socketId === socket.id);
      if (!guesser || !(guesser.role.role === 'assassin' || guesser.role.assassinDuty)) return;

      const guessedPlayer = room.players[guessedPlayerIndex];
      const correct = guessedPlayer.role.role === 'merlin';
      room.phase = 'ended';
      const result = {
        ended: true,
        winner: correct ? 'evil' : 'good',
        reason: correct ? 'assassin-correct' : 'assassin-wrong',
      };
      io.to(code).emit('game:ended', result);
      emitFinalReveal(io, room);
    });
```

Add an `emitFinalReveal` helper and call it from the other two `game:ended` emit sites (the reject-based and fail-based ones added in Tasks 7-8):

```javascript
function emitFinalReveal(io, room) {
  io.to(room.code).emit('game:finalReveal', {
    players: room.players.map((p) => ({ name: p.name, role: p.role.role, alignment: p.role.alignment })),
  });
}
```

Update the two earlier `io.to(code).emit('game:ended', gameEnd);` call sites (one in `player:vote` for five-rejects, one in `quest:submitCard` for three-fails) to also call `emitFinalReveal(io, room);` on the following line.

- [ ] **Step 2: Extend `public/js/client.js`** — assassin-guess screen and end screen

```javascript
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
```

Add these bindings inside `initGame`, and hold onto the last `role:yours` payload and `game:ended` result so the reveal (which can arrive in either order relative to `game:finalReveal`) always has both pieces before rendering:

```javascript
  let myRolePayload = null;
  let pendingEndResult = null;

  // inside the existing socket.on('role:yours', (role) => { ... }) handler, add:
  myRolePayload = role;

  socket.on('assassin:phase-begin', () => {
    renderAssassinPhase(myPlayerIndex, latestPlayers, myRolePayload);
  });

  socket.on('game:ended', (result) => {
    pendingEndResult = result;
  });

  socket.on('game:finalReveal', (finalReveal) => {
    renderEndScreen(pendingEndResult, finalReveal);
  });
```

- [ ] **Step 3: Manual test**

Run: `npm start`. Play a full 5-window game through to 3 quest successes; confirm only the Assassin's window (or the flagged Minion's window, if no optional evil roles were toggled) gets the guess screen, everyone else sees the waiting message; submit a guess and confirm all 5 windows show the same win/loss screen with the full role reveal. Repeat once forcing a 3rd quest fail instead, and once forcing 5 straight rejects, confirming both also reach the same end screen with correct `winner`/`reason` values.

- [ ] **Step 4: Commit**

```bash
git add server/socketHandlers.js public/js/client.js
git commit -m "Add Assassin's final guess phase and shared end screen"
```

---

### Task 10: Disconnect grace period for stalled leader/Assassin turns

**Files:**
- Modify: `server/socketHandlers.js`
- Test: `tests/gameLogic.test.js` (grace-period timing logic extracted for testability)

**Interfaces:**
- Consumes: `nextLeaderIndex` (Task 4).
- Produces: `server/gameLogic.js` gains `scheduleGracePeriodSkip(callback, ms)` — a thin wrapper the tests can call with a short `ms` value instead of the real 60000, and socket handlers call with the real 60-second value.

- [ ] **Step 1: Write the failing test**

```javascript
// append to tests/gameLogic.test.js
const { scheduleGracePeriodSkip } = require('../server/gameLogic.js');

test('scheduleGracePeriodSkip calls back after the given delay', (t, done) => {
  let called = false;
  const handle = scheduleGracePeriodSkip(() => { called = true; done(); }, 10);
  assert.strictEqual(called, false); // hasn't fired yet, synchronously
  assert.ok(handle); // returns a cancellable handle
});

test('scheduleGracePeriodSkip can be cancelled before it fires', () => {
  let called = false;
  const handle = scheduleGracePeriodSkip(() => { called = true; }, 10);
  clearTimeout(handle);
  assert.strictEqual(called, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `scheduleGracePeriodSkip is not a function`

- [ ] **Step 3: Add to `server/gameLogic.js`**

```javascript
// append to server/gameLogic.js
function scheduleGracePeriodSkip(callback, ms) {
  return setTimeout(callback, ms);
}

module.exports.scheduleGracePeriodSkip = scheduleGracePeriodSkip;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (all tests, including the timer test which resolves in ~10ms via the `done` callback)

- [ ] **Step 5: Wire it into `server/socketHandlers.js`** — start a grace timer whenever a proposal or assassin phase begins, cancel it if the relevant player acts in time

```javascript
// add near the top of socketHandlers.js, alongside other requires:
const { scheduleGracePeriodSkip } = require('./gameLogic.js');
const GRACE_PERIOD_MS = 60000;

// in host:start, after room.phase = 'roles', track pending timers per room:
// (add this once, near broadcastState's definition)
const graceTimers = new Map(); // code -> timer handle

// wherever a new proposing phase begins (host:start's initial round, and both
// places that set room.phase = 'proposing' after a reject or a completed quest),
// add right after emitting the phase-change event:
  const existing = graceTimers.get(room.code);
  if (existing) clearTimeout(existing);
  graceTimers.set(room.code, scheduleGracePeriodSkip(() => {
    const currentRoom = getRoom(room.code);
    if (!currentRoom || currentRoom.phase !== 'proposing') return;
    const leader = currentRoom.players[currentRoom.currentLeaderIndex];
    if (leader.connected) return; // leader is fine, just slow — don't force-skip a connected player
    currentRoom.currentLeaderIndex = nextLeaderIndex(currentRoom.currentLeaderIndex, currentRoom.players.length);
    io.to(room.code).emit('proposal:rejected-next-leader', { leaderIndex: currentRoom.currentLeaderIndex });
  }, GRACE_PERIOD_MS));

// and wherever assassin phase begins (io.to(code).emit('assassin:phase-begin', {})):
  graceTimers.set(room.code, scheduleGracePeriodSkip(() => {
    const currentRoom = getRoom(room.code);
    if (!currentRoom || currentRoom.phase !== 'assassin') return;
    const assassinPlayer = currentRoom.players.find((p) => p.role.role === 'assassin' || p.role.assassinDuty);
    if (assassinPlayer.connected) return;
    currentRoom.phase = 'ended';
    const result = { ended: true, winner: 'good', reason: 'assassin-timed-out' };
    io.to(room.code).emit('game:ended', result);
    emitFinalReveal(io, currentRoom);
  }, GRACE_PERIOD_MS));

// clear the pending timer whenever the corresponding action actually happens:
// - at the top of the `leader:propose` handler, add: clearTimeout(graceTimers.get(code));
// - at the top of the `assassin:guess` handler, add: clearTimeout(graceTimers.get(code));
```

- [ ] **Step 6: Manual test**

Run: `npm start`. Start a game, then close the current leader's browser tab (simulating a dropped phone) without proposing a team. Confirm the game does not visibly hang for the other players within the 60-second window — for a faster manual check, temporarily change `GRACE_PERIOD_MS` to `5000`, verify the skip happens, then change it back to `60000` before committing.

- [ ] **Step 7: Commit**

```bash
git add server/gameLogic.js server/socketHandlers.js tests/gameLogic.test.js
git commit -m "Add 60-second grace period auto-skip for a disconnected leader or Assassin"
```

---

### Task 11: Deploy to Render

**Files:**
- Create: `render.yaml`

**Interfaces:** none (deployment config only).

- [ ] **Step 1: Create `render.yaml`**

```yaml
services:
  - type: web
    name: avalon-mobile
    env: node
    plan: free
    buildCommand: npm install
    startCommand: npm start
    envVars:
      - key: NODE_VERSION
        value: 20.11.0
```

- [ ] **Step 2: Commit**

```bash
git add render.yaml
git commit -m "Add Render deployment config"
```

- [ ] **Step 3: Push to a GitHub repo and connect it in Render**

This step is manual and happens outside this codebase — listed here so it isn't missed:
1. Create a new empty GitHub repo (e.g. `avalon-mobile`).
2. `git remote add origin <your-repo-url>` then `git push -u origin main`.
3. In the Render dashboard: New → Web Service → connect the GitHub repo → Render auto-detects `render.yaml` → Create Web Service.
4. Wait for the first deploy to finish, then open the `.onrender.com` URL Render gives you on a phone to confirm the landing page loads.

---

## Manual Verification Checklist (run once all tasks are done)

- [ ] Host a 14-player game with all four optional roles toggled on; confirm the validator does NOT block it (14 players → 5 evil slots, 4 special evil roles fit).
- [ ] Host a 5-player game with all four optional roles toggled on; confirm the validator DOES block it with a clear message (5 players → 2 evil slots, 4 special roles don't fit).
- [ ] Play one full game to a Good win via 3 successes + a wrong Assassin guess.
- [ ] Play one full game to an Evil win via 3 quest fails.
- [ ] Play one full game to an Evil win via 5 straight rejected proposals.
- [ ] Confirm a Good player physically cannot submit a Fail card (button disabled, and a forged event from dev tools is still rejected server-side).
- [ ] Refresh a non-leader player's browser mid-game; confirm they land back on the correct current screen instead of the landing page.
- [ ] Open the deployed Render URL from an actual phone (not just desktop responsive mode) and play one round to confirm layouts and buttons work on a real mobile browser.
