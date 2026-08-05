#!/usr/bin/env python3
"""Normalise every raw download into a clean JPEG in originals/.

- PDFs are rasterised (page 1) at high DPI via PyMuPDF. Most current
  skimap.org uploads are PDFs; the old harvest.mjs skipped them entirely.
- Everything else is decoded and re-encoded.
- Output is capped at MAX_WIDTH px on the long edge and written as quality-92
  JPEG. This is the *pristine* copy the scrubber reads from and never edits.

Usage: python3 prepare.py [--only slug,slug] [--force]
"""

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RAW_DIR = HERE / "raw"
ORIGINALS_DIR = HERE / "originals"
MAX_WIDTH = 2600
PDF_DPI = 220
JPEG_QUALITY = 92


def load_picks():
    with open(HERE / "picks.json") as f:
        return json.load(f)["resorts"]


def rasterise_pdf(src, dpi):
    try:
        import fitz  # PyMuPDF
    except ImportError:
        sys.exit(
            "PyMuPDF is required to rasterise PDF maps.\n"
            "  pip install pymupdf        (inside the venv you use for scrubbing)\n"
        )
    import numpy as np
    import cv2

    doc = fitz.open(src)
    if doc.page_count == 0:
        raise RuntimeError("empty PDF")
    page = doc.load_page(0)
    zoom = dpi / 72.0
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    if pix.n == 4:
        arr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
    elif pix.n == 3:
        arr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
    else:
        arr = cv2.cvtColor(arr, cv2.COLOR_GRAY2BGR)
    doc.close()
    return arr


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="comma-separated slugs")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    only = {s.strip() for s in args.only.split(",")} if args.only else None

    import cv2

    ORIGINALS_DIR.mkdir(parents=True, exist_ok=True)
    results = []

    for r in load_picks():
        slug = r["slug"]
        if only and slug not in only:
            continue
        out = ORIGINALS_DIR / f"{slug}.jpeg"
        if out.exists() and not args.force:
            print(f"SKIP  {slug} — {out.name} exists")
            continue

        matches = sorted(RAW_DIR.glob(f"{slug}.*"))
        if not matches:
            print(f"MISS  {slug} — no raw download")
            results.append({"slug": slug, "status": "no-raw"})
            continue
        src = matches[0]

        try:
            if src.suffix.lower() == ".pdf":
                img = rasterise_pdf(src, PDF_DPI)
                origin = f"pdf@{PDF_DPI}dpi"
            else:
                img = cv2.imread(str(src), cv2.IMREAD_COLOR)
                if img is None:
                    raise RuntimeError("cv2 could not decode")
                origin = src.suffix.lstrip(".")

            h, w = img.shape[:2]
            if max(h, w) > MAX_WIDTH:
                scale = MAX_WIDTH / max(h, w)
                img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

            cv2.imwrite(str(out), img, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
            fh, fw = img.shape[:2]
            print(f"OK    {slug} <- {src.name} ({origin}) {w}x{h} -> {fw}x{fh}")
            results.append({"slug": slug, "status": "ok", "source": src.name,
                            "origin": origin, "width": fw, "height": fh})
        except Exception as e:  # noqa: BLE001
            print(f"FAIL  {slug} — {e}")
            results.append({"slug": slug, "status": "failed", "error": str(e)})

    with open(HERE / "prepare-report.json", "w") as f:
        json.dump(results, f, indent=1)

    ok = sum(1 for x in results if x["status"] == "ok")
    print(f"\n{ok} prepared -> {ORIGINALS_DIR}")
    print("Next: python3 scrub-new.py --all           (preview)")
    print("      python3 scrub-new.py --all --apply   (write scrubbed/)")


if __name__ == "__main__":
    main()
