# Domino Counter — Design-System Brief

A ready-to-paste brief for a design agent (e.g. Claude in a design tool) to produce a
simple, phone-first design system and screen mockups for this app.

**Before using:** fill the two marked slots — paste your color-palette hex values and
attach the splash screen — so the design is built on the existing brand, not a new one.
The semantic status colors (confidence "ok/check" bands, the duplicate warning) should be
derived to sit alongside your palette; share the palette so they don't collide.

Scope note: Phase 1 (the scanner) ships first and should be designed first; Phase 2 (the
game layer) is the product vision and is designed here for a coherent system, but is not
built until the Phase 1 accuracy gates close (see `docs/build-plan-v2.md`).

---

```
You are my product designer. Build a SIMPLE, phone-first design system and screen
mockups for an app called "Domino Counter." Keep it lean — a small, coherent kit,
not an enterprise system. Deliver it as visual mockups plus a short design-token sheet.

=== WHAT THE APP IS ===
A companion scoring app for Mexican Train Dominoes (a double-12 set — each tile half
shows 0–12 pips). It has two parts:

PHASE 1 — THE SCANNER (design this first, it ships first):
Players point their phone camera at their leftover domino tiles; the app detects each
tile and counts the pips on both halves on-device, then shows the reads for the player
to confirm or correct. No accounts, no server, works at a game table.

PHASE 2 — THE GAME LAYER (design the vision, ships later):
A lightweight multiplayer scorekeeper. One player starts a game and gets a 5-character
code; up to 6 players join by entering the code + their name (no login). Each round has
a "starting double" that walks 0/0 → 12/12 → back to 0/0. When a round ends, the winner
taps to claim 0 points; everyone else scans their remaining tiles (Phase-1 scanner) and
submits the pip total. Standings are cumulative; lowest total wins. Players can rejoin
with the same code.

=== WHO / WHERE / HOW ===
- Users: casual players, all ages, sitting around a table mid-game.
- Device: personal phones, portrait, often one-handed. Put primary actions in easy
  bottom reach.
- Environment: variable indoor lighting, glare. Needs high contrast and large tap targets.
- A scan takes a few seconds for a multi-tile photo — the progress state must feel alive,
  not frozen.

=== EXISTING ASSETS — BUILD ON THESE (do not replace) ===
Match this palette and the splash's visual language for full continuity.
[PASTE YOUR COLOR PALETTE HEX VALUES HERE]
[ATTACH THE SPLASH SCREEN]

=== DESIGN PRINCIPLES ===
1. Simple over clever. Minimal chrome, generous spacing, one clear action per screen.
2. Phone-first, thumb-friendly, portrait.
3. Color is NEVER the only signal — every status (confidence, warning, error) also uses an
   icon and/or text label (accessibility + colorblind users).
4. Lean into a light domino/pip visual motif for identity, but keep screens uncluttered.

=== SCREENS TO DESIGN ===
PHASE 1 (scanner):
1. Splash / launch (already exists — reference only for style).
2. Camera capture — live viewfinder with corner-bracket framing guides, a big capture
   button, a short "leave a small gap between tiles — don't stack or touch them" hint, an
   "upload a photo instead" fallback, and a camera-permission-denied state.
3. Scanning / progress — an engaging indeterminate progress state for a multi-second scan.
4. Review & correct results — the heart of the app. Show the captured photo with tile
   outlines, then a grid of compact per-tile cards. Each card: a cropped thumbnail of that
   tile, its two pip counts in "first / second" slash notation as editable steppers, a
   confidence indicator (a calm "looks good" vs an "please check" state), a "not a tile"
   dismiss, and a "duplicate — one of these is wrong" warning (a real set has no repeats,
   so two identical reads means one is wrong). A running total and a Submit action.
5. Empty / error states — "no tiles detected," "camera unavailable."

PHASE 2 (game layer — vision):
6. Home — Start a game, or Join a game.
7. Create game — you're the manager; display the shareable 5-character code prominently.
8. Join game — enter the 5-character code + your name.
9. Lobby — list of joined players (up to 6); manager can start.
10. Round screen — current round number + the current starting double (shown as a domino);
    "I won this round" for the winner, "Scan my tiles" for everyone else.
11. Submit round score — reuses the scanner review, then confirms the round total.
12. Standings — cumulative leaderboard, updates as scores come in, highlights the leader.
13. Manager controls — start next round, remove a player.
14. Game over — final standings, lowest total wins.

=== SIGNATURE COMPONENTS TO SPECIFY ===
- Tile review card (thumbnail + slash-notation steppers + status).
- Status system: confidence bands (ok / check) and the impossible-duplicate warning — each
  as color + icon + text.
- Buttons (primary / secondary), number stepper input, banner/hint, progress indicator,
  app header, bottom action bar, standings list row, the join-code display, player tokens.
- A small "domino" element that can render any 0–12 / 0–12 face (used for the round's
  starting double and could theme empty states).

=== DELIVERABLES ===
1. A one-page design-token sheet: color roles (surface, text, primary, and semantic
   success/warning/error derived to sit with my palette), a small type scale, spacing
   scale, corner radius, and elevation.
2. The component specs above in default / pressed / disabled / error states.
3. Mockups of every screen listed, phone portrait, prioritizing the Phase-1 scanner set.

Ask me any clarifying questions before you start, then propose the token sheet first so we
agree on foundations before you mock up screens.
```
