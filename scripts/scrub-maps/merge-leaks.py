#!/usr/bin/env python3
"""Merge verify-scrub leak boxes into the sidecars as removed detections,
so `scrub.py --codes ... --apply` erases them on the next run.

Usage: .venv/bin/python merge-leaks.py [scrub-leaks.json]
Prints the codes that were amended (space-separated) on the last line.
"""

import json
import sys
from pathlib import Path

from scrub import SIDECARS_DIR

leaks_path = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "scrub-leaks.json")
leaks = json.loads(leaks_path.read_text())

amended = []
for code, hits in leaks.items():
    sidecar_path = SIDECARS_DIR / f"{code}.scrub.json"
    sidecar = json.loads(sidecar_path.read_text())
    for h in hits:
        sidecar["detections"].append({
            "text": h["text"], "conf": h["conf"], "box": h["box"],
            "matched": True, "matched_against": h["term"], "score": h["score"],
            "removed": True, "via_audit": True,
        })
    sidecar_path.write_text(json.dumps(sidecar, indent=1))
    amended.append(code)
    print(f"[{code}] +{len(hits)} audit boxes")

print(" ".join(amended))
