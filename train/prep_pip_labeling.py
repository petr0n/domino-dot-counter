#!/usr/bin/env python3
"""Prep real tile crops for model-assisted pip-box labeling (Effort 1).

Runs the production pipeline on real photos: detect tiles, rectify each to
the canonical 128x256 crop, run the pip detector to get its predicted pip
boxes, and write everything the browser labeling tool needs:

  <out>/crops/<photo>_t<NN>.png   the rectified tile crop
  <out>/manifest.json             per-crop: predicted boxes + counts

The predicted boxes are the STARTING POINT the human corrects in
app/public/pip-label.html -- the whole point (build-plan-v2 2026-07-24
notes) is that fine-tuning on the model's OWN boxes reinforces its bias, so
a human fixes them into independent ground truth before they become
training labels.

Usage:
  .venv/bin/python train/prep_pip_labeling.py \
      --images eval/handscan_captures --out app/public/pip_labeling
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

from domino_synth.rectify import rectify, bar_split

RECT_W, RECT_H = 128, 256

# Production thresholds, mirrored from predict.py (kept inline so this tool
# stays independent of predict.py, which a parallel effort is editing).
TILE_CONF, TILE_IOU, TILE_IMGSZ = 0.50, 0.75, 640
PIP_CONF = 0.85


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", default="eval/handscan_captures",
                    help="dir of real photos to prep crops from")
    ap.add_argument("--out", default="app/public/pip_labeling")
    ap.add_argument("--tile-weights", default="runs/pose/touch/weights/best.pt")
    ap.add_argument("--pip-weights", default="runs/detect/pipdet_hn/weights/best.pt")
    ap.add_argument("--device", default=None)
    args = ap.parse_args()

    out = Path(args.out)
    (out / "crops").mkdir(parents=True, exist_ok=True)

    tile_model = YOLO(args.tile_weights)
    pip_model = YOLO(args.pip_weights)

    photos = sorted(p for p in Path(args.images).iterdir()
                    if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))
    manifest = []
    for p in photos:
        image = cv2.imread(str(p))
        if image is None:
            continue
        r = tile_model.predict(str(p), conf=TILE_CONF, iou=TILE_IOU,
                               imgsz=TILE_IMGSZ, device=args.device,
                               verbose=False)[0]
        kps = r.keypoints.xy.tolist() if r.keypoints is not None else []
        for i, corners in enumerate(kps):
            if len(corners) != 4:
                continue
            crop, layout = rectify(image, [(c[0], c[1]) for c in corners])
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            split_row, _ = bar_split(gray)

            det = pip_model.predict(crop, conf=PIP_CONF, verbose=False)[0]
            xyxy = det.boxes.xyxy.cpu().numpy()
            boxes, first, second = [], 0, 0
            for x0, y0, x1, y1 in xyxy:
                cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                boxes.append({
                    "cx": round(float(cx / RECT_W), 6),
                    "cy": round(float(cy / RECT_H), 6),
                    "w": round(float((x1 - x0) / RECT_W), 6),
                    "h": round(float((y1 - y0) / RECT_H), 6),
                })
                if cy < split_row:
                    first += 1
                else:
                    second += 1

            crop_id = f"{p.stem}_t{i:02d}"
            cv2.imwrite(str(out / "crops" / f"{crop_id}.png"), crop)
            manifest.append({
                "id": crop_id,
                "cropUrl": f"/pip_labeling/crops/{crop_id}.png",
                "splitRowFrac": round(split_row / RECT_H, 6),
                "predictedFirst": first,
                "predictedSecond": second,
                "boxes": boxes,
            })

    with open(out / "manifest.json", "w") as f:
        json.dump({"rectW": RECT_W, "rectH": RECT_H, "tiles": manifest}, f, indent=1)
    print(f"wrote {out}/manifest.json: {len(manifest)} crops from {len(photos)} photos")


if __name__ == "__main__":
    main()
