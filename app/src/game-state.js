// app/src/game-state.js — local single-device model for the Phase-2 game
// prototype. NO cross-device sync yet (that needs a server); this seeds fake
// players/scores so every screen and the full navigation loop are explorable.
// Logic mirrors design/design_handoff_tallybone/Tallybone Phase 2 Game.dc.html.

// Code alphabet excludes the read-aloud lookalikes O/0/I/1 (the #1 join failure).
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SEAT_TOKENS = ['#5BB5D9', '#E5DCC2', '#F23535', '#D9D8D0', '#9FD6EC', '#E0A02C'];
export const MAX_SEATS = 6;

export function mintCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

export function initials(name) {
  return (name || '').slice(0, 2).toUpperCase();
}

// Round 1 opens on double-twelve. After that the manager CHOOSES the next
// round's starting double (whatever double is in a player's hand) — it is no
// longer a fixed step-down. This is the suggested default in the picker: one
// below the current (and back up to 1 after double-blank).
export function suggestedNextDouble(game) {
  return game.currentDouble > 0 ? game.currentDouble - 1 : 1;
}

export function createGame() {
  return {
    code: mintCode(),
    managerName: '',
    playerName: '',
    entry: '',
    copied: false,
    roundNum: 1,
    currentDouble: 12, // round 1 opens on 12/12; the manager picks it thereafter
    players: [
      { name: 'Rosa', manager: true, you: true },
      { name: 'Dee' },
      { name: 'Marco' },
      { name: 'Bea', joining: true },
    ],
    // Fake per-round + running totals so standings/manager/game-over render.
    // `total` null = hasn't turned in this round yet.
    scores: {
      Rosa: { total: 31, last: 0, final: 31 },
      Dee: { total: 58, last: 22, final: 58 },
      Marco: { total: 44, last: 17, final: 44 },
      Bea: { total: null, last: null, final: 66 },
    },
  };
}

export function seated(game) {
  return game.players.filter((p) => !p.removed);
}

// Attach seat token + score to each seated player (index-based seat color).
export function scoredPlayers(game) {
  return seated(game).map((p, i) => {
    const sc = game.scores[p.name] || {};
    return {
      ...p,
      token: SEAT_TOKENS[i % SEAT_TOKENS.length],
      total: sc.total ?? null,
      last: sc.last ?? 0,
      final: sc.final ?? 0,
    };
  });
}

// Standings ascending by total, players who haven't turned in sorted last.
export function ranked(game) {
  return [...scoredPlayers(game)].sort(
    (a, b) => (a.total === null) - (b.total === null) || (a.total - b.total));
}

export function finalRanked(game) {
  return [...scoredPlayers(game)].sort((a, b) => a.final - b.final);
}
