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
