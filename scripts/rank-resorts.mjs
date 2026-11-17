#!/usr/bin/env node
// Ranks every target resort by how hard it is to guess and assigns each one a
// tier (Easy / Medium / Hard). generate-schedule.mjs reads the result to put
// one resort from each tier into every day's three puzzles.
//
// Difficulty score = expected guesses, counting a loss as 7 (lower = easier).
//   - Real plays come from the GA4 BigQuery export (game_end events, every
//     player) plus the Firestore results snapshot (signed-in players) for the
//     dates before the GA export starts, so no game is counted twice.
//   - A prior fills in for resorts with few or no plays. It is a linear fit,
//     on resorts with enough GA plays, of three signals in our own data:
//     in US/Canada (most players are), how many guessable resorts sit within
//     100 km (crowded areas make distance hints weak), and the number of runs.
//   - The two are blended: score = (K*prior + plays*observed) / (K + plays),
//     so real results take over as a resort gets played.
//
// Hand overrides live in data/difficulty-overrides.json ({"tiers": {"<id>": "Medium"}}).
//
// Usage:
//   node scripts/rank-resorts.mjs                      # query BigQuery, equal thirds
//   node scripts/rank-resorts.mjs --easy-max 3.5 --hard-min 5.5   # fixed cutoffs
//   node scripts/rank-resorts.mjs --offline            # reuse play stats already in
//                                                      # data/resort-difficulty.json
// Auth: reuses your `gcloud auth login` session through the bq CLI.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = (f) => path.join(ROOT, 'data', f);
const OUT_PATH = DATA('resort-difficulty.json');
const OVERRIDES_PATH = DATA('difficulty-overrides.json');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const PROJECT = arg('project', 'resortle-2aceb');
const GA_DATASET = arg('ga-dataset', 'analytics_479610559');
const FS_DATASET = arg('fs-dataset', 'firestore');
const OFFLINE = process.argv.includes('--offline');
const K = Number(arg('prior-weight', '15'));
const MIN_FIT_PLAYS = 10;
const EASY_MAX = arg('easy-max', null);
const HARD_MIN = arg('hard-min', null);
const TIERS = ['Easy', 'Medium', 'Hard'];
// Used only if too few resorts have enough plays to fit the prior
const DEFAULT_COEF = [6.35, -1.43, 0.36, -0.41];

const targets = JSON.parse(fs.readFileSync(DATA('target-resorts.json'), 'utf8')).resorts;
const available = JSON.parse(fs.readFileSync(DATA('available-resorts.json'), 'utf8')).resorts;
const overrides = fs.existsSync(OVERRIDES_PATH)
  ? JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8')).tiers || {}
  : {};

// ---------- play stats ----------

function bq(sql) {
  const out = execFileSync('bq', ['--quiet', '--headless', `--project_id=${PROJECT}`, 'query',
    '--nouse_legacy_sql', '--format=json', '--max_rows=100000', sql], { encoding: 'utf8' });
  return JSON.parse(out || '[]');
}

const emptyStats = () => ({ plays: 0, wins: 0, guesses: 0, last_played: null });
function addStats(into, s) {
  into.plays += s.plays;
  into.wins += s.wins;
  into.guesses += s.guesses;
  if (s.last_played && (!into.last_played || s.last_played > into.last_played)) into.last_played = s.last_played;
}

function fetchPlayStats() {
  const param = (key, expr) =>
    `(SELECT ${expr} FROM UNNEST(event_params) WHERE key='${key}')`;
  const ga = bq(`
    SELECT ${param('target_resort', 'value.string_value')} AS resort,
      COUNT(*) AS plays,
      COUNTIF(${param('is_win', 'COALESCE(CAST(value.int_value AS STRING), value.string_value)')} IN ('1','true')) AS wins,
      SUM(${param('attempts_count', 'COALESCE(value.int_value, SAFE_CAST(value.string_value AS INT64), CAST(value.double_value AS INT64))')}) AS guesses,
      MAX(event_date) AS last_date, MIN(event_date) AS first_date
    FROM \`${PROJECT}.${GA_DATASET}.events_*\`
    WHERE event_name = 'game_end'
    GROUP BY resort`);
  const gaStart = ga.reduce((m, r) => (!m || r.first_date < m ? r.first_date : m), null);
  const gaStartIso = gaStart ? `${gaStart.slice(0, 4)}-${gaStart.slice(4, 6)}-${gaStart.slice(6)}` : '9999-12-31';

  const fsRows = bq(`
    SELECT SAFE_CAST(JSON_VALUE(data, '$.targetResortId') AS INT64) AS id,
      COUNT(*) AS plays,
      COUNTIF(JSON_VALUE(data, '$.won') = 'true') AS wins,
      SUM(SAFE_CAST(JSON_VALUE(data, '$.attempts') AS INT64)) AS guesses,
      MAX(JSON_VALUE(data, '$.date')) AS last_date
    FROM \`${PROJECT}.${FS_DATASET}.results\`
    WHERE JSON_VALUE(data, '$.date') < '${gaStartIso}'
    GROUP BY id`);

  const byName = new Map(targets.map((r) => [r.name, r.id]));
  const stats = {};
  for (const r of targets) stats[r.id] = { ga: emptyStats(), firestore: emptyStats() };
  const unmatched = [];
  for (const row of ga) {
    const id = byName.get(row.resort);
    if (!id) { if (row.resort) unmatched.push(row.resort); continue; }
    const d = row.last_date;
    addStats(stats[id].ga, {
      plays: Number(row.plays), wins: Number(row.wins), guesses: Number(row.guesses),
      last_played: d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null,
    });
  }
  for (const row of fsRows) {
    const id = Number(row.id);
    if (!stats[id]) continue;
    addStats(stats[id].firestore, {
      plays: Number(row.plays), wins: Number(row.wins), guesses: Number(row.guesses), last_played: row.last_date,
    });
  }
  if (unmatched.length) console.warn(`GA resorts not in target-resorts.json (ignored): ${unmatched.join(', ')}`);
  return { stats, source: { ga_dataset: `${PROJECT}.${GA_DATASET}`, ga_from: gaStartIso, firestore_before: gaStartIso } };
}

function loadPreviousStats() {
  if (!fs.existsSync(OUT_PATH)) throw new Error(`--offline needs an existing ${OUT_PATH}`);
  const prev = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
  const stats = {};
  for (const r of targets) stats[r.id] = { ga: emptyStats(), firestore: emptyStats() };
  for (const r of prev.resorts) {
    if (stats[r.id] && r.stats) stats[r.id] = { ga: { ...emptyStats(), ...r.stats.ga }, firestore: { ...emptyStats(), ...r.stats.firestore } };
  }
  return { stats, source: { ...prev.source, reused_from: prev.generated } };
}

const { stats, source } = OFFLINE ? loadPreviousStats() : fetchPlayStats();

// ---------- features + prior ----------

function km(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude - a.longitude) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const features = (r) => {
  const near100 = available.filter((a) => a.name !== r.name && km(r, a) < 100).length;
  return { near100, x: [1, ['US', 'CA'].includes(r.country_code) ? 1 : 0, Math.log1p(near100), Math.log1p(r.num_runs || 0)] };
};

// Expected guesses with a loss counted as 7 (losses are stored as 6 attempts)
const expectedGuesses = (s) => (s.plays ? (s.guesses + (s.plays - s.wins)) / s.plays : null);

function leastSquares(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, (_, i) =>
    [...Array.from({ length: k }, (_, j) => X.reduce((s, x) => s + x[i] * x[j], 0)),
      X.reduce((s, x, n) => s + x[i] * y[n], 0)]);
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      A[r] = A[r].map((v, j) => v - f * A[c][j]);
    }
  }
  return A.map((row, i) => row[k] / row[i]);
}

const rows = targets.map((r) => {
  const s = stats[r.id];
  const total = emptyStats();
  addStats(total, s.ga);
  addStats(total, s.firestore);
  return { r, s, total, ...features(r) };
});

// Fit only on GA plays: Firestore covers signed-in players, who skew better
const fitRows = rows.filter((row) => row.s.ga.plays >= MIN_FIT_PLAYS);
let coef = DEFAULT_COEF;
let r2 = null;
if (fitRows.length >= 20) {
  const X = fitRows.map((row) => row.x);
  const y = fitRows.map((row) => expectedGuesses(row.s.ga));
  coef = leastSquares(X, y);
  const mean = y.reduce((a, b) => a + b, 0) / y.length;
  const pred = X.map((x) => x.reduce((s, v, i) => s + v * coef[i], 0));
  r2 = 1 - y.reduce((s, v, i) => s + (v - pred[i]) ** 2, 0) / y.reduce((s, v) => s + (v - mean) ** 2, 0);
}

for (const row of rows) {
  row.prior = Math.min(7, Math.max(1, row.x.reduce((s, v, i) => s + v * coef[i], 0)));
  row.observed = expectedGuesses(row.total);
  const n = row.total.plays;
  row.score = n ? (K * row.prior + n * row.observed) / (K + n) : row.prior;
}

// ---------- tiers ----------

rows.sort((a, b) => a.score - b.score || a.r.id - b.r.id);
rows.forEach((row, i) => {
  if (EASY_MAX !== null || HARD_MIN !== null) {
    const easyMax = Number(EASY_MAX ?? -Infinity);
    const hardMin = Number(HARD_MIN ?? Infinity);
    row.tier = row.score <= easyMax ? 'Easy' : row.score >= hardMin ? 'Hard' : 'Medium';
  } else {
    row.tier = TIERS[Math.min(2, Math.floor((i * 3) / rows.length))];
  }
  const o = overrides[String(row.r.id)];
  if (o) {
    if (!TIERS.includes(o)) throw new Error(`Bad override for ${row.r.id}: ${o} (use ${TIERS.join('/')})`);
    row.overridden = o !== row.tier;
    row.tier = o;
  }
});

const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const counts = Object.fromEntries(TIERS.map((t) => [t, rows.filter((row) => row.tier === t).length]));
const out = {
  generated: new Date().toISOString().split('T')[0],
  about: 'Written by scripts/rank-resorts.mjs. score = expected guesses (loss = 7), real plays blended with a prior.',
  source,
  model: {
    features: ['intercept', 'in_us_or_canada', 'log1p(guessable_resorts_within_100km)', 'log1p(num_runs)'],
    coef: coef.map((c) => round(c, 3)),
    fit_resorts: fitRows.length,
    r2: round(r2),
    prior_weight_plays: K,
  },
  split: EASY_MAX !== null || HARD_MIN !== null ? { easy_max: EASY_MAX, hard_min: HARD_MIN } : 'equal thirds',
  counts,
  resorts: rows.map((row) => ({
    id: row.r.id,
    name: row.r.name,
    country_code: row.r.country_code,
    tier: row.tier,
    ...(row.overridden ? { overridden: true } : {}),
    score: round(row.score),
    observed: round(row.observed),
    prior: round(row.prior),
    plays: row.total.plays,
    win_rate: row.total.plays ? round(row.total.wins / row.total.plays) : null,
    last_played: row.total.last_played,
    guessable_within_100km: row.near100,
    stats: row.s,
  })),
};

fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${path.relative(ROOT, OUT_PATH)}: ${rows.length} resorts`);
console.log(`Prior fit on ${fitRows.length} resorts${r2 !== null ? ` (R² ${round(r2)})` : ' (too few; default coefficients)'}`);
for (const t of TIERS) {
  const tierRows = rows.filter((row) => row.tier === t);
  const played = tierRows.filter((row) => row.total.plays >= MIN_FIT_PLAYS).length;
  console.log(`  ${t.padEnd(6)} ${String(counts[t]).padStart(3)} resorts (${played} with ${MIN_FIT_PLAYS}+ plays)` +
    (tierRows.length ? `  score ${round(tierRows[0].score, 1)}–${round(tierRows[tierRows.length - 1].score, 1)}` : ''));
}
