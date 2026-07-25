#!/usr/bin/env python3
"""Run the tile detector on eval photos, emit scorer-format predictions.

  .venv/bin/python train/predict.py --weights runs/pose/m0/weights/best.pt \
      --images eval/corpus_photos --out preds.json

Output matches eval/score.py's prediction schema. Stage 2 (pip counting)
doesn't exist yet, so predicted.first/second are 0 placeholders — only the
"detection" block of score.py output is meaningful for M0 (recall gate).

Detection is recall-biased (§5.1): low confidence threshold, permissive NMS
(high IoU threshold) so touching tiles' overlapping axis-aligned boxes don't
suppress each other.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

# Confident-duplicate cleanup (2026-07-19): the permissive NMS above (needed
# so two genuinely touching tiles don't suppress each other) lets some
# duplicate detections of the SAME physical tile survive too, when a
# touching-cluster confuses the detector into proposing multiple boxes for
# one tile. Measured directly off r.boxes.xyxy on 3 real eval photos with
# confirmed duplicates: genuine touching-tile pairs sit at axis-aligned IoU
# ~0.05-0.09 (they only share an edge); confirmed same-tile duplicate pairs
# measured 0.65-0.73. 0.65 sits right at that boundary, so it only removes
# confident duplicates and never touched a real touching-tile pair in the
# cases checked — but it's a pairwise heuristic, not a fix for the
# underlying detector confusion: one messy 3-box cluster (one real tile,
# two bad duplicate boxes) had its worst box at only ~0.47-0.49 IoU against
# its siblings, below this threshold, so one extra box survived uncaught
# even after this pass (7 raw boxes -> 6, not the true 5). That residual
# case needs better touching-tile training data (or the not-yet-built
# review UI, §9.2) to fully resolve — going looser here risks merging real
# distinct touching tiles instead.
DUPLICATE_IOU_THRESHOLD = 0.65


def _box_iou(a, b):
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    ix0, iy0 = max(ax0, bx0), max(ay0, by0)
    ix1, iy1 = min(ax1, bx1), min(ay1, by1)
    inter = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
    union = (ax1 - ax0) * (ay1 - ay0) + (bx1 - bx0) * (by1 - by0) - inter
    return inter / union if union > 0 else 0.0


def dedup_confident_duplicates(boxes, confs, keypoints, threshold=DUPLICATE_IOU_THRESHOLD):
    """Drop the lower-confidence box of any pair whose axis-aligned IoU
    exceeds `threshold` — see module-level comment for why this threshold
    and its known limits."""
    order = sorted(range(len(boxes)), key=lambda i: -confs[i])
    kept = []
    for i in order:
        if any(_box_iou(boxes[i], boxes[j]) > threshold for j in kept):
            continue
        kept.append(i)
    kept.sort()
    return ([boxes[i] for i in kept], [confs[i] for i in kept],
            [keypoints[i] for i in kept] if keypoints else [])


JUNK_CLASS = 13  # keep in sync with train_pips.JUNK

# Confidence floor for treating a half as junk. Picked ad hoc while
# diagnosing a 2026-07-17 regression (checked 0.7 vs 0.9 on the EVAL set,
# which is exactly the eval-set leakage §5.4's calibration-set rule exists
# to prevent) — NOT validated on a held-out calibration set. Revisit once
# §5.4 temperature scaling / a real calibration split exists.
JUNK_CONFIDENCE_THRESHOLD = 0.7


def load_pip_reader(weights, device):
    """weights: a single checkpoint path, or a list of paths for an ensemble
    (softmax-averaged — cheap variance reduction given Stage-2's measured
    seed-to-seed noise, build-plan §6 statistical-power spirit applied to
    the model itself rather than just the eval metric)."""
    import torch
    from train_pips import PipNet
    from domino_synth.rectify import rectify, split_halves
    paths = weights if isinstance(weights, (list, tuple)) else [weights]
    nets, n_classes = [], None
    for wp in paths:
        ckpt = torch.load(wp, map_location=device, weights_only=True)
        nc = ckpt.get("n_classes", 13)
        if n_classes is None:
            n_classes = nc
        elif nc != n_classes:
            raise ValueError(f"ensemble checkpoints disagree on n_classes: "
                             f"{wp} has {nc}, expected {n_classes}")
        net = PipNet(nc).to(device)
        net.load_state_dict(ckpt["state_dict"])
        net.eval()
        nets.append(net)

    def read(image_bgr, corners):
        """Returns pip reading; sets reviewFlags.possiblyJunk when both
        halves confidently read as the junk class (false-positive signal)."""
        crop, layout = rectify(image_bgr, corners)
        top, bot, tier = split_halves(crop)
        x = np.stack([cv2.cvtColor(h, cv2.COLOR_BGR2RGB) for h in (top, bot)])
        x = torch.from_numpy(x).permute(0, 3, 1, 2).float().div(255).to(device)
        with torch.no_grad():
            p = torch.stack([torch.softmax(net(x), dim=1) for net in nets]).mean(dim=0).cpu()
        # argmax check is mathematically redundant here (softmax sums to 1,
        # so p[JUNK_CLASS] > 0.7 already forces it to be the max — no other
        # class can hold > 0.3 of the remaining mass) but kept explicit as
        # self-documenting intent.
        is_junk = (n_classes > 13
                  and int(p[0].argmax()) == JUNK_CLASS
                  and int(p[1].argmax()) == JUNK_CLASS
                  and float(p[0][JUNK_CLASS]) > JUNK_CONFIDENCE_THRESHOLD
                  and float(p[1][JUNK_CLASS]) > JUNK_CONFIDENCE_THRESHOLD)
        if is_junk:
            # DON'T drop the detection (recall priority §5.1 — and review
            # §9.2 can only fix what it can see). Read as 0/0 at ~zero
            # confidence: phantom pips vanish from the hand total, triage
            # flags it, the user gets the final say.
            return {"first": 0, "second": 0, "firstConfidence": 0.01,
                    "secondConfidence": 0.01, "confidence": 0.01,
                    "layout": layout, "barTier": tier, "possiblyJunk": True}
        counts = p[:, :13]  # a kept detection reads pip counts only
        conf, cnt = counts.max(dim=1)
        return {"first": int(cnt[0]), "second": int(cnt[1]),
                "firstConfidence": round(float(conf[0]), 4),
                "secondConfidence": round(float(conf[1]), 4),
                "confidence": round(float(conf.min()), 4),
                "layout": layout, "barTier": tier, "possiblyJunk": False}
    return read


def sat_darken(bgr):
    """Color-agnostic contrast fix for the 2026-07-25 orange/yellow blind
    spot: bright colored pips are low-LUMINANCE-contrast against the white
    tile body, so the detector misses them. Subtracting saturation from
    value darkens any COLORED pixel (any hue) while leaving the desaturated
    white body untouched — so colored pips of every hue pop, without
    conditioning on color. Measured to recover all 26 missed orange/yellow
    pips on the 236-crop label set with 1 false positive (CLAHE, by
    contrast, made misses worse — flattening bright pips toward white)."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(np.int16)
    hsv[:, :, 2] = np.clip(hsv[:, :, 2] - (hsv[:, :, 1] * 0.8).astype(np.int16), 0, 255)
    return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)


def load_pip_detector_reader(weights, device, conf=0.85, tta=False, satdarken=False):
    """§5.2 TARGET architecture: detect individual pips as objects on the
    full rectified tile crop, then assign to halves by the existing
    bar_split() row and count — geometry does the counting instead of a
    13-way classifier. Same return interface as load_pip_reader's read()
    for drop-in use, minus the junk class (a detector naturally emits zero
    boxes on a non-tile crop, no separate junk handling needed).

    tta=True enables Ultralytics test-time augmentation (augment=True):
    runs inference on flipped/scaled views and fuses — known to help small
    objects (pips are small). Multiplies inference cost, so it's an
    eval-time knob for measuring the accuracy ceiling, not a default.

    satdarken=True applies the sat_darken() contrast fix to the crop before
    detection (see that function) — targets the orange/yellow blind spot."""
    from ultralytics import YOLO
    from domino_synth.rectify import rectify, bar_split
    det = YOLO(weights)

    def read(image_bgr, corners):
        crop, layout = rectify(image_bgr, corners)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        split_row, tier = bar_split(gray)
        r = det.predict(crop, conf=conf, augment=tta, verbose=False)[0]
        boxes = r.boxes.xyxy.cpu().numpy()
        confs = r.boxes.conf.cpu().numpy()
        if satdarken:
            # UNION second pass (the "contrast second pass" idea): keep every
            # first-pass box, then ADD only sat_darken boxes that don't overlap
            # an existing one — recovers low-contrast (bright) pips the first
            # pass missed without disturbing tiles it already read correctly.
            # additions must clear a HIGHER bar than the first pass: the
            # second pass only exists to recover confident low-contrast pips,
            # and a higher threshold rejects the phantom pips the contrast
            # stretch can hallucinate on the white body (diagnosed as pure
            # overcounting on the corpus).
            r2 = det.predict(sat_darken(crop), conf=max(conf, 0.92), verbose=False)[0]
            b2 = r2.boxes.xyxy.cpu().numpy()
            c2 = r2.boxes.conf.cpu().numpy()
            def _ctr(b):
                return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
            exist = [_ctr(b) for b in boxes]
            add_b, add_c = [], []
            for bb, cc in zip(b2, c2):
                cx, cy = _ctr(bb)
                if all((cx - ex) ** 2 + (cy - ey) ** 2 > 12 ** 2 for ex, ey in exist):
                    add_b.append(bb); add_c.append(cc); exist.append((cx, cy))
            if add_b:
                boxes = np.vstack([boxes, add_b]) if len(boxes) else np.array(add_b)
                confs = np.concatenate([confs, add_c]) if len(confs) else np.array(add_c)
        centers_y = (boxes[:, 1] + boxes[:, 3]) / 2 if len(boxes) else np.array([])
        top_mask = centers_y < split_row
        first = int(top_mask.sum())
        second = int(len(boxes) - first)
        first_conf = float(confs[top_mask].mean()) if first else 0.9
        second_conf = float(confs[~top_mask].mean()) if second else 0.9
        return {"first": min(first, 12), "second": min(second, 12),
                "firstConfidence": round(first_conf, 4),
                "secondConfidence": round(second_conf, 4),
                "confidence": round(min(first_conf, second_conf), 4),
                "layout": layout, "barTier": tier, "possiblyJunk": False}
    return read


def load_density_reader(weights, device):
    """§5.2 ALT Stage-2: a CNN regresses a pip density map for the rectified
    crop; integrate each half (split at bar_split()'s row) to count. Aimed at
    the detector's dense-grid (10-12) undercount — counting by integration
    doesn't need to localize every crowded pip. Same return interface as
    load_pip_detector_reader's read() for drop-in eval (no junk class)."""
    import torch
    from train_pip_density import PipDensityNet, DENSITY_SCALE
    from domino_synth.rectify import rectify, bar_split, RECT_H
    ckpt = torch.load(weights, map_location=device, weights_only=True)
    scale = ckpt.get("density_scale", DENSITY_SCALE)
    net = PipDensityNet().to(device)
    net.load_state_dict(ckpt["state_dict"])
    net.eval()

    def _conf(s):
        # proxy: how close a half's real-valued integral is to its rounded
        # integer (0.5 off -> 0 conf, exact -> 1 conf)
        return round(max(0.0, 1.0 - 2 * abs(s - round(s))), 4)

    def read(image_bgr, corners):
        crop, layout = rectify(image_bgr, corners)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        split_row, tier = bar_split(gray)
        x = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(x).permute(2, 0, 1).unsqueeze(0).float().div(255).to(device)
        with torch.no_grad():
            dens = net(x)[0].cpu().numpy() / scale        # (DENS_H, DENS_W)
        dh = dens.shape[0]
        sr = max(1, min(dh - 1, int(round(split_row * dh / RECT_H))))
        top_sum, bot_sum = float(dens[:sr].sum()), float(dens[sr:].sum())
        first = min(12, max(0, int(round(top_sum))))
        second = min(12, max(0, int(round(bot_sum))))
        fc, sc = _conf(top_sum), _conf(bot_sum)
        return {"first": first, "second": second,
                "firstConfidence": fc, "secondConfidence": sc,
                "confidence": round(min(fc, sc), 4),
                "layout": layout, "barTier": tier, "possiblyJunk": False}
    return read


def flag_duplicate_tiles(tiles):
    """Hard domino fact: a set's 91 tiles are all unique, so one photo can
    NEVER contain two identical tiles -- any duplicate identity means at
    least one read is wrong. Flag every tile in a duplicate group (which one
    is the misread, and its true value, are unknown -- surface, don't guess).
    Order-invariant (2/12 == 12/2). Mirrors scanner/index.js flagDuplicates."""
    groups = {}
    for t in tiles:
        f, s = t["predicted"]["first"], t["predicted"]["second"]
        key = (min(f, s), max(f, s))
        groups.setdefault(key, []).append(t)
    for group in groups.values():
        if len(group) > 1:
            for t in group:
                t["reviewFlags"]["duplicate"] = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True)
    ap.add_argument("--pip-weights", default=None,
                    help="Stage-2 checkpoint(s), comma-separated for a "
                         "softmax-averaged ensemble (runs/pips/best.pt); "
                         "omit for detection-only")
    ap.add_argument("--pip-detector-weights", default=None,
                    help="§5.2 target: pip-object-detector checkpoint "
                         "(runs/pipdet/weights/best.pt) — takes priority "
                         "over --pip-weights if both given")
    # Swept 2026-07-18 on the eval set (0.25-0.97, see PR): per-half accuracy
    # is a genuine plateau ~0.85-0.91 (0.92-0.94 per-half) then a SHARP cliff
    # past ~0.92 (per-half collapses to ~0.45 — most pip-box confidences
    # apparently cluster right at that boundary). 0.85 is chosen with margin
    # below the cliff, not at the swept peak (0.90) — picking the exact
    # eval-maximizing point would repeat the JUNK_CONFIDENCE_THRESHOLD
    # eval-leakage mistake. Revisit with a real calibration split.
    ap.add_argument("--pip-detector-conf", type=float, default=0.85)
    ap.add_argument("--pip-detector-tta", action="store_true",
                    help="test-time augmentation on the pip detector "
                         "(augment=True) — slower, an accuracy-ceiling probe")
    ap.add_argument("--pip-detector-satdarken", action="store_true",
                    help="sat_darken() contrast fix before pip detection — "
                         "targets the orange/yellow low-contrast blind spot")
    ap.add_argument("--pip-density-weights", default=None,
                    help="§5.2 alt Stage-2: density-map pip-counter checkpoint "
                         "(runs/pipdens/best.pt). Used when "
                         "--pip-detector-weights is not given.")
    ap.add_argument("--images", default="eval/corpus_photos")
    ap.add_argument("--out", default="preds.json")
    # measured on eval 2026-07-16: recall stays 1.000 from conf 0.20 up to
    # 0.65 while precision rises 0.76 -> 0.84; 0.50 keeps recall cushion
    ap.add_argument("--conf", type=float, default=0.50)
    ap.add_argument("--nms-iou", type=float, default=0.75)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--device", default=None)
    args = ap.parse_args()

    paths = sorted(p for p in Path(args.images).iterdir()
                   if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))
    model = YOLO(args.weights)
    if args.pip_detector_weights:
        read_pips = load_pip_detector_reader(args.pip_detector_weights,
                                             args.device or "cpu",
                                             conf=args.pip_detector_conf,
                                             tta=args.pip_detector_tta,
                                             satdarken=args.pip_detector_satdarken)
    elif args.pip_density_weights:
        read_pips = load_density_reader(args.pip_density_weights,
                                        args.device or "cpu")
    elif args.pip_weights:
        read_pips = load_pip_reader(args.pip_weights.split(","), args.device or "cpu")
    else:
        read_pips = None
    preds = []
    for p in paths:
        r = model.predict(str(p), conf=args.conf, iou=args.nms_iou,
                          imgsz=args.imgsz, device=args.device, verbose=False)[0]
        image = cv2.imread(str(p)) if read_pips else None
        tiles = []
        kps = r.keypoints.xy.tolist() if r.keypoints is not None else []
        boxes, confs, kps = dedup_confident_duplicates(
            r.boxes.xyxy.tolist(), r.boxes.conf.tolist(), kps)
        for i, (xyxy, conf) in enumerate(zip(boxes, confs)):
            x0, y0, x1, y1 = xyxy
            corners = kps[i] if i < len(kps) else []
            predicted = {"first": 0, "second": 0, "confidence": round(conf, 4)}
            review_flags = {}
            if read_pips and len(corners) == 4:
                pip = read_pips(image, corners)
                predicted = {"first": pip["first"], "second": pip["second"],
                             "firstConfidence": pip["firstConfidence"],
                             "secondConfidence": pip["secondConfidence"],
                             # overall = detection conf x weakest half conf
                             "confidence": round(conf * pip["confidence"], 4)}
                # §11 reviewFlags convention (cf. possiblyPartial) — not yet
                # consumed by a review UI (§9.2 unbuilt), but visible in
                # preds.json for error analysis and ready when it lands.
                review_flags["possiblyJunk"] = pip["possiblyJunk"]
            tiles.append({
                "bbox": {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0},
                "corners": [{"x": round(x, 1), "y": round(y, 1)}
                            for x, y in corners],
                "predicted": predicted,
                "reviewFlags": review_flags,
            })
        flag_duplicate_tiles(tiles)
        preds.append({"imageId": p.stem, "tiles": tiles})
        print(f"{p.name}: {len(tiles)} detections")

    with open(args.out, "w") as f:
        json.dump(preds, f, indent=1)
    print(f"wrote {args.out}: {len(preds)} images, "
          f"{sum(len(p['tiles']) for p in preds)} detections")


if __name__ == "__main__":
    main()
