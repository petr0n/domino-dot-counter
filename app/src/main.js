// app/src/main.js — Tallybone Phase-1 scanner orchestrator.
// A small screen state machine over the existing scanner/ pipeline: boot →
// capture → scanning → review → submitted, with denied / empty / unavailable
// branches. Each screen module renders itself; this file owns the camera
// lifecycle, the real scan, and transitions between screens.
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
import { html } from './dom.js';

// Above this calibrated confidence a read shows "Looks good"; below it flips to
// the amber "Please check" band (verified 2026-07-23 against train/predict.py).
const CONFIDENCE_OK = 0.85;

const root = document.querySelector('#app');
let stream = null;
let currentVideo = null;

function canvasFactory(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

// Mount a screen; leaving any screen releases the camera (only capture holds it).
function mount(node) {
  if (stream) { stopCamera(stream); stream = null; }
  currentVideo = null;
  root.replaceChildren(node);
}

function boot() {
  root.replaceChildren(html(
    '<div class="tb-boot"><div class="tb-boot__sub">TALLYBONE</div>' +
    '<div class="tb-boot__title">WARMING UP…</div></div>'));
}

async function enterCapture() {
  const cap = renderCapture({
    onShutter: doScan,
    onUpload: ENABLE_UPLOAD_FALLBACK ? doUpload : null,
  });
  mount(cap.el);
  currentVideo = cap.video;
  const res = await requestCamera(cap.video);
  if (res.stream) stream = res.stream;
  else if (res.error === 'denied') enterDenied();
  else enterUnavailable();
}

async function doScan() {
  if (!currentVideo || !currentVideo.videoWidth) return; // camera not ready yet
  const imageData = captureFullFrame(currentVideo, canvasFactory);
  await runScan(imageData);
}

async function doUpload(file) {
  if (!file) return;
  const imageData = await fileToImageData(file, canvasFactory);
  await runScan(imageData);
}

async function runScan(imageData) {
  const scanning = renderScanning({ onCancel: enterCapture });
  mount(scanning.el); // releases the camera
  // Let the scanning screen paint before the (main-thread, multi-second) scan.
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
  mount(renderReview({
    tiles, photoBitmap, photoW, photoH,
    onSubmit: (total) => enterSubmitted(total),
    onBack: enterCapture,
  }));
}

function enterSubmitted(total) {
  // ENABLE_CORPUS_CAPTURE (dev-only) would POST the corrected reads to
  // /api/handscan here to grow the eval corpus; wiring deferred (off by default).
  if (ENABLE_CORPUS_CAPTURE) { /* TODO: post corrected payload to /api/handscan */ }
  mount(renderSubmitted({ total, onScanAnother: enterCapture }));
}

// Manual entry (from the branch screens' "Enter tiles by hand"): the review UI
// seeded with one blank tile the player fills in with the steppers + add-tile.
function enterManual() {
  enterReview([{ a: 0, b: 0, conf: 'ok' }], null, 0, 0);
}

function enterDenied() {
  mount(renderDenied({ onRetry: enterCapture, onOpenSettings: enterCapture }));
}
function enterUnavailable() {
  mount(renderUnavailable({ onRetry: enterCapture, onManual: enterManual }));
}
function enterEmpty() {
  mount(renderEmpty({ onRetry: enterCapture, onManual: enterManual }));
}

async function start() {
  boot();
  try {
    await initScanner();
  } catch (err) {
    root.replaceChildren(html(
      '<div class="tb-boot"><div class="tb-boot__title">SCANNER FAILED TO LOAD</div>' +
      `<div class="tb-boot__sub">${(err && err.message) || 'model load error'}</div></div>`));
    return;
  }
  enterCapture();
}

start();
