#!/usr/bin/env python3
"""Audit scrubbed maps: OCR the SERVED images and report any giveaway text
that survived scrubbing. Run after scrub.py --apply.

Usage: .venv/bin/python verify-scrub.py --codes 1134,1135 [--threshold 82]
       .venv/bin/python verify-scrub.py --all
Exits 1 if any map still shows a giveaway term (prints a fix-it list).
"""

import argparse
import json
import sys
from pathlib import Path

from scrub import (MAPS_DIR, giveaway_terms, load_extra_giveaways, load_resorts,
                   match_score)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--codes")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--threshold", type=int, default=82)
    args = parser.parse_args()

    resorts = load_resorts()
    extras = load_extra_giveaways()
    codes = sorted(resorts.keys()) if args.all else [c.strip() for c in args.codes.split(",")]

    import easyocr
    reader = easyocr.Reader(["en"], gpu=False, verbose=False)

    leaks = {}
    for code in codes:
        resort = resorts.get(code)
        served = MAPS_DIR / f"{code}.jpeg"
        if resort is None or not served.exists():
            print(f"[{code}] SKIP")
            continue
        terms = giveaway_terms(resort, extras)
        detections = reader.readtext(str(served))
        hits = []
        for box, text, conf in detections:
            if conf < 0.35:
                continue
            term, score = match_score(text, terms)
            if score >= args.threshold:
                hits.append({"text": text, "conf": round(float(conf), 2),
                             "term": term, "score": round(score, 1),
                             "box": [[int(x), int(y)] for x, y in box]})
        status = f"LEAK ({len(hits)})" if hits else "clean"
        print(f"[{code}] {resort['name']}: {status}")
        for h in hits:
            print(f"    '{h['text']}' ~ {h['term']} ({h['score']})")
        if hits:
            leaks[code] = hits

    if leaks:
        out = Path(__file__).parent / "scrub-leaks.json"
        out.write_text(json.dumps(leaks, indent=1))
        print(f"\n{len(leaks)} maps still leak giveaway text -> {out}")
        print("Fix: add the boxes to the sidecar (removed: true) and rerun scrub.py --apply for those codes.")
        sys.exit(1)
    print("\nAll audited maps are clean.")


if __name__ == "__main__":
    main()
