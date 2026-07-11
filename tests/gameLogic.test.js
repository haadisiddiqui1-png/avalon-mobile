const test = require('node:test');
const assert = require('node:assert');
const { tallyVotes, resolveQuest, nextLeaderIndex, checkGameEnd, scheduleGracePeriodSkip } = require('../server/gameLogic.js');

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
