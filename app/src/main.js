// app/src/main.js — Tallybone app orchestrator. Home is the entry; the Phase-1
// scanner is a sub-flow reachable solo or in-game. Navigation is a history-aware
// stack: every forward move pushes a browser history entry, so the OS back-swipe
// and the browser Back button pop screens (back-in-a-browser behavior). Phase-2
// game state is a local single-device prototype (no cross-device sync yet).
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
let scanContext = 'solo';   // 'solo' | 'ingame'
let lastScan = null;        // { tiles, sourceImageData, photoBitmap, photoW, photoH }
let scanRunId = 0;          // bumped on nav/back to invalidate an in-flight scan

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
function youName() { const y = game.players.find((p) => p.you); return y ? y.name : 'You'; }
function removePlayer(name) { const p = game.players.find((q) => q.name === name); if (p) p.removed = true; }
function setScore(name, total) { game.scores[name] = { ...(game.scores[name] || {}), total, last: total, final: total }; }

// ---------- history-aware navigation ----------
// navStack holds "shower" functions; each mounts a screen and runs its side
// effects. Forward = navGo (pushState), replace-in-place = navSwap (no entry),
// back = navBack -> popstate pops the stack.
const navStack = [];
function paintTop() { const s = navStack[navStack.length - 1]; if (s) s(); }
function navReset(show) { navStack.length = 0; navStack.push(show); history.replaceState({ n: 1 }, ''); show(); }
function navGo(show) { navStack.push(show); history.pushState({ n: navStack.length }, ''); show(); }
function navSwap(show) { navStack[navStack.length - 1] = show; show(); }
function navBack() { history.back(); }
window.addEventListener('popstate', () => {
  scanRunId += 1;
  if (navStack.length > 1) { navStack.pop(); paintTop(); } else { paintTop(); }
});

function copyCode(shower) {
  return () => {
    if (navigator.clipboard) navigator.clipboard.writeText(game.code).catch(() => {});
    game.copied = true;
    navSwap(shower);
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
function showHome() {
  mount(renderHome({
    onStartGame: () => navGo(showCreate),
    onJoin: () => navGo(showJoin),
    onSolo: () => { scanContext = 'solo'; ensureScannerThen(() => navGo(showCapture)); },
    onRules: () => navGo(showRules),
  }));
}
function showRules() { mount(renderRules({ onBack: navBack })); }
function showCreate() {
  mount(renderCreate({
    game,
    onBack: navBack,
    onName: (v) => { game.managerName = v; },
    onNewCode: () => { game.code = mintCode(); game.copied = false; navSwap(showCreate); },
    onCopy: copyCode(showCreate),
    onOpen: () => {
      const y = game.players.find((p) => p.you);
      if (y && game.managerName.trim()) y.name = game.managerName.trim();
      navSwap(showLobby);
    },
  }));
}
function showJoin() {
  mount(renderJoin({
    game,
    onBack: navBack,
    onJoin: (name) => {
      const y = game.players.find((p) => p.you);
      if (y && name) y.name = name;
      navSwap(showLobby);
    },
  }));
}
function showLobby() {
  mount(renderLobby({
    game,
    onBack: navBack,
    onStartRound: () => navGo(showRound),
    onCopy: copyCode(showLobby),
    onRemove: (name) => { removePlayer(name); navSwap(showLobby); },
  }));
}
function showRound() {
  mount(renderRound({
    game,
    onBack: navBack,
    onScan: () => { scanContext = 'ingame'; ensureScannerThen(() => navGo(showCapture)); },
    onWin: () => { setScore(youName(), 0); navGo(showStandings); },
    onScores: () => navGo(showStandings),
  }));
}
function showPickDouble() {
  mount(renderPickDouble({
    game,
    suggested: suggestedNextDouble(game),
    onBack: navBack,
    onConfirm: (d) => { game.currentDouble = d; game.roundNum += 1; navSwap(showRound); },
  }));
}
function showStandings() {
  mount(renderStandings({
    game,
    onBack: navBack,
    onManager: () => navGo(showManager),
    onStartNext: () => navGo(showPickDouble),
    onDetail: () => navGo(makeShowGameSubmit(lastScan ? lastScan.tiles : null)),
  }));
}
function showManager() {
  mount(renderManager({
    game,
    onBack: navBack,
    onStartNext: () => navGo(showPickDouble),
    onReopen: () => navGo(showRound),
    onRemove: (name) => { removePlayer(name); navSwap(showManager); },
    onCallGame: () => navGo(showOver),
  }));
}
function showOver() {
  mount(renderOver({
    game,
    onRunItBack: () => { game.roundNum = 1; game.currentDouble = 12; navReset(showLobby); },
    onHome: () => { game = createGame(); navReset(showHome); },
  }));
}
function makeShowGameSubmit(tiles) {
  return function showGameSubmit() {
    mount(renderSubmit({
      game, tiles,
      onBack: navBack,
      onChangeRead: () => { if (lastScan) navGo(makeShowReview(lastScan)); else navBack(); },
      onTurnIn: (total) => { setScore(youName(), total); navGo(showStandings); },
    }));
  };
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
function showCapture() {
  const cap = renderCapture({
    onShutter: doScan,
    onUpload: ENABLE_UPLOAD_FALLBACK ? doUpload : null,
    onBack: navBack,
  });
  mount(cap.el);
  currentVideo = cap.video;
  requestCamera(cap.video).then((res) => {
    if (res.stream) stream = res.stream;
    else if (res.error === 'denied') navSwap(showDenied);
    else navSwap(showUnavailable);
  });
}
function doScan() {
  if (!currentVideo || !currentVideo.videoWidth) return;
  navGo(makeShowScanning(captureFullFrame(currentVideo, canvasFactory)));
}
function doUpload(file) {
  if (!file) return;
  fileToImageData(file, canvasFactory).then((imageData) => navGo(makeShowScanning(imageData)));
}
function makeShowScanning(imageData) {
  return function showScanning() {
    const myRun = ++scanRunId;
    const scanning = renderScanning({ onCancel: navBack });
    mount(scanning.el);
    (async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      let results;
      try {
        results = await scanWithProgress(imageData, canvasFactory, (m) => scanning.setStatus(m));
      } catch (err) {
        console.error('scan failed', err);
        if (myRun === scanRunId) navSwap(showEmpty);
        return;
      }
      if (myRun !== scanRunId) return; // navigated away mid-scan
      if (!results || results.length === 0) { navSwap(showEmpty); return; }
      const bitmap = await createImageBitmap(imageData);
      if (myRun !== scanRunId) return;
      const tiles = results.map((r) => ({
        a: r.predicted.first, b: r.predicted.second,
        conf: (r.predicted.confidence ?? 1) >= CONFIDENCE_OK ? 'ok' : 'check',
        bbox: r.bbox, corners: r.corners,
      }));
      lastScan = { tiles, sourceImageData: imageData, photoBitmap: bitmap, photoW: imageData.width, photoH: imageData.height };
      navSwap(makeShowReview(lastScan));
    })();
  };
}
function makeShowReview(scan) {
  return function showReview() {
    mount(renderReview({
      tiles: scan.tiles,
      photoBitmap: scan.photoBitmap,
      sourceImageData: scan.sourceImageData,
      photoW: scan.photoW, photoH: scan.photoH,
      onBack: navBack,
      onSubmit: (total, corrected) => {
        if (ENABLE_CORPUS_CAPTURE) { /* TODO: post corrected payload to /api/handscan */ }
        if (scanContext === 'ingame') navGo(makeShowGameSubmit(corrected));
        else navGo(makeShowSubmitted(total));
      },
    }));
  };
}
function makeShowSubmitted(total) {
  return function showSubmitted() {
    mount(renderSubmitted({ total, onScanAnother: () => navGo(showCapture) }));
  };
}
// Manual entry: review seeded with one blank tile (domino fallback, no crop).
function showManual() {
  navGo(makeShowReview({ tiles: [{ a: 0, b: 0, conf: 'ok' }], sourceImageData: null, photoBitmap: null, photoW: 0, photoH: 0 }));
}
function showDenied() { mount(renderDenied({ onRetry: () => navSwap(showCapture), onOpenSettings: () => navSwap(showCapture) })); }
function showUnavailable() { mount(renderUnavailable({ onRetry: () => navSwap(showCapture), onManual: showManual })); }
function showEmpty() { mount(renderEmpty({ onRetry: () => navSwap(showCapture), onManual: showManual })); }

// ---------- start ----------
startScannerInit().catch(() => {}); // warm the models in the background
navReset(showHome);
