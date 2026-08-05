#!/usr/bin/env bash
# Fetch -> prepare -> scrub -> audit, for all 25 new resorts.
#
# Must run from your own Terminal: the Claude cloud container and the local
# Cowork VM both block outbound network (skimap.org is not on the egress
# allowlist).
#
# Usage:  ./run-all.sh            # uses the scrub-maps venv if present
#         PY=python3 ./run-all.sh # or point PY at any interpreter you like

set -euo pipefail
cd "$(dirname "$0")"

VENV_PY="../../scripts/scrub-maps/.venv/bin/python"
PY="${PY:-$( [ -x "$VENV_PY" ] && echo "$VENV_PY" || echo python3 )}"

echo "Using interpreter: $PY"
"$PY" - <<'EOF'
import importlib, sys
missing = [m for m in ("cv2", "rapidfuzz", "easyocr", "fitz") if not importlib.util.find_spec(m)]
if missing:
    hint = {"fitz": "pymupdf", "cv2": "opencv-python"}
    sys.exit("Missing: " + ", ".join(hint.get(m, m) for m in missing) +
             "\n  e.g. ../../scripts/scrub-maps/.venv/bin/pip install pymupdf")
print("dependencies ok")
EOF

echo; echo "=== 1/4 download =============================================="
node fetch-maps.mjs

echo; echo "=== 2/4 rasterise + normalise ================================="
"$PY" prepare.py

echo; echo "=== 3/4 scrub names ==========================================="
"$PY" scrub-new.py --all --apply

echo; echo "=== 4/4 audit for leaks ======================================="
if "$PY" audit.py; then
  echo
  echo "Audit clean. Scrubbed maps are in ./scrubbed/"
else
  echo
  echo "Leaks found — see leaks.json. To fold them in automatically:"
  echo "  $PY apply-leaks.py"
  echo "  $PY scrub-new.py --only <slugs> --apply     # no --reocr"
  echo "  $PY audit.py"
fi

cat <<'MSG'

Do NOT skip this: open ./scrubbed/ and look at the maps.
A clean audit means the detector found nothing, not that nothing is there —
on the Baqueira test an earlier audit passed while "Ta Beret 1/3/4" were still
legible. Names printed on the sheet that the metadata doesn't know about go in
extra-giveaways.json, then re-run that slug with --reocr.

When they look right:
  node ../../scripts/ingest/batch-ingest.js manifest.csv --dry-run
MSG
