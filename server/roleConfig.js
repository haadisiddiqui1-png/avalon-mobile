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
