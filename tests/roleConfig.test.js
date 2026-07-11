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
