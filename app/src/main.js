// app/src/main.js — Tallybone app orchestrator. Home is the entry point; the
// Phase-1 scanner is a sub-flow reachable solo ("Just count my tiles") or
// in-game ("Scan my tiles"). Phase-2 game state is a local single-device
// prototype (no cross-device sync yet). Screens render themselves; this file
// owns navigation, the camera lifecycle, and the real scan.
import './style.css';
import './screens.css';
import { ENABLE_UPLOAD_FALLBACK, ENABLE_CORPUS_CAPTURE } from './config.js';
import { requestCamera, stopCamera, captureFullFrame } from './camera.js';
import { fileToImageData } from './upload.js';
import { initScanner, scanWithProgress } from './scan.js';
import { renderCapture } from './screens/capture.js';
import { renderScanning } from './screens/scanning.js';
import { renderReview } from './screens/review.js';
import { renderSubmitted } from './screens/submitted.js';
import { renderDenied, renderEmpty, renderUnavailable } from './screens/fallback.js';
import { renderHome, renderRules, renderCreate, renderJoin, renderLobby } from './screens/game-setup.js';
import { renderRound, renderSubmit, renderStandings, renderManager, renderOver, renderPickDouble } from './screens/game-play.js';
import { createGame, mintCode, suggestedNextDouble } from './game-state.js';
import { brandLockup } from './brand.js';
import { html } from './dom.js';

const CONFIDENCE_OK = 0.85;
const root = document.querySelector('#app');

let stream = null;
let currentVideo = null;
let game = createGame();
let scanContext = 'solo';   // where the scanner returns: 'solo' | 'ingame'
let lastScan = null;        // { tiles, photoBitmap, photoW, photoH } for "Change a read"

// scanner (models) load lazily/in-background; only the scan sub-flow needs it.
let scannerReady = false;
let scannerError = null;
let scannerInitPromise = null;

function canvasFactory(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}
function mount(node) {
  if (stream) { stopCamera(stream); stream = null; }
  currentVideo = null;
  root.replaceChildren(node);
}
function youName() {
  const y = game.players.find((p) => p.you);
  return y ? y.name : 'You';
}
function removePlayer(name) {
  const p = game.players.find((q) => q.name === name);
  if (p) p.removed = true;
}
function setScore(name, total) {
  game.scores[name] = { ...(game.scores[name] || {}), total, last: total, final: total };
}
function copyCode(reenter) {
  return () => {
    if (navigator.clipboard) navigator.clipboard.writeText(game.code).catch(() => {});
    game.copied = true;
    reenter();
  };
}
function bootNode(msg) {
  const node = html('<div class="tb-boot"></div>');
  node.appendChild(brandLockup({ markHeight: 120, onDark: true }));
  node.appendChild(html(`<div class="tb-boot__title" style="font-size:18px;margin-top:4px;">${msg}</div>`));
  return node;
}
function errorBoot() {
  return html('<div class="tb-boot"><div class="tb-boot__title">SCANNER FAILED TO LOAD</div>' +
    `<div class="tb-boot__sub">${(scannerError && scannerError.message) || 'model load error'}</div></div>`);
}

// ---------- Phase-2 game screens ----------
function enterHome() {
  mount(renderHome({
    onStartGame: enterCreate,
    onJoin: enterJoin,
    onSolo: () => { scanContext = 'solo'; ensureScannerThen(enterCapture); },
    onRules: enterRules,
  }));
}
function enterRules() { mount(renderRules({ onBack: enterHome })); }
function enterCreate() {
  mount(renderCreate({
    game,
    onBack: enterHome,
    onName: (v) => { game.managerName = v; },
    onNewCode: () => { game.code = mintCode(); game.copied = false; enterCreate(); },
    onCopy: copyCode(enterCreate),
    onOpen: () => {
      const y = game.players.find((p) => p.you);
      if (y && game.managerName.trim()) y.name = game.managerName.trim();
      enterLobby();
    },
  }));
}
function enterJoin() {
  mount(renderJoin({
    game,
    onBack: enterHome,
    onJoin: (name) => {
      const y = game.players.find((p) => p.you);
      if (y && name) y.name = name;
      enterLobby();
    },
  }));
}
function enterLobby() {
  mount(renderLobby({
    game,
    onBack: enterHome,
    onStartRound: enterRound,
    onCopy: copyCode(enterLobby),
    onRemove: (name) => { removePlayer(name); enterLobby(); },
  }));
}
function enterRound() {
  mount(renderRound({
    game,
    onBack: enterLobby,
    onScan: () => { scanContext = 'ingame'; ensureScannerThen(enterCapture); },
    onWin: () => { setScore(youName(), 0); enterStandings(); },
    onScores: enterStandings,
  }));
}
function enterGameSubmit(tiles) {
  mount(renderSubmit({
    game, tiles,
    onBack: enterRound,
    onChangeRead: () => {
      if (lastScan) enterReview(lastScan.tiles, lastScan.photoBitmap, lastScan.photoW, lastScan.photoH);
      else enterRound();
    },
    onTurnIn: (total) => { setScore(youName(), total); enterStandings(); },
  }));
}
function enterStandings() {
  mount(renderStandings({
    game,
    onBack: enterRound,
    onManager: enterManager,
    onStartNext: () => enterPickDouble(enterStandings),
    onDetail: () => enterGameSubmit(lastScan ? lastScan.tiles : null),
  }));
}
function enterManager() {
  mount(renderManager({
    game,
    onBack: enterStandings,
    onStartNext: () => enterPickDouble(enterManager),
    onReopen: enterRound,
    onRemove: (name) => { removePlayer(name); enterManager(); },
    onCallGame: enterOver,
  }));
}
// Manager picks the next round's starting double (defaults to the step-down).
function enterPickDouble(returnTo) {
  mount(renderPickDouble({
    game,
    suggested: suggestedNextDouble(game),
    onBack: returnTo,
    onConfirm: (d) => { game.currentDouble = d; game.roundNum += 1; enterRound(); },
  }));
}
function enterOver() {
  mount(renderOver({
    game,
    onRunItBack: () => { game.roundNum = 1; game.currentDouble = 12; enterLobby(); },
    onHome: () => { game = createGame(); enterHome(); },
  }));
}

// ---------- Phase-1 scanner sub-flow ----------
function startScannerInit() {
  if (!scannerInitPromise) {
    scannerInitPromise = initScanner()
      .then(() => { scannerReady = true; })
      .catch((e) => { scannerError = e; throw e; });
  }
  return scannerInitPromise;
}
function ensureScannerThen(cb) {
  if (scannerReady) { cb(); return; }
  if (scannerError) { mount(errorBoot()); return; }
  mount(bootNode('WARMING UP…'));
  startScannerInit().then(cb).catch(() => mount(errorBoot()));
}

async function enterCapture() {
  const cap = renderCapture({
    onShutter: doScan,
    onUpload: ENABLE_UPLOAD_FALLBACK ? doUpload : null,
    onBack: scanContext === 'ingame' ? enterRound : enterHome,
  });
  mount(cap.el);
  currentVideo = cap.video;
  const res = await requestCamera(cap.video);
  if (res.stream) stream = res.stream;
  else if (res.error === 'denied') enterDenied();
  else enterUnavailable();
}
async function doScan() {
  if (!currentVideo || !currentVideo.videoWidth) return;
  await runScan(captureFullFrame(currentVideo, canvasFactory));
}
async function doUpload(file) {
  if (!file) return;
  await runScan(await fileToImageData(file, canvasFactory));
}
async function runScan(imageData) {
  const scanning = renderScanning({ onCancel: enterCapture });
  mount(scanning.el);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let results;
  try {
    results = await scanWithProgress(imageData, canvasFactory, (m) => scanning.setStatus(m));
  } catch (err) {
    console.error('scan failed', err);
    enterEmpty();
    return;
  }
  if (!results || results.length === 0) { enterEmpty(); return; }
  const bitmap = await createImageBitmap(imageData);
  const tiles = results.map((r) => ({
    a: r.predicted.first,
    b: r.predicted.second,
    conf: (r.predicted.confidence ?? 1) >= CONFIDENCE_OK ? 'ok' : 'check',
    bbox: r.bbox,
  }));
  enterReview(tiles, bitmap, imageData.width, imageData.height);
}
function enterReview(tiles, photoBitmap, photoW, photoH) {
  lastScan = { tiles, photoBitmap, photoW, photoH };
  mount(renderReview({
    tiles, photoBitmap, photoW, photoH,
    onBack: enterCapture,
    onSubmit: (total, corrected) => {
      if (ENABLE_CORPUS_CAPTURE) { /* TODO: post corrected payload to /api/handscan */ }
      if (scanContext === 'ingame') enterGameSubmit(corrected);
      else enterSubmitted(total);
    },
  }));
}
function enterSubmitted(total) {
  mount(renderSubmitted({ total, onScanAnother: enterCapture }));
}
// Manual entry: the review UI seeded with one blank tile.
function enterManual() {
  enterReview([{ a: 0, b: 0, conf: 'ok' }], null, 0, 0);
}
function enterDenied() { mount(renderDenied({ onRetry: enterCapture, onOpenSettings: enterCapture })); }
function enterUnavailable() { mount(renderUnavailable({ onRetry: enterCapture, onManual: enterManual })); }
function enterEmpty() { mount(renderEmpty({ onRetry: enterCapture, onManual: enterManual })); }

// ---------- start ----------
startScannerInit().catch(() => {}); // warm the models in the background
enterHome();
