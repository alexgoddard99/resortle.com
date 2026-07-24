#!/bin/bash
# Seeds wrangler's local simulated R2 bucket with the data JSONs and trail maps
# so `npx wrangler dev` (in cloudflare/) serves a working local API.
# Usage: ./scripts/seed-local-r2.sh [--maps]   (--maps also uploads all 44 images)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/cloudflare"

for f in target-resorts available-resorts resort-codes daily-schedule; do
  echo "Seeding data/$f.json"
  npx wrangler r2 object put "resortphotos/data/$f.json" --local --file "$ROOT/data/$f.json" >/dev/null
done

if [[ "${1:-}" == "--maps" ]]; then
  for img in "$ROOT"/data/trail-maps/[0-9]*.jpeg; do
    name="$(basename "$img")"
    echo "Seeding $name"
    npx wrangler r2 object put "resortphotos/$name" --local --file "$img" >/dev/null
  done
fi

echo "Done. Run: cd cloudflare && npx wrangler dev"
