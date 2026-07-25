#!/usr/bin/env python3
"""Apply human-confirmed ground-truth corrections (from gt-audit.html, saved
to eval/gt_audit_corrections.json) to eval/corpus_merged.json.

For each corrected tile, update identity.first/second (+ display,
unorderedKey) to the human-confirmed values. Writes a timestamped backup of
corpus_merged.json first, and only touches tiles whose corrected values
actually differ from what's recorded. Prints a diff summary; the corrected
corpus is what the re-measured baseline / fix numbers should score against.
"""
import argparse
import json
import shutil
from datetime import datetime
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--truth", default="eval/corpus_merged.json")
    ap.add_argument("--corrections", default="eval/gt_audit_corrections.json")
    ap.add_argument("--dry-run", action="store_true",
                    help="print the changes without writing")
    args = ap.parse_args()

    truth_path = Path(args.truth)
    corr_path = Path(args.corrections)
    if not corr_path.exists():
        raise SystemExit(f"no corrections file at {corr_path} — run the audit first")

    corpus = json.load(open(truth_path))
    corr = json.load(open(corr_path))
    by_img = {r["imageId"]: r for r in corpus}

    changes = []
    for image_id, tiles in corr.items():
        rec = by_img.get(image_id)
        if not rec:
            print(f"WARN: {image_id} not in corpus, skipping")
            continue
        for tile_id, vals in tiles.items():
            if vals.get("badCrop"):
                continue  # garbage detection, never a GT edit
            first, second = int(vals["first"]), int(vals["second"])
            tile = next((t for t in rec["tiles"] if t["tileId"] == tile_id), None)
            if tile is None:
                print(f"WARN: {image_id}/{tile_id} not found, skipping")
                continue
            old = (tile["identity"]["first"], tile["identity"]["second"])
            if old == (first, second):
                continue
            changes.append((image_id, tile_id, old, (first, second)))
            lo, hi = sorted((first, second))
            tile["identity"] = {"first": first, "second": second,
                                "display": f"{first}/{second}",
                                "unorderedKey": f"{lo}-{hi}"}

    if not changes:
        print("no changes (all confirmed values already match the corpus)")
        return

    print(f"{len(changes)} tile label(s) corrected:")
    for iid, tid, old, new in changes:
        print(f"  {iid}/{tid}: {old[0]}/{old[1]} -> {new[0]}/{new[1]}")

    if args.dry_run:
        print("\n(dry run — nothing written)")
        return

    backup = truth_path.with_suffix(f".json.bak-{datetime.now():%Y%m%dT%H%M%S}")
    shutil.copy2(truth_path, backup)
    with open(truth_path, "w") as f:
        json.dump(corpus, f, indent=1)
    print(f"\nwrote {truth_path} ({len(changes)} changes); backup at {backup.name}")


if __name__ == "__main__":
    main()
