// app/src/render.js
// Hand-scan testing review UI: the captured photo, then one editable card
// per detection (cropped thumbnail + first/second inputs + confidence
// flag), a running total, and a Submit button that exports the photo +
// corrected values as a JSON matching the eval-corpus schema (tagged
// captureCondition: "handScan") for the hand-scan-accuracy segment.

import { computeRectifyTransform, warpPerspective, RECT_W, RECT_H } from '../../scanner/geometry.js';

const CONFIDENCE_OK = 0.85;

export function formatTileLabel(predicted) {
  const pct = Math.round(predicted.confidence * 100);
  return `${predicted.first} / ${predicted.second} (${pct}% confident)`;
}

// Draws a detection's rectified tile crop (same 128x256 pixels the pip
// counter itself sees) onto a small upscaled canvas for display.
function renderThumbnail(sourceImageData, corners) {
  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = RECT_W * scale;
  canvas.height = RECT_H * scale;
  canvas.className = 'tile-thumb';
  const ctx = canvas.getContext('2d');
  if (corners.length === 4) {
    const { H } = computeRectifyTransform(corners);
    const rectified = warpPerspective(sourceImageData, H);
    const small = document.createElement('canvas');
    small.width = RECT_W;
    small.height = RECT_H;
    small.getContext('2d').putImageData(rectified, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

function buildExportPayload(sourceImageData, results, corrections, photoDataUrl) {
  return {
    captureCondition: 'handScan',
    capturedAt: new Date().toISOString(),
    imageWidth: sourceImageData.width,
    imageHeight: sourceImageData.height,
    tiles: results.map((r, i) => ({
      tileId: `t${String(i).padStart(2, '0')}`,
      bbox: r.bbox,
      corners: r.corners,
      predicted: r.predicted,
      corrected: corrections[i],
    })),
    photoDataUrl,
  };
}

// container: a DOM element to render into. sourceImageData: the raw
// ImageData scanImage() was run on (needed to rectify tile crops).
// imageBitmap: the same photo for the top-of-page preview. results:
// scanImage()'s output array.
export function renderResults(container, imageBitmap, sourceImageData, results) {
  container.innerHTML = '';

  const preview = document.createElement('canvas');
  preview.width = imageBitmap.width;
  preview.height = imageBitmap.height;
  preview.style.maxWidth = '100%';
  preview.getContext('2d').drawImage(imageBitmap, 0, 0);
  container.appendChild(preview);

  const list = document.createElement('div');
  list.className = 'review-list';
  container.appendChild(list);

  const totalEl = document.createElement('div');
  totalEl.className = 'review-total';
  container.appendChild(totalEl);

  const corrections = results.map(r => ({ first: r.predicted.first, second: r.predicted.second }));

  function updateTotal() {
    const sum = corrections.reduce((s, c) => s + Number(c.first) + Number(c.second), 0);
    totalEl.textContent = `Total: ${sum} across ${results.length} tile${results.length === 1 ? '' : 's'}`;
  }

  results.forEach((r, i) => {
    const card = document.createElement('div');
    card.className = 'review-card';

    card.appendChild(renderThumbnail(sourceImageData, r.corners));

    const inputs = document.createElement('div');
    inputs.className = 'review-inputs';

    const firstInput = document.createElement('input');
    firstInput.type = 'number';
    firstInput.min = '0';
    firstInput.max = '12';
    firstInput.value = r.predicted.first;
    firstInput.addEventListener('input', () => {
      corrections[i].first = firstInput.value;
      updateTotal();
    });

    const sep = document.createElement('span');
    sep.textContent = '/';
    sep.className = 'review-sep';

    const secondInput = document.createElement('input');
    secondInput.type = 'number';
    secondInput.min = '0';
    secondInput.max = '12';
    secondInput.value = r.predicted.second;
    secondInput.addEventListener('input', () => {
      corrections[i].second = secondInput.value;
      updateTotal();
    });

    inputs.appendChild(firstInput);
    inputs.appendChild(sep);
    inputs.appendChild(secondInput);
    card.appendChild(inputs);

    const flag = document.createElement('span');
    flag.className = r.predicted.confidence >= CONFIDENCE_OK ? 'review-flag ok' : 'review-flag check';
    flag.textContent = r.predicted.confidence >= CONFIDENCE_OK ? '✓' : '?';
    flag.title = `${Math.round(r.predicted.confidence * 100)}% confident`;
    card.appendChild(flag);

    list.appendChild(card);
  });

  updateTotal();

  const submitBtn = document.createElement('button');
  submitBtn.className = 'submit-btn';
  submitBtn.textContent = 'Submit';
  submitBtn.addEventListener('click', async () => {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';
    try {
      const photoDataUrl = preview.toDataURL('image/jpeg', 0.92);
      const payload = buildExportPayload(sourceImageData, results, corrections, photoDataUrl);
      const res = await fetch('/api/handscan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`server responded ${res.status}`);
      submitBtn.textContent = 'Saved ✓';
    } catch (err) {
      submitBtn.textContent = `Save failed: ${err.message}`;
      submitBtn.disabled = false;
    }
  });
  container.appendChild(submitBtn);
}
