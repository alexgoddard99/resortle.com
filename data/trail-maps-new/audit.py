#!/usr/bin/env python3
"""Re-OCR every scrubbed map and report any giveaway text that survived.

Runs more scale + rotation passes than the scrub (see ocr_passes.py) and a
lower fuzzy threshold, so it is deliberately paranoid — better a false positive
to eyeball than a map with the answer printed on it.

Read that as a warning, not a guarantee: an audit is only as good as its
detector. An earlier upright-only version of this script pronounced the
Baqueira sheet clean while "Ta Beret 1", "Ta Beret 3", "Ta Beret 4" and
"Vista Beret" were still plainly readable on it — the scrub and the audit
shared the same blind spot, so the audit confirmed the bug instead of catching
it. Always eyeball the scrubbed image too.

Findings go to leaks.json in the same shape the sidecars use, so a leaked box
can be pasted straight into sidecars/<slug>.scrub.json with "removed": true:

    python3 scrub-new.py --only avoriaz --apply     # after hand-editing

Usage: python3 audit.py [--only slug,slug] [--threshold 78]
"""

import argparse
import json
import sys
from pathlib import Path

import cv2
from rapidfuzz import fuzz

from ocr_passes import AUDIT_PASSES, multipass_ocr

HERE = Path(__file__).resolve().parent
SCRUBBED_DIR = HERE / "scrubbed"
EXTRA_GIVEAWAYS_PATH = HERE / "extra-giveaways.json"

STOPLIST = {
    "mountain", "mountains", "mount", "ski", "skiing", "resort", "peak",
    "valley", "alpine", "snow", "big", "sun", "north", "south", "east",
    "west", "lake", "river", "creek", "ridge", "basin", "bowl", "park",
    "village", "lodge", "base", "summit", "express", "lift", "gondola",
    "trail", "run", "area", "upper", "lower",
}
MIN_TOKEN_LEN = 4


def load_extra_giveaways():
    if EXTRA_GIVEAWAYS_PATH.exists():
        with open(EXTRA_GIVEAWAYS_PATH) as f:
            data = json.load(f)
        return {k: v for k, v in data.items() if not k.startswith("_")}
    return {}


def giveaway_terms(resort, extras):
    terms = {resort["name"]}
    for source in [resort["name"], *(resort.get("giveaway_names") or []),
                   *extras.get(resort["slug"], [])]:
        terms.add(source)
        for token in source.replace("-", " ").split():
            cleaned = token.strip(".,'’")
            if len(cleaned) >= MIN_TOKEN_LEN and cleaned.lower() not in STOPLIST:
                terms.add(cleaned)
    return sorted(terms)


def match_score(text, terms):
    best_term, best = None, 0.0
    cleaned = text.strip()
    if len(cleaned) < 4:          # audit ignores 1-3 char noise
        return None, 0.0
    for term in terms:
        score = max(
            fuzz.partial_ratio(cleaned.lower(), term.lower()),
            fuzz.token_set_ratio(cleaned.lower(), term.lower()),
        )
        if len(cleaned) <= 4 and len(term) > 8:
            score = fuzz.ratio(cleaned.lower(), term.lower())
        if cleaned.lower() in term.lower().split():
            score = max(score, 90)
        if score > best:
            best, best_term = score, term
    return best_term, best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="comma-separated slugs")
    ap.add_argument("--threshold", type=int, default=78)
    args = ap.parse_args()
    only = {s.strip() for s in args.only.split(",")} if args.only else None

    with open(HERE / "picks.json") as f:
        resorts = {r["slug"]: r for r in json.load(f)["resorts"]}

    slugs = [s for s in resorts if (SCRUBBED_DIR / f"{s}.jpeg").exists()]
    if only:
        slugs = [s for s in slugs if s in only]
    if not slugs:
        sys.exit("No scrubbed maps found — run scrub-new.py --all --apply first.")

    extras = load_extra_giveaways()

    import easyocr
    print("Loading EasyOCR model…")
    reader = easyocr.Reader(["en"], gpu=False, verbose=False)

    leaks = {}
    for slug in slugs:
        resort = resorts[slug]
        terms = giveaway_terms(resort, extras)
        base = cv2.imread(str(SCRUBBED_DIR / f"{slug}.jpeg"))
        found = []
        for d in multipass_ocr(base, reader, AUDIT_PASSES, verbose=False):
            term, score = match_score(d["text"], terms)
            if score >= args.threshold:
                found.append({
                    "text": d["text"], "conf": d["conf"], "term": term,
                    "score": round(score, 1), "scale": d["scale"], "angle": d["angle"],
                    "box": d["box"],
                })
        # de-duplicate identical text found at multiple scales
        seen, unique = set(), []
        for f_ in found:
            key = (f_["text"].lower(), f_["box"][0][0] // 20, f_["box"][0][1] // 20)
            if key in seen:
                continue
            seen.add(key)
            unique.append(f_)

        if unique:
            leaks[slug] = unique
            print(f"[{slug}] {resort['name']}: LEAK ({len(unique)})")
            for f_ in unique:
                print(f"    '{f_['text']}' ~ {f_['term']} "
                      f"({f_['score']}, {f_['scale']}x @ {f_['angle']}deg)")
        else:
            print(f"[{slug}] {resort['name']}: clean")

    if leaks:
        out = HERE / "leaks.json"
        with open(out, "w") as f:
            json.dump(leaks, f, indent=1)
        print(f"\n{len(leaks)} maps still leak giveaway text -> {out}")
        print("Fix: copy each box into sidecars/<slug>.scrub.json with \"removed\": true,")
        print("     then rerun: python3 scrub-new.py --only <slug> --apply")
        sys.exit(1)

    print(f"\nAll {len(slugs)} scrubbed maps are clean.")


if __name__ == "__main__":
    main()
