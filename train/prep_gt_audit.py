#!/usr/bin/env python3
"""Generate ground-truth audit candidates: corpus tiles where the sat-darken
second pass disagrees with the recorded label (build-plan 2026-07-25 finding
that the corpus GT itself undercounts low-contrast yellow/glare pips).

For each corpus tile: first-pass pip detect + sat_darken second pass, union
the boxes, and if the union count != the GT count, render the crop (green =
first pass, red = second-pass additions) and record it for review in
app/public/pip_labeling-style manifest consumed by app/public/gt-audit.html.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

from domino_synth.rectify import rectify, bar_split
from predict import sat_darken

RECT_W, RECT_H = 128, 256
PIP_CONF = 0.85
ADD_CONF = 0.85  # permissive on the second pass -- want recall of candidate
                 # missed pips; the human is the precision filter.


def iou(a, b):
    ax1, ay1 = a["x"] + a["width"], a["y"] + a["height"]
    bx1, by1 = b["x"] + b["width"], b["y"] + b["height"]
    ix0, iy0 = max(a["x"], b["x"]), max(a["y"], b["y"])
    ix1, iy1 = min(ax1, bx1), min(ay1, by1)
    inter = max(0, ix1 - ix0) * max(0, iy1 - iy0)
    union = a["width"] * a["height"] + b["width"] * b["height"] - inter
    return inter / union if union > 0 else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", default="eval/corpus_photos")
    ap.add_argument("--truth", default="eval/corpus_merged.json")
    ap.add_argument("--out", default="app/public/gt_audit")
    ap.add_argument("--tile-weights", default="runs/pose/touch/weights/best.pt")
    ap.add_argument("--pip-weights", default="runs/detect/pipdet_hn/weights/best.pt")
    args = ap.parse_args()

    out = Path(args.out)
    (out / "crops").mkdir(parents=True, exist_ok=True)
    gt = {r["imageId"]: r for r in json.load(open(args.truth))}

    tile_model = YOLO(args.tile_weights)
    pip = YOLO(args.pip_weights)

    manifest = []
    photos = sorted(p for p in Path(args.images).iterdir()
                    if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))
    for photo in photos:
        img = cv2.imread(str(photo))
        r = tile_model.predict(str(photo), conf=0.50, iou=0.75, imgsz=640, verbose=False)[0]
        kps = r.keypoints.xy.tolist() if r.keypoints is not None else []
        xyxy = r.boxes.xyxy.tolist()
        for ti, corners in enumerate(kps):
            if len(corners) != 4:
                continue
            crop, layout = rectify(img, [(c[0], c[1]) for c in corners])
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            split_row, _ = bar_split(gray)

            d1 = pip.predict(crop, conf=PIP_CONF, verbose=False)[0].boxes.xyxy.cpu().numpy()
            d2 = pip.predict(sat_darken(crop), conf=ADD_CONF, verbose=False)[0].boxes.xyxy.cpu().numpy()

            def ctr(b):
                return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
            exist = [ctr(b) for b in d1]
            added = []
            for bb in d2:
                cx, cy = ctr(bb)
                if all((cx - ex) ** 2 + (cy - ey) ** 2 > 12 ** 2 for ex, ey in exist):
                    added.append(bb); exist.append((cx, cy))

            union_n = len(d1) + len(added)

            # match to a GT tile by bbox IoU
            x0, y0, x1, y1 = xyxy[ti]
            bbox = {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}
            rec = gt.get(photo.stem)
            gtile, best = None, 0.3
            if rec:
                for t in rec["tiles"]:
                    v = iou(bbox, t["bbox"])
                    if v > best:
                        best, gtile = v, t
            if gtile is None:
                continue
            gt_total = gtile["identity"]["first"] + gtile["identity"]["second"]

            # candidate iff union disagrees with GT (mostly union > GT undercounts)
            if union_n == gt_total:
                continue

            S = 3
            vis = cv2.resize(crop, (RECT_W * S, RECT_H * S), interpolation=cv2.INTER_NEAREST)
            cv2.line(vis, (0, int(split_row * S)), (RECT_W * S, int(split_row * S)), (255, 255, 255), 1)
            for b in d1:
                cv2.rectangle(vis, (int(b[0]*S), int(b[1]*S)), (int(b[2]*S), int(b[3]*S)), (0, 200, 0), 2)
            for b in added:
                cv2.rectangle(vis, (int(b[0]*S), int(b[1]*S)), (int(b[2]*S), int(b[3]*S)), (0, 0, 255), 3)

            cid = f"{photo.stem}_t{ti:02d}"
            cv2.imwrite(str(out / "crops" / f"{cid}.png"), vis)
            manifest.append({
                "id": cid,
                "cropUrl": f"/gt_audit/crops/{cid}.png",
                "imageId": photo.stem,
                "gtTileId": gtile["tileId"],
                "gtDisplay": gtile["identity"]["display"],
                "gtFirst": gtile["identity"]["first"],
                "gtSecond": gtile["identity"]["second"],
                "firstPassCount": len(d1),
                "unionCount": union_n,
                "addedCount": len(added),
            })

    with open(out / "manifest.json", "w") as f:
        json.dump({"tiles": manifest}, f, indent=1)
    print(f"wrote {out}/manifest.json: {len(manifest)} audit candidates "
          f"({sum(t['unionCount'] > t['gtFirst']+t['gtSecond'] for t in manifest)} where "
          f"contrast pass found MORE than GT)")


if __name__ == "__main__":
    main()
