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
