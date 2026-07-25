#!/usr/bin/env python3
"""Pip-detector training (build-plan-v2 §5.2 target architecture).

From scratch:
  .venv/bin/python train/train_pip_detector.py \
      --data train/data/pips_yolo/dataset.yaml --epochs 60

Fine-tuning from a converged checkpoint (build-plan-v2's 2026-07-24 note):
the first Tier-3 fine-tune regressed because it inherited the from-scratch
recipe (optimizer=auto picked AdamW lr≈0.002, warmup_epochs=3), which ramps
the LR up and shoves already-good weights off their optimum. For a short
fine-tune, pass a low fixed LR, no warmup, and an explicit optimizer:
  .venv/bin/python train/train_pip_detector.py \
      --data train/data/pips_yolo_tier3/dataset.yaml \
      --model runs/detect/pipdet_hn/weights/best.pt \
      --epochs 8 --lr0 0.001 --warmup-epochs 0 --optimizer AdamW \
      --device mps --name pipdet_tier3_v3

Single class ("pip"), plain YOLO detection (not pose — no keypoints needed).
Unlike the tile detector, flips are safe here: a pip's own identity carries
no chirality (there's no winding-order convention to preserve), so no
augmentation policy needs pinning.
"""
import argparse

from ultralytics import YOLO


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--model", default="yolo11n.pt", help="plain detection, not -pose")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--imgsz", type=int, default=384)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--device", default=None)
    ap.add_argument("--name", default="pipdet")
    # Fine-tune knobs — left unset (None) they fall through to Ultralytics'
    # from-scratch defaults, preserving the original training behavior.
    ap.add_argument("--lr0", type=float, default=None,
                    help="initial LR; for fine-tuning from converged weights "
                         "use a low value (~0.001) so features aren't disturbed")
    ap.add_argument("--warmup-epochs", type=float, default=None,
                    help="0 disables warmup — correct when resuming from an "
                         "already-good checkpoint (default ramps LR up first)")
    ap.add_argument("--optimizer", default=None,
                    help="explicit optimizer (e.g. AdamW) — avoids "
                         "optimizer=auto picking a too-high fine-tune LR")
    args = ap.parse_args()

    # Only pass the fine-tune knobs when explicitly set, so from-scratch runs
    # keep Ultralytics' defaults untouched.
    extra = {}
    if args.lr0 is not None:
        extra["lr0"] = args.lr0
    if args.warmup_epochs is not None:
        extra["warmup_epochs"] = args.warmup_epochs
    if args.optimizer is not None:
        extra["optimizer"] = args.optimizer

    model = YOLO(args.model)
    model.train(data=args.data, epochs=args.epochs, imgsz=args.imgsz,
                batch=args.batch, device=args.device, name=args.name, **extra)
    metrics = model.val(data=args.data)
    print("synthetic-val box mAP50:", round(metrics.box.map50, 4))
    print("best weights:", model.trainer.best)


if __name__ == "__main__":
    main()
