# M3-2: Tallybone Phase-1 Scanner UI — Implementation Plan

> **For agentic workers:** execute task-by-task. This plan is written for **inline
> execution** with the design bundle open as the pixel-accurate source of truth —
> each task points at the exact `design/design_handoff_tallybone/*.dc.html` file and
> README section for values, rather than inlining ~2000 lines of CSS here. Read the
> named design file when you build each task.

**Goal:** Recreate the Tallybone Phase-1 scanner (capture → scanning → review & correct
→ submitted, plus permission-denied / no-tiles / camera-unavailable branches) in `app/`
using the approved high-fidelity design handoff, on top of the existing (untouched)
`scanner/` module and the current `camera.js` / `upload.js` / `scan.js`.

**Architecture:** Refactor the single imperative `app/src/main.js` into a small
**screen state machine** (one `screen` enum + derived state, per the handoff's State
Management section). Each screen is a render module. A Tallybone visual system (design
tokens as CSS custom properties + a small set of shared component factories, including a
`Domino` renderer) styles everything. No framework — vanilla JS + Vite, matching M3-1.

**Tech Stack:** Vite + vanilla JS/CSS, existing `onnxruntime-web` scanner, three locally
bundled fonts (Anton, Archivo, Space Mono).

**Source of truth:** `design/design_handoff_tallybone/` (gitignored). README maps every
screen; `Tallybone Tokens.dc.html`, `Tallybone Components.dc.html`, `Tallybone Phase 1
Scanner.dc.html`, and `Domino.dc.html` carry exact CSS. Do **not** port `support.js` /
`image-slot.js`.

## Global Constraints

- **Camera required — no upload fallback by default.** Gate the existing `upload.js`
  wiring behind `ENABLE_UPLOAD_FALLBACK` (default `false`) in a new `app/src/config.js`.
- **No real-time in-frame tile count** — drop the design's "N BONES IN FRAME" live pill
  (out of scope; not feasible per M2 perf).
- **Preserve corpus capture** — the current review flow POSTs to `/api/handscan` to grow
  the eval corpus. Keep that ability behind `ENABLE_CORPUS_CAPTURE` (default `false`) so
  the product Submit path is the default but eval capture still works when turned on.
- **Color is never the only signal** — every status ships icon + word (matches our domino
  discipline and the design's rule). Never condition anything on pip color.
- **Fonts bundled locally** (offline / GH-Pages / CSP) — no Google Fonts fetch.
- **Depth = hard ink offset shadow only** (`4px 4px 0`), never blur. Press = translate
  `4px,4px` + shadow to 0.
- Phase 2 (game layer) and §10 local history/IndexedDB are OUT OF SCOPE this plan.
- Pose/pip models are locked; do not touch `scanner/` or the models.

---

## File Structure

- Create `app/src/config.js` — feature constants (the three flags above).
- Create `app/src/tokens.css` — all design tokens as CSS custom properties + `@font-face`.
- Modify `app/src/style.css` — global shell (concrete bg texture, 390-wide column, safe
  area), consuming tokens; strip the old plain styles it replaces.
- Create `app/src/components/domino.js` — the `Domino` element (core graphic).
- Create `app/src/components/ui.js` — shared factories: `button`, `header`, `bottomBar`,
  `statusChip`, `banner`, `stepper`, `tallyMark`.
- Create `app/src/screens/{capture,scanning,review,submitted,denied,empty,unavailable}.js`
  — one render module per screen state.
- Modify `app/src/main.js` — becomes the screen state machine + derived state + wiring.
- Reuse untouched: `app/src/camera.js`, `app/src/upload.js`, `app/src/scan.js`,
  `scanner/`. Retire/replace `app/src/render.js` (its logic moves into `screens/review.js`;
  keep the `renderThumbnail` rectify approach).
- Assets: copy `design/design_handoff_tallybone/uploads/app-bg.png` →
  `app/public/textures/app-bg.png`; add the 3 font files under `app/public/fonts/`.

---

### Task 1: Foundation — tokens, fonts, texture, screen shell

**Files:** create `app/src/config.js`, `app/src/tokens.css`; modify `app/src/style.css`,
`app/index.html`; add `app/public/textures/app-bg.png`, `app/public/fonts/*`.

- `config.js` exports `ENABLE_UPLOAD_FALLBACK=false`, `ENABLE_CORPUS_CAPTURE=false`.
- `tokens.css`: transcribe the token board from `Tallybone Tokens.dc.html` / README
  "Design Tokens" into CSS custom properties — brand colors (Ink `#0D0000`, Bone
  `#F2EBD5`, Concrete `#D9D8D0`, Sky `#5BB5D9`, Flare `#F23535`), the semantic
  success/check/error triples, supporting colors, player-seat colors, type scale (Anton
  / Archivo / Space Mono via local `@font-face`), 4pt spacing, radius, the elevation
  offsets, texture vars. One variable per token; names mirror the README roles.
- `style.css`: global `#app` is a single 390-max column on the concrete texture
  (`app-bg.png` cover, never flat concrete); safe-area padding; press-feedback utility
  (`.tb-press:active { transform: translate(4px,4px); box-shadow:0 0 0; }`).
- **Verify:** `pnpm --dir app dev` (HTTPS) loads a concrete-textured empty shell, fonts
  applied, no console errors.

### Task 2: Domino element

**Files:** create `app/src/components/domino.js`.

- Port pip layouts + rendering from `Domino.dc.html`. Signature:
  `domino({ a, b, size, vertical=true, colorA, colorB, shadow=true }) -> HTMLElement`.
- Bone face, ink outline, rounded, hard divider bar; pip layouts defined for **every
  count 0–12** (double-12); left/top half pips Sky, right/bottom Flare, overridable to
  ink; vertical aspect ≈ `size` × `2.2·size`.
- **Verify:** a scratch page renders 0–12 / 0–12 faces matching the design's component
  sheet; a `9/4` reads correctly; a `12/12` uses the 4×3 dense layout.

### Task 3: Shared UI primitives

**Files:** create `app/src/components/ui.js` (may import `domino.js`).

- Factories, each returning a DOM node, matching `Tallybone Components.dc.html`:
  `button({label,variant:'sky'|'bone'|'ghost'|'blocked',onClick})` with press-translate;
  `header({variant:'light'|'dark',overline,title,onBack,trailing})` incl. `tallyMark`;
  `bottomBar({children,helper})`; `statusChip('ok'|'check'|'error')` → **Looks good /
  Please check / Twins — one's wrong** with icon badge + word; `banner({variant,text})`;
  `stepper({value,half:'a'|'b',onChange})` — ink pill, `–`/value/`+`, clamps 0–12, calls
  back on change. `tallyMark()` for headers.
- **Verify:** a scratch page shows every primitive in default + pressed states matching
  the component sheet.

### Task 4: Screen state machine + derived state

**Files:** modify `app/src/main.js`.

- Replace the imperative body with a state object `{ screen, tiles, scanStep }` (Phase-1
  table in the handoff's State Management) and a `render()` that mounts the current
  screen module into `#app`.
- **Derived (recompute, never store):** live tiles (non-dismissed), duplicate map keyed
  `min-max` (reuse the same order-invariant key as `scanner/`'s `flagDuplicates`), total
  `Σ(a+b)` over live tiles, `blocked` = any duplicate group > 1, banner variant (dup >
  check > clean), per-tile chip variant, outline count, submit label.
- Transitions per handoff: shutter → scanning (async detect) → review | empty; camera
  failure → denied | unavailable; stepper bump clamps + resets that tile's `conf` to
  `ok`; Not-a-tile toggles `dismissed`; Add-a-tile appends `{a:0,b:0,conf:'ok'}`; submit
  → done. Model init on load (existing `initScanner`).
- **Verify:** manual state transitions reach every screen; derived total/blocked update
  live when steppers/dismiss change.

### Task 5: Capture screen (01)

**Files:** create `app/src/screens/capture.js`; use `camera.js`.

- Full-bleed live video on `#151313` with the top/bottom gradient scrim; dark header
  (`STEP 1 OF 2` / `SCAN YOUR TILES` / `?`); bone tip banner (the shipped spacing copy);
  322×322 reticle with four 52px Sky corner brackets; 88px Sky shutter labeled **SCAN**.
- **No live "bones in frame" pill.** Camera mandatory; if `ENABLE_UPLOAD_FALLBACK`,
  render an upload affordance, else none. Shutter → `captureFrame` → scanning.
- **Verify:** on phone over LAN (HTTPS), live camera + reticle render; SCAN captures and
  advances.

### Task 6: Scanning screen (03)

**Files:** create `app/src/screens/scanning.js`; drive from `scan.js` progress.

- Ink screen, Sky scanline sweep, halftone marching-dominoes strip, barber-pole progress
  bar, `COUNTING PIPS…`, and a Space Mono status line stepping through the narrated
  strings as `scanWithProgress` reports found/reading counts. **Cancel** → capture.
- **Verify:** a multi-tile scan shows narrated progress, then advances to review.

### Task 7: Review & correct (04) — the heart

**Files:** create `app/src/screens/review.js` (absorbs `render.js`'s rectify thumbnail).

- Captured photo (172 tall, ink outline) with detection boxes in each tile's **status
  color** (Sky ok / `#E0A02C` check / Flare duplicate) + bottom-right `N OUTLINED` pill.
- Summary banner by priority **duplicates > low-confidence > all-clean** with the design's
  copy. One **full-width card per tile** (never 2-up): thumbnail domino, two `stepper`s
  split by an Anton `/`, status chip, `N pts`, **Not a tile** (dismiss → transparent
  dashed placeholder + Undo, stays in place, leaves the total). **+ Add a missed tile**.
- Bottom bar: `YOUR ROUND TOTAL` + Anton-38 total, **Submit N points** (Sky) — or the
  blocked variant **Fix N twins first** (Flare) when any duplicate group > 1 (hard block).
- Submit → `submitted`. If `ENABLE_CORPUS_CAPTURE`, also POST the corrected payload to
  `/api/handscan` (preserve the current eval schema from `render.js`).
- **Verify:** duplicate seed hard-blocks submit; stepper edits clear the flag and update
  total; dismiss/undo/add-tile behave; boxes drawn in correct status colors.

### Task 8: Submitted (07)

**Files:** create `app/src/screens/submitted.js`.

- Ink screen, 100px success circle with bone ✓, `COUNTED & LOCKED IN`, total in Anton 88,
  solo strip "Playing solo — no game attached", **Scan another hand** → capture (reset
  state, restart camera). (Game hand-off is Phase 2 — not here.)
- **Verify:** submit lands here with the right total; "Scan another hand" restarts cleanly.

### Task 9: Branch states (02 / 05 / 06)

**Files:** create `app/src/screens/{denied,empty,unavailable}.js`.

- **denied** (permission off): ink, red-slashed camera glyph, copy + error banner, **Open
  Settings** / **Try again**. **empty** (no tiles): light, faded double-blank, coaching
  `TRY THIS` card, **Shoot it again** / **Enter tiles by hand**. **unavailable** (stream
  busy / no device): light, `!` card, `Error CAM-02` banner, **Try the camera again** /
  **Enter tiles by hand**. Since manual hand-entry isn't designed and upload is off, the
  "Enter tiles by hand" action is a disabled/placeholder affordance for now (note it).
- **Verify:** deny camera → denied screen; a no-detection photo → empty screen.

---

## Execution & Self-Review

- **Recommended execution: inline, one task at a time**, with a phone check at the end of
  each visible slice (Tasks 5–8). Given token budget, avoid per-task subagents (each
  re-derives context); the design bundle already removes the ambiguity subagents resolve.
- UI fidelity is manually verified against the design files (not unit-testable); keep the
  existing logic tests (`camera.test.js` etc.) green where they still apply.
- **Slices:** Tasks 1–4 (foundation, invisible) → 5–8 (happy path, phone-testable) → 9
  (branches). Natural stopping points between slices to protect token budget.
- Spec coverage check: all 7 scanner states + the shared components + the three resolved
  decisions (upload off, no live count, corpus-capture preserved) are covered. Phase 2 /
  local history intentionally excluded.
