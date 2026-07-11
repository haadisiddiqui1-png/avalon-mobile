# Avalon Mobile (5-14 Players) — Design Spec

## Purpose
A mobile-web-browser version of Avalon (The Resistance: Avalon) that supports 5-14 players instead of the official 5-10 cap, playable with friends where each person joins on their own phone with a room code. Same core rules and roles as the physical game; extended player counts are a homebrew extrapolation since no official ruleset exists above 10.

## Non-goals (out of scope for v1)
- Chat/voice
- Spectator mode
- Persistent accounts, stats, or history across game nights
- Any player count below 5 or above 14
- Matching netgames.io's visual style — this uses its own simple, clean design

## Roles & Player Counts

### Official range (5-10 players) — from published rules, unchanged
| Players | Good | Evil | Q1 | Q2 | Q3 | Q4 | Q5 |
|---|---|---|---|---|---|---|---|
| 5 | 3 | 2 | 2 | 3 | 2 | 3 | 3 |
| 6 | 4 | 2 | 2 | 3 | 4 | 3 | 4 |
| 7 | 4 | 3 | 2 | 3 | 3 | 4* | 4 |
| 8 | 5 | 3 | 3 | 4 | 4 | 5 | 5 |
| 9 | 6 | 3 | 3 | 4 | 4 | 5 | 5 |
| 10 | 6 | 4 | 3 | 4 | 4 | 5 | 5 |

\* Quest 4 in 7+ player games requires at least 2 Fail cards to fail the quest (all other quests/counts need only 1 Fail).

### Extrapolated range (11-14 players) — homebrew, not officially verified, subject to playtest adjustment
| Players | Good | Evil | Q1 | Q2 | Q3 | Q4 | Q5 |
|---|---|---|---|---|---|---|---|
| 11 | 7 | 4 | 3 | 4 | 4 | 5 | 5 |
| 12 | 8 | 4 | 3 | 4 | 5 | 5 | 6 |
| 13 | 9 | 4 | 3 | 5 | 5 | 6 | 6 |
| 14 | 9 | 5 | 4 | 5 | 5 | 6 | 6 |

The 2-Fail-required rule for one specific quest (as in the 7+ official rule) carries forward to the 11-14 range on whichever quest the host's toggled settings put at the largest team size — server-computed, not hardcoded per count.

### Roles
**Good:** Merlin (always in play, knows all Evil), Percival (optional, knows Merlin — and Morgana if she's in play, without being told which is which), Loyal Servant of Arthur (vanilla, fills remaining Good slots).

**Evil:** Assassin (always in play if any optional evil role is enabled — otherwise plain Minion takes the "guess Merlin" duty), Mordred (optional, hidden from Merlin's sight), Morgana (optional, appears to Percival as a possible Merlin), Oberon (optional, hidden from and to the other Evil players), Minion of Mordred (vanilla, fills remaining Evil slots).

Decision from earlier discussion: **do nothing special to rebalance the Assassin's final guess at higher player counts** — Merlin naturally gets more cover in a bigger Good team, and that's an accepted, known effect of scaling up rather than something to patch.

### Role Toggle Validation
Host picks player count first, then checks boxes for which optional roles (Percival, Mordred, Morgana, Oberon) are in play. Server validates:
- Number of optional Evil roles checked (Mordred/Morgana/Oberon/Assassin) cannot exceed that player count's total Evil slots.
- Percival cannot be checked if... (no constraint beyond Good slot count, since Percival is the only optional Good role).
- If validation fails, the "Start"/"Create" button stays disabled with an inline message naming which toggle to remove.

## Architecture
Single Node.js service (Socket.IO + Express) deployed to Render. Serves the static frontend (HTML/CSS/vanilla JS) and holds a WebSocket connection per connected player. All game state lives in server memory, keyed by room code — no database. A room is discarded when empty or finished.

## Screens & Flow
1. **Landing:** "Host a Game" / "Join a Game."
2. **Host setup:** player count slider (5-14), optional-role checkboxes (validated live per above), "Create" button → room code + shareable link.
3. **Join:** enter room code (or follow link, code pre-filled) + name → lobby.
4. **Lobby:** live list of joined players; host sees "Start" once player count matches setup.
5. **Role reveal:** private per-player screen showing role, alignment, and known allies/targets per role rules above. Dismiss-and-can-reveal-again-on-tap, not persistently on-screen.
6. **Team proposal:** current leader picks required number of teammates from the roster; everyone else sees a waiting state.
7. **Voting:** all players get Approve/Reject on the proposed team; results reveal simultaneously.
8. **Quest resolution:** only team members get a card choice; Good players' UI only offers Success (Fail is disabled, not just discouraged). Results show success/fail tally only, never who chose what.
9. **Assassin phase:** triggers only if Good reaches 3 successful quests; only the Assassin's phone gets a "pick who is Merlin" screen.
10. **End screen:** full role reveal + win/loss for all players.

## Data Model (in-memory, per room)
```
Room {
  code, hostId, phase,
  players: [{ id, name, socketId, reconnectToken, role, connected }],
  settings: { playerCount, optionalRoles: {...} },
  questTeamSizes: [...], questResults: [...],
  currentLeaderIndex, currentProposal: { team, votes }, rejectCountThisRound
}
```

## Reconnect & Error Handling
- Each player's browser stores a `reconnectToken` in localStorage. On reload/reconnect, the client sends this token; the server matches it to the player's existing state and resends the correct current screen (role, phase, etc.).
- Room-not-found on join: clear inline error, no crash.
- Host disconnecting has no special runtime effect — host is only a setup-time role.
- If the current leader or Assassin disconnects mid-turn, a 60-second grace period is applied before the server auto-skips (advances leader / auto-fails the assassin guess) so one dropped phone can't freeze the game.
- Duplicate vote/quest-card submissions from the same player in the same phase are ignored (first one counts).

## Testing Approach
No UI framework, so testing is targeted:
- Automated unit tests for the role/count validator (section "Role Toggle Validation") and the vote-tally / quest-resolution logic, since bugs there are subtle and easy to miss by eye.
- Manual click-through testing of the full flow using multiple phone-sized browser windows to simulate several players at once.

## Open Risks
- 11-14 player Good/Evil ratios and quest sizes are homebrew extrapolations, not verified against any published ruleset — expect to adjust after actually playing a few games at that scale.
- In-memory-only state means an active room is lost if the Render service restarts mid-game (rare on an actively-connected service, but possible on a redeploy).
