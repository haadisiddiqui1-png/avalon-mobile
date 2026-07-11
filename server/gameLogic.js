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

function scheduleGracePeriodSkip(callback, ms) {
  return setTimeout(callback, ms);
}

module.exports = { tallyVotes, resolveQuest, nextLeaderIndex, checkGameEnd, scheduleGracePeriodSkip };
