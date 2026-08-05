# 25 new trail maps — new folder, nothing existing touched

Everything here is self-contained. No file outside `data/trail-maps-new/` is
read or written by these scripts: not `data/trail-maps/`, not
`target-resorts.json`, not `resort-codes.json`.

## What this is

The game currently serves **44** maps (codes 1002–1133). The curated list in
`scripts/skimap/candidates.mjs` has 75 popular resorts, of which 50 were
harvested in the expansion that commit `49a1691` rolled back. That leaves **25
that were never downloaded** — this folder covers those 25.

| | |
|---|---|
| `picks.json` | the 25 resorts, each with its skimap.org area ID, the **hand-picked** winter map ID, a fallback map ID, the list of maps that were **rejected** and why, and full game metadata |
| `fetch-maps.mjs` | downloads exactly those map IDs into `raw/` |
| `prepare.py` | rasterises PDFs and normalises everything into `originals/` |
| `ocr_passes.py` | the multi-pass OCR layer (tiling + scale + rotation) both scripts share |
| `scrub-new.py` | OCR + inpaint the giveaway names → `scrubbed/` |
| `extra-giveaways.json` | per-map extra names to remove, keyed by slug |
| `audit.py` | re-OCRs `scrubbed/` and fails loudly if a name survived |
| `apply-leaks.py` | folds `audit.py`'s findings back into the sidecars |
| `manifest.csv` | ready for `scripts/ingest/batch-ingest.js` |
| `run-all.sh` | all of the above, in order |

## ⚠️ Two things to know before running

**1. These scripts must run from your own Terminal, not from a Claude sandbox.**
Both the Claude cloud container and the local Cowork VM block outbound network
(`Host not in allowlist: skimap.org`; the VM's proxy 403s everything including
`github.com`). Your original `harvest.mjs` worked because you ran it yourself.
Alternatively, adding `skimap.org` and `files.skimap.org` to the session's
network egress allowlist would let Claude run the whole thing.

**2. Copyright is unchanged.** Same warning as `scripts/ingest/README.md`:
these are copyrighted artwork sourced from a user-contributed archive, several
by James Niehues. Scrubbing the names off does not alter that. Get permission
before scaling further.

## How the winter-map picks were made

The old `harvest.mjs` took "the newest non-PDF image ≥15 KB" from each area
page. That heuristic is why a bike-park or village map could slip in — and,
because it skipped PDFs outright, why Solitude failed with `no-image` and why
several 2025-era maps were unreachable (most current uploads are PDFs).

Instead, every one of the 25 area pages was read and every map on it
classified by its year and caption. Rejected outright: summer maps, bike-park
and MTB maps, hiking/walking maps, disc golf, nordic/cross-country-only,
snowshoe, village and base-area and parking maps, master plans and expansion
proposals, Ecosign drawings, regional multi-resort overviews, single-sector
insets, and brochure scans. The full reject list per resort is in `picks.json`
so you can audit the judgment rather than trust it.

Most picks were additionally verified by reading the map file itself — e.g.
Sun Peaks resolves to a sheet reading *"Winter Season November 22, 2025 to
April 6, 2026 — 4,440 acres, 144 trails, 13 lifts"*.

### Judgment calls worth reviewing

| Resort | Issue |
|---|---|
| **Cervinia** | skimap.org has no Cervinia-only page. The pick is the combined **Matterhorn** sheet covering Zermatt *and* Breuil-Cervinia — and **Zermatt is already code 1104 in your game**. Two puzzles would share a mountain. Consider dropping Cervinia, or accepting the overlap. |
| **Val Thorens / Courchevel** | Neither has a standalone page; both live inside *Les 3 Vallées* (area 1079). Resort-specific sector sheets were chosen so the two puzzles aren't the same image. The whole-domain map (34989) would have made them identical. |
| **St. Moritz** | No combined page. Resolves to **Corviglia** (area 1011), St. Moritz's home mountain. Corvatsch and Diavolezza are separate areas. |
| **Panorama** | The newest 2025 entry is nordic-only, so the pick is the 2024 winter map. Also: there are same-named areas in Norway, Poland, Japan and Germany — area 46 is the right one. |
| **Mont-Sainte-Anne** | Newest map is 2023; the 2026 entry is a lift-replacement *proposal*. The fallback (20714) is a **partial** south-face sheet — avoid it. |
| **Happo-One** | Two 2025 maps. The English-legend sheet (39722) is primary rather than the Japanese one (41145), because the scrubber's OCR is English-only and would not find Japanese resort names. |
| **Val Gardena** | Both the 2025 and 2024 entries carry a 2024-25 season stamp — possibly the same map uploaded twice. Either is a valid winter piste map. |

## Running it

```bash
cd data/trail-maps-new

# 1. download (~1.2 s between requests, so allow a couple of minutes)
node fetch-maps.mjs

# 2. rasterise PDFs -> originals/
python3 prepare.py

# 3. preview the scrub, then review previews/ — left pane, red boxes = will be removed
python3 scrub-new.py --all
python3 scrub-new.py --all --apply

# 4. paranoid re-OCR of the output; exits non-zero if anything leaked
python3 audit.py
```

`run-all.sh` does all four.

## What the Baqueira test changed

The pipeline was run for real against your Baqueira Beret sheet, and the first
result was a trap worth understanding before you trust any of this.

The first pass looked excellent: sector headers (BERET, BACIVER, BAQUEIRA,
BONAIGUA), host towns (Salardú, Vielha, Montgarri), lodges and river names all
inpainted cleanly, trail names preserved. `audit.py` reported **clean**.

It was wrong. `Ta Beret 1`, `Ta Beret 3`, `Ta Beret 4`, `Vista Beret` and
`Ta Baqueira 2` were still perfectly readable. The audit missed them because it
shared the scrub's blind spot — so it *confirmed* the bug rather than catching
it. Three root causes, all fixed in `ocr_passes.py`:

1. **`canvas_size` silently undoes upscaling.** EasyOCR resizes any input down
   to 2560 px before detection, so a "2.2x pass" on a 2600 px map was resized
   straight back — minutes of compute, zero new detections. Fixed by tiling:
   overlapping 1000 px crops that stay under the limit, so the upscale survives.
2. **Default thresholds are tuned for documents.** Thin coloured labels on snow
   fall below `low_text=0.4` / `text_threshold=0.7`. At 0.25 / 0.5 the same crop
   went from `['Beret']` to `['Ta Beret 3', 'Ta Beret 4']`.
3. **Labels are set along the curve of the run.** An upright detector cannot see
   text at 15 degrees at all. Fixed with a rotation sweep.

Effect on that map: **263 detections / 16 matched → 1,452 / 347**, and the
`Ta Beret` labels are gone. Cost: a pass now takes ~15 min per map on 2 cores
(much quicker on your M-series Mac).

Two things this buys you and one it doesn't:

* The same bug almost certainly affects the **44 maps already live**. Worth
  re-auditing them — `audit.py`'s logic ports over directly.
* Expect *some* over-removal. On Baqueira it also took "Marmotes" and part of
  "TSD Dera Reina" as collateral. That is the right trade for a guessing game,
  but it is why the preview review pass is not optional.
* It does **not** make the job autonomous. Baqueira is close to worst case — the
  resort name is embedded in a dozen trail and lift names. Budget a few
  hand-flagged boxes per map.

Before the Baqueira run the pipeline was also smoke-tested end to end on a
synthetic map (`pipeline-smoke-test.jpg`): PDF rasterisation, matching,
inpainting and audit all ran, resort/town/peak names removed and trail names
untouched. Only the downloads are untested, because this sandbox can't reach
skimap.org.

### Dependencies

`scrub-new.py` and `audit.py` need the same stack as `scripts/scrub-maps/`, so
the simplest path is to reuse that venv and add PyMuPDF for the PDF step:

```bash
../../scripts/scrub-maps/.venv/bin/pip install pymupdf
alias P=../../scripts/scrub-maps/.venv/bin/python
P prepare.py && P scrub-new.py --all --apply && P audit.py
```

(The EasyOCR and LaMa model weights are already cached from your earlier runs.)

### If a map turns out wrong

Every resort has a vetted second choice:

```bash
node fetch-maps.mjs --only cervinia --fallback cervinia --force
python3 prepare.py --only cervinia --force
python3 scrub-new.py --only cervinia --apply --reocr
```

### If the scrub misses a name

`audit.py` writes `leaks.json` with the exact box. `apply-leaks.py` folds those
boxes into the sidecars for you; then re-apply that slug **without `--reocr`**
(re-running OCR rebuilds the sidecar and discards the additions):

```bash
python3 audit.py            # writes leaks.json
python3 apply-leaks.py      # folds them into sidecars/
python3 scrub-new.py --only <slug> --apply
python3 audit.py            # confirm
```

Inpainting always starts from `originals/`, so re-applying never compounds edits.

If a name the metadata doesn't know about is printed on the sheet — a host town,
a sector, a resort-specific venue — add it to `extra-giveaways.json` under that
slug and re-run with `--reocr`. That is how Baqueira's Salardú / Vielha /
Montgarri / Blanhiblar / Orri / Tanau / Ruda got caught; the candidate metadata
only knew "Val d'Aran" and "Bonaigua", and "Val d'Aran" isn't even printed on
the map. **Expect to do this for most maps** — it is the highest-leverage 5
minutes per resort.

One caution: keep the terms specific. Adding bare `Aran` made the audit flag the
trail "La Pala Gran"; `Montgarri` flagged "monte". False positives are cheap to
eyeball, but a term that matches half the map wastes the pass.

## Wiring the results into the game

Nothing here modifies game data. When you're happy with `scrubbed/`:

```bash
node ../../scripts/ingest/batch-ingest.js manifest.csv --dry-run
node ../../scripts/ingest/batch-ingest.js manifest.csv --upload
node ../../scripts/generate-schedule.mjs --rewrite-future
```

That assigns codes 1134+ and appends to `target-resorts.json`,
`available-resorts.json` and `resort-codes.json`. All 25 are already in
`available-resorts.json` as guess-only entries from commit `89c1475`, and
`batch-ingest` skips names it already has there — verify with `--dry-run`
before the real run.

Then bump `MAP_VERSION` in `public/script.js` and `public/resort-details.js`.

---

# Batch run: `data/skimap/resorts_to_process/`

14 maps: the 11 named files in that folder, the two screenshots (identified below),
and Baqueira Beret. **12 were scrubbed; 2 were rejected.**

## The two screenshots

| File | Actually is |
|---|---|
| `Screenshot 2026-08-02 at 12.00.01 AM.png` | **Verbier / 4 Vallées** — the "4 VALLÉES MONT-FORT 3330" sheet covering Verbier, Nendaz, Veysonnaz, Thyon, La Tzoumaz |
| `Screenshot 2026-08-02 at 12.01.08 AM.png` | **Ischgl / Silvretta Arena** — the Ischgl–Samnaun sheet |

## The two rejects

**`copper-mountain.jpg` — not a piste map.** Header reads "CROSS COUNTRY TRAIL MAP";
the legend is nordic loops (Farleys, Sugarloaf, Guller Creek, Golf Course Loop) and
the East Village inset is mostly a parking lot.

**`davos.jpg` — right region, wrong mountain.** It is the **Madrisa** sheet: the
small family area above Klosters, ~10 lifts, captioned "Klosters Dorf" and
"Klosters Platz, Davos". Davos proper means Parsenn, Jakobshorn, Rinerhorn, Pischa.

Both are byte-identical to files from the reverted 50-batch (`1181-original.jpg`,
`1158-original.jpg`), so both would have shipped. Neither has a scrubbed output.

## Two limits of this pipeline, stated plainly

**1. It removes text, not logos.** Resort logos are artwork, not characters, so OCR
cannot see them and inpainting never touches them. Marmot Basin's red mark still sits
in a white box top-left of its scrubbed sheet; Saalbach, Ischgl and Laax have theirs
too. Anyone who recognises the logo has the answer. **These need a manual crop or
blur** — check every scrubbed map's corners before shipping.

**2. The audit only knows the terms you give it.** It is not a general "does this map
identify itself" checker. On Verbier it removed 227 boxes and still left "Chassoure",
"Fontanet", "Croix de Cœur" and "Pierre-Avoi" — all Verbier-specific, none in my term
list. Growing `extra-giveaways.json` is the whole game; the scripts just execute it.

## What the terms did

Built by reading each map's actual OCR output rather than guessing from metadata —
the `candidates.mjs` entries turned out to be far too thin (Baqueira knew only
"Val d'Aran" and "Bonaigua", and "Val d'Aran" is not printed on the sheet).

| Resort | OCR detections | Boxes removed | Extra terms added |
|---|---:|---:|---:|
| Saalbach | 2121 | 206 | 19 |
| Baqueira Beret | 1454 | 370 | 22 |
| Marmot Basin | 1392 | 402 | 22 |
| Laax | 1124 | 358 | 50 |
| Ischgl | 890 | 175 | 38 |
| Verbier | 790 | 227 | 55 |
| Treble Cone | 702 | 53 | 11 |
| Engelberg | 625 | 146 | 24 |
| The Remarkables | 457 | 66 | 14 |
| Cardrona | 421 | 22 | 10 |
| Portillo | 336 | 50 | 13 |
| Kitzbühel | 189 | 25 | 19 |

Cardrona and Kitzbühel remove least because their sheets carry few place labels —
Cardrona is nearly all trail names, Kitzbühel is a graphic-heavy sheet with a handful
of village tags. That is expected, not a miss.

`mapping.json` records what was processed, why the rejects were rejected, the terms
used per map, and the leak-audit result. `mapping.csv` is the same thing flattened.
