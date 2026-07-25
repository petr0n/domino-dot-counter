"""Density-map Stage-2 training data (build-plan-v2 §5.2, alt to pip detector).

Each sample: a rectified 128x256 tile crop paired with a low-resolution pip
DENSITY map. A small normalized Gaussian sits at every pip centre, so the sum
over any region equals the pip count in that region -> integrate the top/bottom
halves to count. This targets the detect-then-count architecture's known
dense-grid (10-12 pip) undercount (§ 2026-07-24 build-plan note).

Pip centres come straight from the renderer's own geometry (render_tile returns
`pip_boxes`, each box centred exactly on a pip from grids.pip_positions), warped
through the same homography that builds the crop -> free, exact labels. Strictly
color-agnostic: pip colour is randomized by the renderer and never used here.
"""
import cv2
import numpy as np

from .compose import _fallback_background, _photometric
from .render import render_tile
from .rectify import RECT_W, RECT_H, PAD_FRAC

OUT_STRIDE = 4                       # density map is RECT / 4 -> 64 x 32
DENS_H, DENS_W = RECT_H // OUT_STRIDE, RECT_W // OUT_STRIDE
SIGMA_OUT = 1.2                      # Gaussian sigma in density-map pixels
CORNER_JITTER_PX = 3.0               # sigma of rectified-corner error (keypoint noise)


def _splat(density, centers, sigma):
    """Add a sum-to-1 Gaussian at each (x, y) centre (output-resolution px).

    Each pip's local patch is renormalized to sum 1, so total map sum == pip
    count even when a Gaussian is clipped at the crop edge.
    """
    h, w = density.shape
    rad = int(3 * sigma) + 1
    for cx, cy in centers:
        x0, x1 = max(0, int(cx - rad)), min(w, int(cx + rad) + 1)
        y0, y1 = max(0, int(cy - rad)), min(h, int(cy + rad) + 1)
        if x1 <= x0 or y1 <= y0:
            continue
        ys = np.arange(y0, y1)[:, None]
        xs = np.arange(x0, x1)[None, :]
        g = np.exp(-((xs - cx) ** 2 + (ys - cy) ** 2) / (2 * sigma ** 2))
        s = g.sum()
        if s > 0:
            density[y0:y1, x0:x1] += (g / s).astype(np.float32)


def make_density_pair(rng, py_rng, first, second, background=None):
    """Returns (crop_bgr 128x256 uint8, density_map float DENS_H x DENS_W).

    density_map.sum() == first + second (up to edge clipping / rounding).
    """
    tile = render_tile(py_rng, first, second, long_px=384)
    sprite = cv2.cvtColor(np.array(tile["image"]), cv2.COLOR_RGBA2BGRA)
    src = np.array(tile["corners"], np.float32)  # [(0,0),(w,0),(w,h),(0,h)]

    # Map the tile to the padded rectified rectangle, then jitter the 4 target
    # corners: exactly the geometry rectify() sees when the detector's corner
    # keypoints carry error (§5.2 crop path). Background shows around the edges.
    p = PAD_FRAC * RECT_W
    dst = np.array([[p, p], [RECT_W - p, p],
                    [RECT_W - p, RECT_H - p], [p, RECT_H - p]], np.float32)
    dst = dst + rng.normal(0, CORNER_JITTER_PX, (4, 2)).astype(np.float32)
    h_mat = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(sprite, h_mat, (RECT_W, RECT_H),
                                 flags=cv2.INTER_LINEAR,
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    if background is None:
        bg = _fallback_background(rng, RECT_W, RECT_H)
    else:
        bg = cv2.resize(background, (RECT_W, RECT_H)).copy()
    alpha = (warped[:, :, 3].astype(np.float64) / 255.0)[:, :, None]
    crop = (warped[:, :, :3] * alpha + bg * (1 - alpha)).astype(np.uint8)
    crop = _photometric(rng, crop)

    density = np.zeros((DENS_H, DENS_W), np.float32)
    boxes = tile["pip_boxes"]
    if boxes:
        centers = np.array([[(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] for b in boxes],
                           np.float32).reshape(-1, 1, 2)
        rc = cv2.perspectiveTransform(centers, h_mat).reshape(-1, 2) / OUT_STRIDE
        _splat(density, rc, SIGMA_OUT)
    return crop, density
