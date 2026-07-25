// app/src/main.js
import './style.css';
import { startCamera, stopCamera, captureFrame, GUIDE_INSET_FRAC } from './camera.js';
import { fileToImageData } from './upload.js';
import { initScanner, scanWithProgress } from './scan.js';
import { renderResults } from './render.js';

function canvasFactory(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

const app = document.querySelector('#app');
app.innerHTML = `
  <div class="session-counter" id="session-counter">Session: 0 pips across 0 photos</div>
  <div class="camera-view" id="camera-view">
    <video autoplay playsinline muted></video>
    <div class="inner-guide"></div>
    <div class="corner-bracket top-left"></div>
    <div class="corner-bracket top-right"></div>
    <div class="corner-bracket bottom-left"></div>
    <div class="corner-bracket bottom-right"></div>
  </div>
  <div class="scan-hint" id="scan-hint">Leave a small gap between tiles — don't stack or touch them. Touching tiles are the #1 cause of miscounts.</div>
  <button class="capture-button" id="capture-btn" aria-label="Capture photo"></button>
  <label class="upload-fallback" id="upload-label" style="display:none">
    Camera unavailable — <input type="file" accept="image/*" id="upload-input" style="display:none" /> tap to upload a photo
  </label>
  <div id="results" style="display:none; padding: 16px; width:100%;"></div>
  <div id="status" style="display:none; position:fixed; inset:0; align-items:center; justify-content:center; background:rgba(0,0,0,.7); color:#fff; font-family:sans-serif; font-size:18px;"></div>
`;

const video = document.querySelector('#camera-view video');
const cameraView = document.querySelector('#camera-view');
// Single source of truth (camera.js's GUIDE_INSET_FRAC) for both the
// visual guide and the actual capture crop -- setting it here rather than
// in CSS means they can never silently drift apart.
document.querySelector('.inner-guide').style.inset = `${GUIDE_INSET_FRAC * 100}%`;
const captureBtn = document.querySelector('#capture-btn');
const uploadLabel = document.querySelector('#upload-label');
const uploadInput = document.querySelector('#upload-input');
const resultsEl = document.querySelector('#results');
const statusEl = document.querySelector('#status');
const sessionCounterEl = document.querySelector('#session-counter');
const scanHint = document.querySelector('#scan-hint');

// Reassigned each time setupCamera() runs (initial load and every "New
// Scan") -- captureBtn's click listener is only attached once, so it
// needs this in outer scope to always see the current stream.
let stream = null;
let sessionPips = 0;
let sessionPhotos = 0;

function showStatus(message) {
  statusEl.textContent = message;
  statusEl.style.display = 'flex';
}
function hideStatus() {
  statusEl.style.display = 'none';
}

function updateSessionCounter(addedPips) {
  sessionPips += addedPips;
  sessionPhotos += 1;
  sessionCounterEl.textContent =
    `Session: ${sessionPips} pip${sessionPips === 1 ? '' : 's'} across ${sessionPhotos} photo${sessionPhotos === 1 ? '' : 's'}`;
}

async function setupCamera() {
  stream = await startCamera(video);
  if (!stream) {
    uploadLabel.style.display = 'block';
    captureBtn.style.display = 'none';
  } else {
    uploadLabel.style.display = 'none';
    captureBtn.style.display = 'block';
  }
}

// Back to the capture flow for another photo in the same session --
// camera-btn/upload-label are siblings of camera-view (bounded-card
// redesign), toggled together same as handleImageData does on the way in.
async function resetToCamera() {
  cameraView.style.display = 'block';
  scanHint.style.display = 'block';
  resultsEl.style.display = 'none';
  resultsEl.innerHTML = '';
  await setupCamera();
}

async function handleImageData(imageData, sourceBitmap) {
  cameraView.style.display = 'none';
  scanHint.style.display = 'none';
  captureBtn.style.display = 'none';
  uploadLabel.style.display = 'none';
  resultsEl.style.display = 'none';
  showStatus('Detecting tiles...');
  try {
    const results = await scanWithProgress(imageData, canvasFactory, showStatus);
    hideStatus();
    resultsEl.style.display = 'block';
    renderResults(resultsEl, sourceBitmap, imageData, results, {
      onSubmitted: updateSessionCounter,
      onNewScan: resetToCamera,
    });
  } catch (err) {
    hideStatus();
    resultsEl.style.display = 'block';
    resultsEl.textContent = `Scan failed: ${err.message}`;
  }
}

async function main() {
  showStatus('Loading models...');
  try {
    await initScanner();
  } catch (err) {
    showStatus(`Failed to load scanner models: ${err.message}`);
    return;
  }
  hideStatus();

  await setupCamera();

  captureBtn.addEventListener('click', async () => {
    const imageData = captureFrame(video, canvasFactory);
    stopCamera(stream);
    // renderResults() draws its source via imageBitmap.width/.height -- a
    // <video> element's .width/.height are HTML layout attributes (0 here,
    // since none are set), NOT the frame's actual resolution (that's
    // .videoWidth/.videoHeight). Build a real ImageBitmap from the already-
    // captured imageData instead, matching what the upload path already
    // does with createImageBitmap(file).
    const bitmap = await createImageBitmap(imageData);
    await handleImageData(imageData, bitmap);
  });

  uploadInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const imageData = await fileToImageData(file, canvasFactory);
    await handleImageData(imageData, bitmap);
  });
}

main();
