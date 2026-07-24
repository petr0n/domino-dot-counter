// app/src/render.js
// Raw-results display: the captured photo with each detection's bbox
// drawn on top, plus a plain list of first/second reads. No editing, no
// history -- that's a future sub-project (§9.2/§10).

export function formatTileLabel(predicted) {
  const pct = Math.round(predicted.confidence * 100);
  return `${predicted.first} / ${predicted.second} (${pct}% confident)`;
}

// container: a DOM element to render into. imageBitmap: the captured
// photo (an ImageBitmap or HTMLCanvasElement, anything drawImage accepts).
// results: scanImage()'s output array.
export function renderResults(container, imageBitmap, results) {
  container.innerHTML = '';

  const canvas = document.createElement('canvas');
  canvas.width = imageBitmap.width;
  canvas.height = imageBitmap.height;
  canvas.style.maxWidth = '100%';
  const ctx = canvas.getContext('2d');
  ctx.drawImage(imageBitmap, 0, 0);

  ctx.strokeStyle = '#6ea8fe';
  ctx.lineWidth = Math.max(2, imageBitmap.width / 400);
  ctx.font = `${Math.max(16, imageBitmap.width / 60)}px sans-serif`;
  ctx.fillStyle = '#6ea8fe';
  for (const r of results) {
    ctx.strokeRect(r.bbox.x, r.bbox.y, r.bbox.width, r.bbox.height);
    ctx.fillText(formatTileLabel(r.predicted), r.bbox.x, r.bbox.y - 6);
  }
  container.appendChild(canvas);

  const list = document.createElement('ul');
  list.style.fontFamily = 'sans-serif';
  for (const r of results) {
    const li = document.createElement('li');
    li.textContent = formatTileLabel(r.predicted);
    list.appendChild(li);
  }
  container.appendChild(list);
}
