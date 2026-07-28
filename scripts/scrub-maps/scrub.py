#!/usr/bin/env python3
"""Remove giveaway text (resort/town names) from trail-map images.

Pipeline per map:
  1. Preserve the pristine image in data/trail-maps/originals/ (first run only);
     OCR always runs against the original so reruns never compound inpainting.
  2. OCR all text (EasyOCR), including joins of horizontally adjacent boxes so
     multi-word names like "Park City" match.
  3. Fuzzy-match detections (rapidfuzz) against the resort's giveaway terms:
     resort name + its distinctive tokens + giveaway_names (target-resorts.json)
     + extra-giveaways.json entries.
  4. Write a hand-editable sidecar (data/trail-maps/sidecars/<code>.scrub.json)
     recording every detection. Flip "removed" on entries and rerun --apply to
     correct OCR misses/false positives without touching code.
  5. --preview (default) renders side-by-side comparisons to previews/;
     --apply inpaints the matched boxes (LaMa if installed, else OpenCV Telea)
     and overwrites the served data/trail-maps/<code>.jpeg.

Usage:
  python scrub.py --codes 1002,1003 [--preview|--apply] [--threshold 82]
  python scrub.py --all --preview
  python scrub.py --codes 1002 --apply --reocr   # force fresh OCR, ignore sidecar
"""

import argparse
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from rapidfuzz import fuzz

ROOT = Path(__file__).resolve().parent.parent.parent
MAPS_DIR = ROOT / "data" / "trail-maps"
ORIGINALS_DIR = MAPS_DIR / "originals"
SIDECARS_DIR = MAPS_DIR / "sidecars"
PREVIEWS_DIR = Path(__file__).resolve().parent / "previews"
EXTRA_GIVEAWAYS_PATH = Path(__file__).resolve().parent / "extra-giveaways.json"

# Generic ski-map words that shouldn't count as giveaways on their own
STOPLIST = {
    "mountain", "mountains", "mount", "ski", "skiing", "resort", "peak",
    "valley", "alpine", "snow", "big", "sun", "north", "south", "east",
    "west", "lake", "river", "creek", "ridge", "basin", "bowl", "park",
    "village", "lodge", "base", "summit", "express", "lift", "gondola",
    "trail", "run", "area", "upper", "lower",
}

MIN_TOKEN_LEN = 4


def load_resorts():
    with open(ROOT / "data" / "target-resorts.json") as f:
        data = json.load(f)
    return {str(r["code"]): r for r in data["resorts"]}


def load_extra_giveaways():
    if EXTRA_GIVEAWAYS_PATH.exists():
        with open(EXTRA_GIVEAWAYS_PATH) as f:
            data = json.load(f)
        return {k: v for k, v in data.items() if not k.startswith("_")}
    return {}


def giveaway_terms(resort, extras):
    terms = {resort["name"]}
    for token in resort["name"].replace("-", " ").split():
        cleaned = token.strip(".,'’")
        if len(cleaned) >= MIN_TOKEN_LEN and cleaned.lower() not in STOPLIST:
            terms.add(cleaned)
    for name in resort.get("giveaway_names", []) or []:
        terms.add(name)
    for name in extras.get(str(resort["code"]), []):
        terms.add(name)
    return sorted(terms)


def match_score(text, terms):
    """Best fuzzy score of OCR text against any giveaway term."""
    best_term, best = None, 0.0
    cleaned = text.strip()
    if len(cleaned) < 3:
        return None, 0.0
    for term in terms:
        score = max(
            fuzz.partial_ratio(cleaned.lower(), term.lower()),
            fuzz.token_set_ratio(cleaned.lower(), term.lower()),
        )
        # Very short detections against long terms produce junk partial matches…
        if len(cleaned) <= 4 and len(term) > 8:
            score = fuzz.ratio(cleaned.lower(), term.lower())
        # …but an exact word of a multi-word giveaway is a real hit
        # (OCR often reads "Park City" as just "Park")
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
    order = sorted(range(len(detections)), key=lambda i: (box_bounds(detections[i]["box"])[1], box_bounds(detections[i]["box"])[0]))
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


def run_ocr(image_path, reader):
    image = cv2.imread(str(image_path))
    if image is None:
        raise RuntimeError(f"Cannot read image: {image_path}")
    results = reader.readtext(str(image_path))
    detections = []
    for box, text, conf in results:
        detections.append({
            "text": text,
            "conf": round(float(conf), 3),
            "box": [[int(x), int(y)] for x, y in box],
        })
    return image, detections


def detect(code, resort, extras, threshold, reader):
    original = ORIGINALS_DIR / f"{code}-original.jpeg"
    served = MAPS_DIR / f"{code}.jpeg"
    if not original.exists():
        if not served.exists():
            raise RuntimeError(f"No image for code {code}")
        ORIGINALS_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(served, original)

    terms = giveaway_terms(resort, extras)
    _, detections = run_ocr(original, reader)

    for d in detections:
        term, score = match_score(d["text"], terms)
        d["matched"] = score >= threshold
        d["matched_against"] = term if d["matched"] else None
        d["score"] = round(score, 1)
        d["removed"] = d["matched"]

    # Multi-word joins: if the combined text matches, remove both parts
    for i, j, joined_text in join_adjacent(detections):
        term, score = match_score(joined_text, terms)
        if score >= threshold:
            for idx in (i, j):
                if not detections[idx]["removed"]:
                    detections[idx]["removed"] = True
                    detections[idx]["matched"] = True
                    detections[idx]["matched_against"] = term
                    detections[idx]["score"] = round(score, 1)
                    detections[idx]["via_join"] = joined_text

    return {
        "code": code,
        "resort": resort["name"],
        "engine": "easyocr",
        "threshold": threshold,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "terms": terms,
        "detections": detections,
    }


def build_mask(image_shape, detections):
    h, w = image_shape[:2]
    mask = np.zeros((h, w), dtype=np.uint8)
    for d in detections:
        if not d.get("removed"):
            continue
        pts = np.array(d["box"], dtype=np.int32)
        x0, y0, x1, y1 = box_bounds(d["box"])
        k = max(7, int(0.4 * (y1 - y0)))
        # Dilate inside a padded ROI only — full-frame dilation per box is
        # what made big maps crawl.
        rx0, ry0 = max(0, x0 - 2 * k), max(0, y0 - 2 * k)
        rx1, ry1 = min(w, x1 + 2 * k), min(h, y1 + 2 * k)
        roi = np.zeros((ry1 - ry0, rx1 - rx0), dtype=np.uint8)
        cv2.fillPoly(roi, [pts - [rx0, ry0]], 255)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        roi = cv2.dilate(roi, kernel)
        mask[ry0:ry1, rx0:rx1] = cv2.bitwise_or(mask[ry0:ry1, rx0:rx1], roi)
    return mask


_lama = None

CROP_PAD = 96


def _lama_fill(image_bgr, mask):
    """Run LaMa on padded crops around each masked region instead of the
    full frame — orders of magnitude faster on large maps, same local result."""
    global _lama
    if _lama is None:
        from simple_lama_inpainting import SimpleLama
        _lama = SimpleLama()
    from PIL import Image as PILImage

    h, w = mask.shape
    out = image_bgr.copy()
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    for i in range(1, n):
        x, y, bw, bh = stats[i][:4]
        x0, y0 = max(0, x - CROP_PAD), max(0, y - CROP_PAD)
        x1, y1 = min(w, x + bw + CROP_PAD), min(h, y + bh + CROP_PAD)
        crop = out[y0:y1, x0:x1]
        crop_mask = ((labels[y0:y1, x0:x1] == i) * 255).astype(np.uint8)
        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        result = _lama(PILImage.fromarray(rgb), PILImage.fromarray(crop_mask))
        res = cv2.cvtColor(np.array(result), cv2.COLOR_RGB2BGR)[: crop.shape[0], : crop.shape[1]]
        sel = crop_mask > 0
        crop[sel] = res[sel]
    return out


def inpaint(image, mask, method):
    if method == "lama":
        try:
            return _lama_fill(image, mask)
        except Exception as e:  # noqa: BLE001 - fall back to classical inpainting
            print(f"  LaMa unavailable ({e}); falling back to Telea")
    return cv2.inpaint(image, mask, inpaintRadius=6, flags=cv2.INPAINT_TELEA)


def render_preview(code, image, scrubbed, detections):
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
    out = PREVIEWS_DIR / f"{code}-compare.jpeg"
    cv2.imwrite(str(out), combined, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return out


def process(code, resorts, extras, args, reader):
    resort = resorts.get(code)
    if resort is None:
        print(f"[{code}] SKIP — not in target-resorts.json")
        return

    sidecar_path = SIDECARS_DIR / f"{code}.scrub.json"
    if sidecar_path.exists() and not args.reocr:
        with open(sidecar_path) as f:
            sidecar = json.load(f)
        print(f"[{code}] {resort['name']}: using existing sidecar "
              f"({sum(1 for d in sidecar['detections'] if d.get('removed'))} boxes flagged)")
    else:
        if reader is None:
            import easyocr
            reader = easyocr.Reader(["en"], gpu=False, verbose=False)
        print(f"[{code}] {resort['name']}: running OCR…")
        sidecar = detect(code, resort, extras, args.threshold, reader)
        SIDECARS_DIR.mkdir(parents=True, exist_ok=True)
        with open(sidecar_path, "w") as f:
            json.dump(sidecar, f, indent=1)
        removed = [d for d in sidecar["detections"] if d["removed"]]
        print(f"  {len(sidecar['detections'])} detections, {len(removed)} matched:")
        for d in removed:
            print(f"    '{d['text']}' -> {d['matched_against']} ({d['score']})")

    original = ORIGINALS_DIR / f"{code}-original.jpeg"
    image = cv2.imread(str(original))
    mask = build_mask(image.shape, sidecar["detections"])

    if mask.max() == 0:
        print("  nothing flagged for removal")
        scrubbed = image
    else:
        scrubbed = inpaint(image, mask, args.inpaint)

    if args.apply:
        out = MAPS_DIR / f"{code}.jpeg"
        cv2.imwrite(str(out), scrubbed, [cv2.IMWRITE_JPEG_QUALITY, 85])
        print(f"  applied -> {out}")
    else:
        preview = render_preview(code, image, scrubbed, sidecar["detections"])
        print(f"  preview -> {preview}")

    return reader


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--codes", help="comma-separated resort codes, e.g. 1002,1003")
    parser.add_argument("--all", action="store_true", help="process every target resort")
    parser.add_argument("--threshold", type=int, default=82, help="fuzzy match threshold (default 82)")
    parser.add_argument("--inpaint", choices=["lama", "telea"], default="lama")
    parser.add_argument("--preview", action="store_true", help="render previews only (the default)")
    parser.add_argument("--apply", action="store_true", help="overwrite served images (default: preview only)")
    parser.add_argument("--reocr", action="store_true", help="re-run OCR even if a sidecar exists")
    args = parser.parse_args()

    resorts = load_resorts()
    extras = load_extra_giveaways()

    if args.all:
        codes = sorted(resorts.keys())
    elif args.codes:
        codes = [c.strip() for c in args.codes.split(",") if c.strip()]
    else:
        parser.error("pass --codes or --all")

    reader = None
    needs_ocr = args.reocr or any(not (SIDECARS_DIR / f"{c}.scrub.json").exists() for c in codes)
    if needs_ocr:
        import easyocr
        print("Loading EasyOCR model…")
        reader = easyocr.Reader(["en"], gpu=False, verbose=False)

    for code in codes:
        try:
            reader = process(code, resorts, extras, args, reader) or reader
        except Exception as e:  # noqa: BLE001 - keep batch going, report at end
            print(f"[{code}] ERROR: {e}", file=sys.stderr)

    if not args.apply:
        print("\nReview previews, hand-edit sidecars if needed, then rerun with --apply.")
        print("After applying: bump MAP_VERSION in public/script.js + resort-details.js and re-upload maps.")


if __name__ == "__main__":
    main()
