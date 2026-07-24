# Resortle map ingestion pipeline

Tools for adding new resorts + trail maps to the game.

> ## ⚠️ Copyright — read before adding maps
>
> Painted trail maps (including all James Niehues works) are **copyrighted
> artwork**. Rights are typically held by the artist's studio and/or the resort
> that commissioned the map. Before scaling this library — especially to a large
> portion of the Niehues portfolio — get **written permission or a license**
> from the Niehues studio (jamesniehues.com) and/or each resort. Running an
> ad-supported site on unlicensed artwork is a real legal risk.
>
> These tools only ingest **local files you supply**. There is deliberately no
> scraper here. Removing names from the images (scrub pipeline) does not change
> their copyright status.

## Setup

```bash
cd scripts/ingest
npm install
```

## Add one resort

```bash
node add-resort.js --image ~/maps/alta.png --name "Alta" \
  --lat 40.5883 --lon -111.6358 --region "Utah" \
  --country "United States" --country-code US \
  --difficulty Advanced --vertical 620 --runs 116 \
  --extra-names "Little Cottonwood;Albion Basin" \
  --description "..." \
  --dry-run          # remove to actually ingest; add --upload to push to R2
```

What it does:
1. Assigns the next `id` (max + 1) and `code` (= 1000 + id — invariant the app relies on).
2. Optimizes the image (max 2200px, mozjpeg q78) → `data/trail-maps/<code>.jpeg`; keeps the
   untouched source in `data/trail-maps/originals/`.
3. Appends the resort to `target-resorts.json`, `available-resorts.json`, `resort-codes.json`.
   `--extra-names` becomes the `giveaway_names` field used by the scrub pipeline.
4. With `--upload`, pushes the image + all data JSONs to R2.

## Batch mode

Fill out a CSV like `manifest.example.csv` (image paths relative to the CSV), then:

```bash
node prefill-latlon.js manifest.csv     # optional: suggest lat/lon via OSM — VERIFY BY HAND
node batch-ingest.js manifest.csv --dry-run
node batch-ingest.js manifest.csv --upload
```

Validation runs on every row before anything is written; a report JSON is written next to the manifest.

## Metadata sourcing

Lat/lon, vertical drop and run counts: resort websites and Wikipedia are the
practical sources. `prefill-latlon.js` can suggest coordinates from OSM Nominatim,
but every value should be human-verified — a wrong lat/lon silently breaks the
distance clues.

## After ingesting

1. `node ../generate-schedule.mjs` — put new resorts into rotation.
2. `node upload.js --data-only` — push the regenerated schedule (deploy worker first if it changed).
3. Consider running the scrub pipeline (`scripts/scrub-maps/`) on the new maps before upload.
