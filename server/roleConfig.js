const crypto = require('node:crypto');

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
  const totalSpecialEvil = specialEvilCount + 1; // the Assassin is in every game

  if (totalSpecialEvil > config.evil) {
    const extra = totalSpecialEvil - config.evil;
    return {
      valid: false,
      error: `Too many special evil roles for ${playerCount} players. Turn off ${extra} of Mordred, Morgana or Oberon.`,
    };
  }

  return { valid: true, error: null };
}

function shuffle(array) {
  const copy = array.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function assignRoles(playerCount, optionalRoles) {
  const config = PLAYER_COUNT_TABLE[playerCount];
  const good = ['merlin'];
  if (optionalRoles.percival) good.push('percival');
  while (good.length < config.good) good.push('servant');

  const evil = ['assassin'];
  for (const role of ['mordred', 'morgana', 'oberon']) if (optionalRoles[role]) evil.push(role);
  while (evil.length < config.evil) evil.push('minion');

  return shuffle([
    ...good.map((role) => ({ role, alignment: 'good' })),
    ...evil.map((role) => ({ role, alignment: 'evil' })),
  ]);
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
