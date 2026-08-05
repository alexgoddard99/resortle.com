"""Multi-pass OCR: run EasyOCR over several tile + scale + rotation combinations
and map every detection back into the original image's coordinates.

Three things about painted trail maps break a naive `reader.readtext(image)`,
and all three were caught the hard way on the Baqueira Beret sheet, where
"Ta Beret 1", "Ta Beret 3", "Ta Beret 4", "Vista Beret" and "Ta Baqueira 2"
survived a scrub *and* an audit while remaining perfectly readable:

1. **canvas_size silently undoes upscaling.** EasyOCR resizes any input down to
   `canvas_size` (default 2560) before detection. Upscaling a 2600 px map to
   2.2x produces a 5720 px image that is immediately shrunk back — the pass
   costs minutes and adds nothing. The fix is to *tile*: feed overlapping crops
   that are already below the canvas limit, so the upscale survives.

2. **Default detector thresholds are tuned for documents, not maps.** Thin
   coloured labels on snow sit below `low_text=0.4` / `text_threshold=0.7`.
   At 0.25 / 0.5 the same crop goes from `['Beret']` to
   `['Ta Beret 3', 'Ta Beret 4']`.

3. **Labels are set along the curve of the run.** EasyOCR detects horizontal
   text; a label at 15 degrees is invisible to it. Rotating the canvas and
   re-running is the only reliable way to see them.

Boxes come back as rotated quadrilaterals in original coordinates, which also
makes for a tighter inpainting mask than an axis-aligned rectangle.
"""

import cv2
import numpy as np

# Detector thresholds tuned for map lettering rather than scanned documents.
DETECT_KWARGS = dict(low_text=0.25, text_threshold=0.5, link_threshold=0.3)

TILE = 1000        # px, in the *scaled* image
OVERLAP = 260      # px; must comfortably exceed the longest label

# (scale, angle, tiled). The cheap upright full-image pass runs first — it is
# the most reliable read of large headline text, and its cleaner strings win
# de-duplication. Angled passes then add the labels set along the runs.
SCRUB_PASSES = [
    (1.0, 0, False),
    (2.0, 0, True),
    (2.0, -15, True),
    (2.0, 15, True),
]

# The audit is deliberately more paranoid than the scrub — it is the last thing
# between a leak and a shipped puzzle.
AUDIT_PASSES = SCRUB_PASSES + [
    (2.0, -28, True),
    (2.0, 28, True),
]
# A 2.8x tiled pass was tried and dropped: it costs ~2x a 2.0x pass (pixels go
# as the square) and on the Baqueira sheet every one of its extra hits was a
# false positive from an over-broad term ("Manaud" ~ Tanau, "La Pala Gran" ~
# Aran, the Aranese word "deth" ~ Audeth). Precision, not recall, is the
# binding constraint at that scale.


def rotate_with_matrix(img, angle):
    """Rotate about the centre onto an expanded canvas; return (image, matrix)."""
    h, w = img.shape[:2]
    cx, cy = w / 2, h / 2
    M = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
    cos, sin = abs(M[0, 0]), abs(M[0, 1])
    nw, nh = int(h * sin + w * cos), int(h * cos + w * sin)
    M[0, 2] += nw / 2 - cx
    M[1, 2] += nh / 2 - cy
    rotated = cv2.warpAffine(img, M, (nw, nh), flags=cv2.INTER_CUBIC,
                             borderMode=cv2.BORDER_REPLICATE)
    return rotated, M


def _bounds(box):
    xs = [p[0] for p in box]
    ys = [p[1] for p in box]
    return min(xs), min(ys), max(xs), max(ys)


def boxes_overlap(a, b, frac=0.5):
    ax0, ay0, ax1, ay1 = _bounds(a)
    bx0, by0, bx1, by1 = _bounds(b)
    ix = min(ax1, bx1) - max(ax0, bx0)
    iy = min(ay1, by1) - max(ay0, by0)
    if ix <= 0 or iy <= 0:
        return False
    smaller = min((ax1 - ax0) * (ay1 - ay0), (bx1 - bx0) * (by1 - by0))
    return smaller > 0 and (ix * iy) / smaller > frac


def _tiles(w, h):
    step = TILE - OVERLAP
    ys = list(range(0, max(h - OVERLAP, 1), step)) or [0]
    xs = list(range(0, max(w - OVERLAP, 1), step)) or [0]
    for y in ys:
        for x in xs:
            yield x, y, min(x + TILE, w), min(y + TILE, h)


def _read(reader, img):
    try:
        return reader.readtext(img, **DETECT_KWARGS)
    except TypeError:                      # older easyocr without these kwargs
        return reader.readtext(img)


def _one_pass(base, reader, scale, angle, tiled):
    """Yield (box_in_original_coords, text, conf) for one pass."""
    img = base if scale == 1.0 else cv2.resize(
        base, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    if angle:
        img, M = rotate_with_matrix(img, angle)
        M_inv = cv2.invertAffineTransform(M)
    else:
        M_inv = None

    h, w = img.shape[:2]
    regions = list(_tiles(w, h)) if tiled else [(0, 0, w, h)]

    for x0, y0, x1, y1 in regions:
        sub = img[y0:y1, x0:x1]
        if sub.shape[0] < 40 or sub.shape[1] < 40:
            continue
        for box, text, conf in _read(reader, sub):
            mapped = []
            for px, py in box:
                px, py = px + x0, py + y0
                if M_inv is not None:
                    px, py = (M_inv[0, 0] * px + M_inv[0, 1] * py + M_inv[0, 2],
                              M_inv[1, 0] * px + M_inv[1, 1] * py + M_inv[1, 2])
                mapped.append([int(round(px / scale)), int(round(py / scale))])
            yield mapped, text, conf


def multipass_ocr(base, reader, passes, verbose=True):
    """OCR `base` over every pass, de-duplicated on (same text, overlapping box).

    Detections are returned in ORIGINAL image coordinates, each tagged with the
    scale/angle that found it — which makes the sidecar a record of *why*
    something was caught, not just that it was.
    """
    detections = []
    for scale, angle, tiled in passes:
        added = total = 0
        for mapped, text, conf in _one_pass(base, reader, scale, angle, tiled):
            total += 1
            dup = False
            for existing in detections:
                if existing["text"].lower() == text.lower() and boxes_overlap(existing["box"], mapped):
                    dup = True
                    if conf > existing["conf"]:
                        existing["conf"] = round(float(conf), 3)
                    break
            if not dup:
                detections.append({"text": text, "conf": round(float(conf), 3),
                                   "box": mapped, "scale": scale, "angle": angle})
                added += 1
        if verbose:
            print(f"    pass scale={scale} angle={angle:>4} tiled={int(tiled)}: "
                  f"{total} read, {added} new")
    return detections
