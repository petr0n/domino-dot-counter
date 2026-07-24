import assert from 'node:assert';
import { computeCaptureButtonRect } from './camera.js';

// Button should be horizontally centered, near the bottom, with a fixed
// size regardless of viewport (matches the approved mockup: a 56px circle
// ~14px from the bottom edge).
{
  const rect = computeCaptureButtonRect(390, 844); // iPhone-ish viewport
  assert.strictEqual(rect.w, 56);
  assert.strictEqual(rect.h, 56);
  assert.strictEqual(rect.x, (390 - 56) / 2);
  assert.strictEqual(rect.y, 844 - 14 - 56);
  console.log('computeCaptureButtonRect: PASS');
}
{
  const rect = computeCaptureButtonRect(800, 400); // wider viewport
  assert.strictEqual(rect.x, (800 - 56) / 2);
  assert.strictEqual(rect.y, 400 - 14 - 56);
  console.log('computeCaptureButtonRect (wide): PASS');
}
