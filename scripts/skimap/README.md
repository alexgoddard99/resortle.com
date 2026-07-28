# skimap.org harvest tooling

Sources the latest trail map for popular ski areas from skimap.org into
`data/skimap/` (raw downloads, gitignored) and emits a manifest for
`scripts/ingest/batch-ingest.js`.

> ⚠️ skimap.org is a user-contributed archive — the maps remain © their
> resorts/artists. Sourcing from here does not clear rights; keep pursuing
> permission before scaling further. See `scripts/ingest/README.md`.

## Flow

```bash
node scripts/skimap/harvest.mjs --limit 50          # search, match, download, geo-refine
node scripts/skimap/harvest.mjs --retry-failed      # deeper retry for misses (PDF-heavy areas)
node scripts/ingest/batch-ingest.js data/skimap/manifest.csv        # optimize + add to game data
node scripts/skimap/add-guessables.mjs              # merge guess-only names (extra-guessables.mjs)
node scripts/generate-schedule.mjs --rewrite-future # put new resorts into rotation from tomorrow
# then scrub the new codes: see scripts/scrub-maps/README.md
```

- `candidates.mjs` — curated popular-resort list with metadata (vertical/runs/
  giveaway names/description); ordered by fame, harvest stops at `--limit`.
- `harvest.mjs` — matches candidates against skimap.org search (country +
  fuzzy name; most maps wins), takes the newest non-PDF image ≥15 KB, refines
  lat/lon against OSM Nominatim (country-validated, else curated value).
  State in `data/skimap/harvest-state.json`; fully resumable.
- `extra-guessables.mjs` / `add-guessables.mjs` — guess-dropdown-only resorts
  (no maps, never the answer).

Rate limiting: ~1.2 s between requests. Nominatim: 1.1 s (usage policy).
