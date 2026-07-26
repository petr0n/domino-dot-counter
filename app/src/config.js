// app/src/config.js
// Feature flags for the Tallybone scanner UI (see the M3-2 plan's Global
// Constraints). Kept in one place so behaviour can be flipped without hunting
// through screen code.

// Camera is required to play. The file/photo-upload fallback is OFF by default.
// Flip to true to re-enable the app/src/upload.js path (kept wired, just gated).
export const ENABLE_UPLOAD_FALLBACK = false;

// The review screen's product Submit keeps the round locally and shows the
// Submitted screen. When true it ALSO POSTs the corrected payload to
// /api/handscan so eval-corpus capture still works (dev-only; the Vite plugin
// serves that endpoint). Off in the shipped product flow.
export const ENABLE_CORPUS_CAPTURE = false;
