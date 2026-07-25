#!/usr/bin/env python3
"""Stage-2 alternative: density-map pip counter (build-plan-v2 §5.2).

A small CNN that regresses a pip DENSITY map for a rectified 128x256 crop;
integrating the top/bottom halves gives per-half counts. Motivated by the
detect-then-count detector's dense-grid (10-12) undercount (2026-07-24 note):
counting-by-integration doesn't need to localize every crowded pip as a box.

Generate + train in one go (crops are cheap, not worth persisting):
  PYTHONPATH=train .venv/bin/python train/train_pip_density.py \
      --tiles 8000 [--backgrounds DIR] [--epochs 20] [--out runs/pipdens] \
      [--device cpu]
"""
import argparse
import random
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn

from domino_synth.density import (make_density_pair, DENS_H, DENS_W, OUT_STRIDE)
from domino_synth.rectify import RECT_W, RECT_H

DENSITY_SCALE = 100.0   # target maps are scaled up so MSE gradients aren't tiny
LAMBDA_COUNT = 1.0      # weight of the total-count L1 term


class PipDensityNet(nn.Module):
    """~140k params. Input 3x256x128, output DENS_H x DENS_W density map
    (stride 4). Sum over a region = pip count in that region (x DENSITY_SCALE
    at train time; the reader divides it back out)."""

    def __init__(self):
        super().__init__()

        def block(cin, cout, pool):
            layers = [nn.Conv2d(cin, cout, 3, padding=1, bias=False),
                      nn.BatchNorm2d(cout), nn.ReLU(inplace=True)]
            if pool:
                layers.append(nn.MaxPool2d(2))
            return layers

        self.features = nn.Sequential(
            *block(3, 24, True),      # 128x64
            *block(24, 48, True),     # 64x32  (= DENS_H x DENS_W)
            *block(48, 96, False),
            *block(96, 96, False),
        )
        self.head = nn.Conv2d(96, 1, 1)

    def forward(self, x):
        f = self.features(x)
        return torch.relu(self.head(f)).squeeze(1)   # (N, DENS_H, DENS_W)


def gen_split(rng, py_rng, n_tiles, bgs, label):
    """n_tiles crops with balanced pip counts (cycles first 0..12 so dense
    grids are well represented — the exact case this model targets)."""
    xs, ds = [], []
    count_cycle = 0
    for _ in range(n_tiles):
        first = count_cycle % 13
        second = py_rng.randint(0, 12)
        count_cycle += 1
        bg = bgs[int(rng.integers(len(bgs)))] if bgs else None
        crop, density = make_density_pair(rng, py_rng, first, second, bg)
        xs.append(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
        ds.append(density)
    x = torch.from_numpy(np.stack(xs)).permute(0, 3, 1, 2).contiguous()  # uint8
    d = torch.from_numpy(np.stack(ds)) * DENSITY_SCALE                    # float32
    print(f"{label}: {n_tiles} crops, mean pips/tile "
          f"{float(d.sum(dim=(1, 2)).mean()) / DENSITY_SCALE:.2f}")
    return x, d


def half_counts(dmap):
    """(N, first, second) integer per-half counts from a batch of density maps
    (unscaled), split at the geometric midpoint row."""
    mid = dmap.shape[1] // 2
    first = dmap[:, :mid].sum(dim=(1, 2))
    second = dmap[:, mid:].sum(dim=(1, 2))
    return first, second


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tiles", type=int, default=8000)
    ap.add_argument("--val-tiles", type=int, default=800)
    ap.add_argument("--backgrounds", default=None)
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--batch", type=int, default=128)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", default="runs/pipdens")
    ap.add_argument("--device", default=None,
                    help="cpu|mps|cuda (default auto; MPS crashes on long "
                         "runs on this machine -> use cpu for stability)")
    args = ap.parse_args()

    rng = np.random.default_rng(args.seed)
    py_rng = random.Random(args.seed)
    bgs = []
    if args.backgrounds:
        bgs = [cv2.imread(str(p)) for p in sorted(Path(args.backgrounds).iterdir())
               if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")]
        print(f"{len(bgs)} real backgrounds")
    else:
        print("WARNING: procedural backgrounds (smoke-test only)")

    xtr, dtr = gen_split(rng, py_rng, args.tiles, bgs, "train")
    xva, dva = gen_split(rng, py_rng, args.val_tiles, bgs, "val")

    dev = (args.device or ("mps" if torch.backends.mps.is_available()
           else "cuda" if torch.cuda.is_available() else "cpu"))
    model = PipDensityNet().to(dev)
    opt = torch.optim.Adam(model.parameters(), lr=1e-3)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, args.epochs)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    tf, ts = half_counts(dva / DENSITY_SCALE)  # true per-half counts (val)
    best = 1e9
    for ep in range(1, args.epochs + 1):
        model.train()
        perm = torch.randperm(len(xtr))
        tot = 0.0
        for i in range(0, len(perm), args.batch):
            idx = perm[i:i + args.batch]
            x = xtr[idx].to(dev).float().div(255)
            y = dtr[idx].to(dev)
            opt.zero_grad()
            pred = model(x)
            mse = ((pred - y) ** 2).mean()
            count_l1 = (pred.sum(dim=(1, 2)) - y.sum(dim=(1, 2))).abs().mean() / DENSITY_SCALE
            loss = mse + LAMBDA_COUNT * count_l1
            loss.backward()
            opt.step()
            tot += loss.item() * len(idx)
        sched.step()

        model.eval()
        pf, ps = [], []
        with torch.no_grad():
            for i in range(0, len(xva), args.batch):
                x = xva[i:i + args.batch].to(dev).float().div(255)
                pred = model(x).cpu() / DENSITY_SCALE
                a, b = half_counts(pred)
                pf.append(a)
                ps.append(b)
        pf, ps = torch.cat(pf), torch.cat(ps)
        # per-half MAE and exact-round accuracy (midpoint split; the reader
        # uses bar_split() at inference, so this val metric is a lower bound)
        mae = (torch.cat([pf - tf, ps - ts]).abs()).mean().item()
        acc = ((pf.round() == tf).float().mean() + (ps.round() == ts).float().mean()).item() / 2
        print(f"epoch {ep}/{args.epochs} loss {tot/len(xtr):.4f} "
              f"val-per-half MAE {mae:.4f} round-acc {acc:.4f}")
        if mae <= best:
            best = mae
            torch.save({"state_dict": model.state_dict(),
                        "density_scale": DENSITY_SCALE, "out_stride": OUT_STRIDE,
                        "dens_h": DENS_H, "dens_w": DENS_W,
                        "rect_w": RECT_W, "rect_h": RECT_H},
                       out / "best.pt")
    print(f"best val per-half count MAE: {best:.4f} -> {out/'best.pt'}")


if __name__ == "__main__":
    main()
