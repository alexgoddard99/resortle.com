#!/usr/bin/env python3
"""Merge audit.py's leaks.json back into the sidecars, so the leaked boxes get
inpainted on the next pass.

The README's manual loop is "copy the box into sidecars/<slug>.scrub.json with
removed: true, then re-apply". This does that copy for you. It only ever ADDS
boxes marked for removal — it never un-flags anything you decided by hand.

  python3 audit.py            # writes leaks.json
  python3 apply-leaks.py      # folds them into sidecars/
  python3 scrub-new.py --only <slugs> --apply    # NOT --reocr: keeps the edits
  python3 audit.py            # confirm clean

Note the missing --reocr: re-running OCR would rebuild the sidecar from scratch
and throw these additions away. Inpainting always starts from originals/, so
re-applying never compounds edits.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIDECARS_DIR = HERE / "sidecars"
LEAKS_PATH = HERE / "leaks.json"


def box_key(box):
    xs = [p[0] for p in box]
    ys = [p[1] for p in box]
    return (min(xs) // 15, min(ys) // 15, max(xs) // 15, max(ys) // 15)


def main():
    if not LEAKS_PATH.exists():
        sys.exit("No leaks.json — run audit.py first (it only writes one if something leaked).")

    with open(LEAKS_PATH) as f:
        leaks = json.load(f)

    touched = []
    for slug, found in leaks.items():
        sidecar_path = SIDECARS_DIR / f"{slug}.scrub.json"
        if not sidecar_path.exists():
            print(f"[{slug}] SKIP — no sidecar")
            continue
        with open(sidecar_path) as f:
            sidecar = json.load(f)

        existing = {box_key(d["box"]) for d in sidecar["detections"] if d.get("removed")}
        added = 0
        for leak in found:
            if box_key(leak["box"]) in existing:
                continue
            sidecar["detections"].append({
                "text": leak["text"],
                "conf": leak.get("conf", 0.0),
                "box": leak["box"],
                "matched": True,
                "matched_against": leak.get("term"),
                "score": leak.get("score", 100.0),
                "removed": True,
                "source": f"audit-leak@{leak.get('scale', '?')}x",
            })
            existing.add(box_key(leak["box"]))
            added += 1

        if added:
            with open(sidecar_path, "w") as f:
                json.dump(sidecar, f, indent=1)
            print(f"[{slug}] +{added} box(es) flagged for removal")
            touched.append(slug)
        else:
            print(f"[{slug}] nothing new to add")

    if touched:
        print("\nNow re-apply those slugs (no --reocr, or your additions are lost):")
        print(f"  python3 scrub-new.py --only {','.join(touched)} --apply")
        print("  python3 audit.py")
    LEAKS_PATH.unlink()


if __name__ == "__main__":
    main()
