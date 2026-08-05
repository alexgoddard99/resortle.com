#!/usr/bin/env python3
"""Remove residual brand logos (artwork OCR can't see) from four maps in
scrubbed/. Boxes hand-measured; LaMa inpaints each region. Originals are
preserved as <slug>.pre-logo.jpeg the first time this runs, and every run
starts from that copy, so reruns never compound.

Run with the scrub venv: ../../scripts/scrub-maps/.venv/bin/python remove-logos.py
"""

import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from simple_lama_inpainting import SimpleLama

HERE = Path(__file__).parent
SCRUBBED = HERE / "scrubbed"

# slug -> list of [x0, y0, x1, y1] in original pixel coords
BOXES = {
    # red "M" mark in white box, top-left sky (2600x2313)
    "marmot-basin": [[150, 15, 730, 415]],
    # flying-skier badge top-right sky + red heart "NEU!" mark over piste (2600x1931)
    "saalbach": [[2180, 55, 2335, 190], [1350, 1430, 1465, 1565]],
    # dome logo + red script bottom-left, Tirol box, Gütesiegel badge,
    # ISCHGL wordmark bottom-right (1598x1490)
    "ischgl": [[115, 1235, 325, 1420], [20, 1385, 130, 1440],
               [12, 1215, 110, 1330], [1350, 1245, 1545, 1310]],
    # red SOS/RECCO panel + UNESCO badge, both in sky (2600x1496)
    "laax": [[20, 5, 660, 180], [2075, 80, 2185, 205]],
}

lama = SimpleLama()

for slug, boxes in BOXES.items():
    served = SCRUBBED / f"{slug}.jpeg"
    keep = SCRUBBED / f"{slug}.pre-logo.jpeg"
    if not keep.exists():
        shutil.copy2(served, keep)

    img = cv2.imread(str(keep))
    mask = np.zeros(img.shape[:2], dtype=np.uint8)
    for x0, y0, x1, y1 in boxes:
        mask[y0:y1, x0:x1] = 255

    rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    result = lama(Image.fromarray(rgb), Image.fromarray(mask))
    out = cv2.cvtColor(np.array(result), cv2.COLOR_RGB2BGR)[: img.shape[0], : img.shape[1]]
    cv2.imwrite(str(served), out, [cv2.IMWRITE_JPEG_QUALITY, 88])
    print(f"{slug}: inpainted {len(boxes)} region(s)")
