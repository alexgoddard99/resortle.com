# Trail-map name scrubbing

Detects and removes giveaway text (resort names, town names, lodges) from the
trail-map images so players can't just read the answer. Trail/lift names are
deliberately left alone.

> ⚠️ The maps are copyrighted artwork — see `scripts/ingest/README.md`.
> Editing names out of an image does not change its copyright status.

## Setup

```bash
cd scripts/scrub-maps
python3.12 -m venv .venv   # 3.12, not 3.13 — a pinned Pillow dep fails to build on 3.13
.venv/bin/pip install -r requirements.txt
```

First run downloads the EasyOCR detection/recognition models (~100 MB) and, for
LaMa inpainting, the LaMa model (~200 MB). If LaMa can't load, the script
automatically falls back to OpenCV Telea inpainting (faster, lower quality on
large text).

## Workflow

```bash
# 1. Detect + preview (no served files touched)
.venv/bin/python scrub.py --codes 1002,1003 --threshold 82
#    or the whole library:
.venv/bin/python scrub.py --all

# 2. Review previews/  (left: original with boxes — red = will be removed; right: scrubbed)

# 3. Fix mistakes by hand-editing data/trail-maps/sidecars/<code>.scrub.json:
#    flip "removed": true/false on any detection. OCR missed a name entirely?
#    Add a detection object with a "box" of four [x,y] points and "removed": true.
#    Rerun scrub.py for the code to regenerate the preview from your edits.

# 4. Apply (overwrites data/trail-maps/<code>.jpeg; originals stay in originals/)
.venv/bin/python scrub.py --codes 1002,1003 --apply

# 5. Upload + cache-bust
cd ../ingest && node upload.js --maps-only --all-maps
# then bump MAP_VERSION in public/script.js AND public/resort-details.js
```

## How matching works

Giveaway terms per resort = resort name + its distinctive tokens (≥4 chars,
minus a generic stoplist like "mountain"/"valley") + the `giveaway_names` array
in `target-resorts.json` + this directory's `extra-giveaways.json` (keyed by
code). Detections fuzzy-match via rapidfuzz (`partial_ratio` / `token_set_ratio`,
default threshold 82). Horizontally adjacent detections are also tested joined,
so "Park" + "City" matches "Park City".

## Guarantees

- The pristine image is copied to `data/trail-maps/originals/<code>-original.jpeg`
  before anything else, and OCR/inpainting always start from it — rerunning is
  idempotent and never compounds edits.
- A sidecar (`data/trail-maps/sidecars/<code>.scrub.json`) records every
  detection with confidence, match score, and whether it was removed — a full
  audit trail, and the hand-editable control surface.

## Expectations

Niehues-style hand-painted lettering will produce OCR misses — the preview
review pass is mandatory, not optional. Expect to hand-add boxes on some maps.
