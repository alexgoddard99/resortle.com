# Deploying the multi-game update

Order matters — do these steps in sequence. The worker tolerates both old and
new schedule formats, but the old worker does NOT understand the new schedule.

## 1. Deploy the worker

```bash
cd cloudflare
npx wrangler deploy
```

Safe at any time: with the old (v1) schedule still in R2 it behaves exactly like
the old worker (game 1 = old formula), and `/api/daily-target` is unchanged.

## 2. Push the v2 schedule (and any changed data) to R2

```bash
node scripts/ingest/upload.js --data-only
```

The schedule was generated with today's puzzle pinned to the old formula's
resort, so the live game does not change mid-day. **Never do this step before
step 1** — the old worker would treat the array-valued schedule entry as falsy
and silently fall through to the fallback sequence.

## 3. Deploy the frontend (`public/`)

However you normally ship it (Vercel):

```bash
git add -A && git commit -m "..." && git push   # if git-integrated
# or: npx vercel --prod
```

Old cached frontends keep working against the new worker (they call
`/api/daily-target`, which still returns game 1).

## 4. Smoke test

```bash
curl https://resortle-api.afg53.workers.dev/api/daily-targets
curl https://resortle-api.afg53.workers.dev/api/daily-target   # id must equal games[0].id
```

Then play one guess on the live site and check the GA4 events carry
`game_number`.

## Ongoing

- Regenerate the schedule before it runs out (it covers ~90 days):
  `node scripts/generate-schedule.mjs && node scripts/ingest/upload.js --data-only`
- Add maps: see `scripts/ingest/README.md` (read the copyright note first).
- Scrub names from maps: see `scripts/scrub-maps/README.md`. After re-scrubbing
  served images, bump `MAP_VERSION` in `public/script.js` and
  `public/resort-details.js` and redeploy the frontend — maps are cached
  immutable for a year.
