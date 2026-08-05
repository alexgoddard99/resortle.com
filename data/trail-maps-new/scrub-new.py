#!/usr/bin/env python3
"""Remove giveaway text (resort/town names) from the 25 new trail maps.

Same detection + inpainting approach as scripts/scrub-maps/scrub.py, with two
differences:

  * It is keyed by slug and reads picks.json, because these resorts are not in
    target-resorts.json yet. Nothing in data/trail-maps/ is read or written.
  * OCR runs as several scale + rotation passes (see ocr_passes.py) rather
    than one upright pass. Two failure modes drove this: tiny labels ~12 px
    tall (the earlier batch leaked "Morzine", "Châtel", a partial "aqucira"),
    and labels set along the curve of a run, which an upright detector cannot
    see at all — "Ta Beret 1/3/4" and "Vista Beret" survived three upright
    passes on the Baqueira sheet completely untouched.

  * EXTRA_GIVEAWAYS_PATH (extra-giveaways.json, keyed by slug) merges in
    per-map names the candidate metadata doesn't know about — host towns and
    sector names printed on the sheet. Same idea as
    scripts/scrub-maps/extra-giveaways.json.

Trail and lift names are deliberately left alone; only resort names, host
towns and other giveaway terms are removed.

Usage:
  python3 scrub-new.py --all                 # preview only (default)
  python3 scrub-new.py --all --apply         # write scrubbed/
  python3 scrub-new.py --only sun-peaks --apply --reocr
"""

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from rapidfuzz import fuzz

from ocr_passes import SCRUB_PASSES, boxes_overlap, multipass_ocr

HERE = Path(__file__).resolve().parent
ORIGINALS_DIR = HERE / "originals"
SCRUBBED_DIR = HERE / "scrubbed"
SIDECARS_DIR = HERE / "sidecars"
PREVIEWS_DIR = HERE / "previews"
EXTRA_GIVEAWAYS_PATH = HERE / "extra-giveaways.json"

# Generic ski-map words that shouldn't count as giveaways on their own.
# (Identical to scripts/scrub-maps/scrub.py so behaviour stays predictable.)
STOPLIST = {
    "mountain", "mountains", "mount", "ski", "skiing", "resort", "peak",
    "valley", "alpine", "snow", "big", "sun", "north", "south", "east",
    "west", "lake", "river", "creek", "ridge", "basin", "bowl", "park",
    "village", "lodge", "base", "summit", "express", "lift", "gondola",
    "trail", "run", "area", "upper", "lower",
}

MIN_TOKEN_LEN = 4


def load_resorts():
    with open(HERE / "picks.json") as f:
        return {r["slug"]: r for r in json.load(f)["resorts"]}


def load_extra_giveaways():
    if EXTRA_GIVEAWAYS_PATH.exists():
        with open(EXTRA_GIVEAWAYS_PATH) as f:
            data = json.load(f)
        return {k: v for k, v in data.items() if not k.startswith("_")}
    return {}


def giveaway_terms(resort, extras=None):
    terms = {resort["name"]}
    for name in (extras or {}).get(resort["slug"], []):
        terms.add(name)
    for token in resort["name"].replace("-", " ").split():
        cleaned = token.strip(".,'’")
        if len(cleaned) >= MIN_TOKEN_LEN and cleaned.lower() not in STOPLIST:
            terms.add(cleaned)
    for name in list(resort.get("giveaway_names", []) or []) + list((extras or {}).get(resort["slug"], [])):
        terms.add(name)
        for token in name.replace("-", " ").split():
            cleaned = token.strip(".,'’")
            if len(cleaned) >= MIN_TOKEN_LEN and cleaned.lower() not in STOPLIST:
                terms.add(cleaned)
    return sorted(terms)


def match_score(text, terms):
    best_term, best = None, 0.0
    cleaned = text.strip()
    if len(cleaned) < 3:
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


def box_bounds(box):
    xs = [p[0] for p in box]
    ys = [p[1] for p in box]
    return min(xs), min(ys), max(xs), max(ys)


def join_adjacent(detections):
    """Yield joined texts of horizontally adjacent detections (same line)."""
    joined = []
    order = sorted(range(len(detections)),
                   key=lambda i: (box_bounds(detections[i]["box"])[1], box_bounds(detections[i]["box"])[0]))
    for a_pos in range(len(order)):
        i = order[a_pos]
        x0a, y0a, x1a, y1a = box_bounds(detections[i]["box"])
        ha = y1a - y0a
        for b_pos in range(a_pos + 1, len(order)):
            j = order[b_pos]
            x0b, y0b, x1b, y1b = box_bounds(detections[j]["box"])
            v_overlap = min(y1a, y1b) - max(y0a, y0b)
            gap = x0b - x1a
            if v_overlap > 0.5 * min(ha, y1b - y0b) and -0.2 * ha < gap < 1.5 * ha:
                joined.append((i, j, f"{detections[i]['text']} {detections[j]['text']}"))
    return joined


def detect(slug, resort, threshold, reader, extras):
    original = ORIGINALS_DIR / f"{slug}.jpeg"
    if not original.exists():
        raise RuntimeError(f"No prepared image for {slug} — run prepare.py first")

    terms = giveaway_terms(resort, extras)
    base = cv2.imread(str(original))
    if base is None:
        raise RuntimeError(f"Cannot read image: {original}")
    detections = multipass_ocr(base, reader, SCRUB_PASSES)

    for d in detections:
        term, score = match_score(d["text"], terms)
        d["matched"] = score >= threshold
        d["matched_against"] = term if d["matched"] else None
        d["score"] = round(score, 1)
        d["removed"] = d["matched"]

    for i, j, joined_text in join_adjacent(detections):
        term, score = match_score(joined_text, terms)
        if score >= threshold:
            for idx in (i, j):
                if not detections[idx]["removed"]:
                    detections[idx].update(removed=True, matched=True,
                                           matched_against=term, score=round(score, 1),
                                           via_join=joined_text)

    return {
        "slug": slug,
        "resort": resort["name"],
        "engine": "easyocr",
        "passes": [list(p) for p in SCRUB_PASSES],
        "threshold": threshold,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "terms": terms,
        "detections": detections,
    }


def rescore(sidecar, terms, threshold):
    """Re-run matching over a sidecar's existing detections. No OCR.

    Hand edits survive: a box you flagged yourself (source/manual, or one the
    audit added) keeps removed=True even if the current terms don't match it.
    """
    for d in sidecar["detections"]:
        if d.get("source") or d.get("manual"):
            d["removed"] = True
            continue
        term, score = match_score(d["text"], terms)
        d["matched"] = score >= threshold
        d["matched_against"] = term if d["matched"] else None
        d["score"] = round(score, 1)
        d["removed"] = d["matched"]

    for i, j, joined_text in join_adjacent(sidecar["detections"]):
        term, score = match_score(joined_text, terms)
        if score >= threshold:
            for idx in (i, j):
                if not sidecar["detections"][idx]["removed"]:
                    sidecar["detections"][idx].update(
                        removed=True, matched=True, matched_against=term,
                        score=round(score, 1), via_join=joined_text)
    sidecar["terms"] = terms
    sidecar["threshold"] = threshold


def build_mask(image_shape, detections):
    mask = np.zeros(image_shape[:2], dtype=np.uint8)
    for d in detections:
        if not d.get("removed"):
            continue
        pts = np.array(d["box"], dtype=np.int32)
        _, y0, _, y1 = box_bounds(d["box"])
        k = max(7, int(0.4 * (y1 - y0)))
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        region = np.zeros_like(mask)
        cv2.fillPoly(region, [pts], 255)
        region = cv2.dilate(region, kernel)
        mask = cv2.bitwise_or(mask, region)
    return mask


_lama = None


def inpaint(image, mask, method):
    global _lama
    if method == "lama":
        try:
            if _lama is None:
                from simple_lama_inpainting import SimpleLama
                _lama = SimpleLama()
            from PIL import Image as PILImage
            rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
            result = _lama(PILImage.fromarray(rgb), PILImage.fromarray(mask))
            out = cv2.cvtColor(np.array(result), cv2.COLOR_RGB2BGR)
            return out[: image.shape[0], : image.shape[1]]
        except Exception as e:  # noqa: BLE001
            print(f"  LaMa unavailable ({e}); falling back to Telea")
    return cv2.inpaint(image, mask, inpaintRadius=6, flags=cv2.INPAINT_TELEA)


def render_preview(slug, image, scrubbed, detections):
    PREVIEWS_DIR.mkdir(parents=True, exist_ok=True)
    annotated = image.copy()
    for d in detections:
        pts = np.array(d["box"], dtype=np.int32)
        color = (0, 0, 255) if d.get("removed") else (0, 200, 0)
        cv2.polylines(annotated, [pts], True, color, 3)
        if d.get("removed"):
            x0, y0, _, _ = box_bounds(d["box"])
            cv2.putText(annotated, d["text"][:24], (x0, max(20, y0 - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)
    combined = np.hstack([annotated, scrubbed])
    out = PREVIEWS_DIR / f"{slug}-compare.jpeg"
    cv2.imwrite(str(out), combined, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return out


def process(slug, resorts, args, reader, extras):
    resort = resorts.get(slug)
    if resort is None:
        print(f"[{slug}] SKIP — not in picks.json")
        return reader

    sidecar_path = SIDECARS_DIR / f"{slug}.scrub.json"
    if sidecar_path.exists() and not args.reocr:
        with open(sidecar_path) as f:
            sidecar = json.load(f)
        if args.rematch:
            terms = giveaway_terms(resort, extras)
            rescore(sidecar, terms, args.threshold)
            with open(sidecar_path, "w") as f:
                json.dump(sidecar, f, indent=1)
            flagged = [d for d in sidecar["detections"] if d.get("removed")]
            print(f"[{slug}] {resort['name']}: re-matched against {len(terms)} terms "
                  f"-> {len(flagged)} boxes flagged")
            for d in flagged:
                print(f"    '{d['text']}' -> {d['matched_against']} ({d['score']})")
        else:
            flagged = sum(1 for d in sidecar["detections"] if d.get("removed"))
            print(f"[{slug}] {resort['name']}: using existing sidecar ({flagged} boxes flagged)")
    else:
        if reader is None:
            import easyocr
            reader = easyocr.Reader(["en"], gpu=False, verbose=False)
        print(f"[{slug}] {resort['name']}: running OCR, {len(SCRUB_PASSES)} passes…")
        sidecar = detect(slug, resort, args.threshold, reader, extras)
        SIDECARS_DIR.mkdir(parents=True, exist_ok=True)
        with open(sidecar_path, "w") as f:
            json.dump(sidecar, f, indent=1)
        removed = [d for d in sidecar["detections"] if d["removed"]]
        print(f"  {len(sidecar['detections'])} detections, {len(removed)} matched:")
        for d in removed:
            print(f"    '{d['text']}' -> {d['matched_against']} ({d['score']})")

    if args.detect_only:
        return reader

    image = cv2.imread(str(ORIGINALS_DIR / f"{slug}.jpeg"))
    mask = build_mask(image.shape, sidecar["detections"])

    if mask.max() == 0:
        print("  nothing flagged for removal")
        scrubbed = image
    else:
        scrubbed = inpaint(image, mask, args.inpaint)

    if args.apply:
        SCRUBBED_DIR.mkdir(parents=True, exist_ok=True)
        out = SCRUBBED_DIR / f"{slug}.jpeg"
        cv2.imwrite(str(out), scrubbed, [cv2.IMWRITE_JPEG_QUALITY, 85])
        print(f"  applied -> {out}")
    else:
        print(f"  preview -> {render_preview(slug, image, scrubbed, sidecar['detections'])}")

    return reader


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated slugs")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--threshold", type=int, default=82)
    ap.add_argument("--inpaint", choices=["lama", "telea"], default="lama")
    ap.add_argument("--preview", action="store_true", help="render previews only (the default)")
    ap.add_argument("--apply", action="store_true", help="write scrubbed/")
    ap.add_argument("--reocr", action="store_true")
    ap.add_argument("--detect-only", action="store_true",
                    help="run OCR and write the sidecar, then stop — no inpainting. "
                         "Use for a first pass over a batch, then review the "
                         "sidecars, fill in extra-giveaways.json and --rematch --apply.")
    ap.add_argument("--rematch", action="store_true",
                    help="re-score the existing sidecar against the current terms "
                         "without re-running OCR (cheap; use after editing "
                         "extra-giveaways.json)")
    args = ap.parse_args()

    resorts = load_resorts()
    extras = load_extra_giveaways()
    if args.all:
        slugs = [s for s in resorts if (ORIGINALS_DIR / f"{s}.jpeg").exists()]
    elif args.only:
        slugs = [s.strip() for s in args.only.split(",") if s.strip()]
    else:
        ap.error("pass --only or --all")

    if not slugs:
        sys.exit("Nothing to do — run fetch-maps.mjs and prepare.py first.")

    reader = None
    if args.reocr or any(not (SIDECARS_DIR / f"{s}.scrub.json").exists() for s in slugs):
        import easyocr
        print("Loading EasyOCR model…")
        reader = easyocr.Reader(["en"], gpu=False, verbose=False)

    for slug in slugs:
        try:
            reader = process(slug, resorts, args, reader, extras) or reader
        except Exception as e:  # noqa: BLE001
            print(f"[{slug}] ERROR: {e}", file=sys.stderr)

    if not args.apply:
        print("\nReview previews/, hand-edit sidecars/<slug>.scrub.json, then rerun with --apply.")
    else:
        print("\nNow run: python3 audit.py   — re-OCRs the scrubbed maps and reports leaks.")


if __name__ == "__main__":
    main()
