// Live camera capture: getUserMedia preview + frame-to-ImageData capture.
// startCamera never throws -- permission denial / no camera is a normal,
// expected outcome the caller handles by falling back to file upload
// (build-plan-v2.md §9.0 hard constraint), not an error state.

export async function startCamera(videoEl) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    videoEl.srcObject = stream;
    await videoEl.play();
    return stream;
  } catch {
    return null; // permission denied, no camera, etc. -- all handled the same way
  }
}

export function stopCamera(stream) {
  if (stream) stream.getTracks().forEach(track => track.stop());
}

// videoEl: a playing <video> showing the camera stream. Returns an
// ImageData-shaped object ({data, width, height}) matching what
// scanner.scanImage() expects, captured at the video's native resolution.
export function captureFrame(videoEl, canvasFactory) {
  const w = videoEl.videoWidth;
  const h = videoEl.videoHeight;
  const { ctx } = canvasFactory(w, h);
  ctx.drawImage(videoEl, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

// Pure function: capture button position (56px circle, centered
// horizontally, 14px above the bottom edge), matching the approved
// mockup. Factored out from rendering so it's unit-testable.
export function computeCaptureButtonRect(viewportW, viewportH) {
  const size = 56, marginBottom = 14;
  return {
    w: size, h: size,
    x: (viewportW - size) / 2,
    y: viewportH - marginBottom - size,
  };
}
