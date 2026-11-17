#!/usr/bin/env node
// Generates the v2 daily-schedule.json: games_per_day puzzles per date for the
// next N days, plus a full fallback_sequence covering every target resort.
//
// Safety rules:
//  - Existing entries for past dates and today are never rewritten.
//  - If today has no explicit entry, it is pinned using the OLD v1 fallback
//    formula against the CURRENT (pre-expansion) fallback_sequence, so pushing
//    the regenerated file never changes the puzzle players already see today.
//
// Tiered mode (--tiered, then sticky via the schedule's tiered_from field):
// from tiered_from on, puzzle 1 is an Easy resort, 2 Medium, 3 Hard, using the
// tiers in data/resort-difficulty.json (run scripts/rank-resorts.mjs first).
// Within a tier, the least recently shown resort goes next, so each tier
// cycles through all its resorts before repeating. Turning it on rewrites
// every entry from tiered_from (default: tomorrow UTC) onward. The file
// records generated_on; upload it the same UTC day so today stays untouched.
//
// Usage: node scripts/generate-schedule.mjs [--days 90] [--games 3] [--dry-run]
//          [--tiered [--tiered-from YYYY-MM-DD]] [--untiered] [--rewrite-future]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEDULE_PATH = path.join(ROOT, 'data', 'daily-schedule.json');
const TARGETS_PATH = path.join(ROOT, 'data', 'target-resorts.json');
const DIFFICULTY_PATH = path.join(ROOT, 'data', 'resort-difficulty.json');
const TIER_LABELS = ['Easy', 'Medium', 'Hard'];

const MAX_REPEAT_WINDOW_DAYS = 14;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const DAYS = parseInt(arg('days', '90'));
const GAMES_PER_DAY = parseInt(arg('games', '3'));
const DRY_RUN = process.argv.includes('--dry-run');
// Drop already-scheduled entries AFTER today so newly added resorts enter
// rotation immediately. Past days and today are never touched.
const REWRITE_FUTURE = process.argv.includes('--rewrite-future');

// Deterministic PRNG so reruns on the same day produce the same schedule
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function dateStr(d) {
  return d.toISOString().split('T')[0];
}
function addDays(d, n) {
  const out = new Date(d);
  out.setUTCDate(out.getUTCDate() + n);
  return out;
}
function daysSinceEpoch(str) {
  return Math.floor(new Date(str).getTime() / 86400000);
}

const targets = JSON.parse(fs.readFileSync(TARGETS_PATH, 'utf8'));
const schedule = JSON.parse(fs.readFileSync(SCHEDULE_PATH, 'utf8'));
const allIds = targets.resorts.map(r => r.id);

// A no-repeat window can't exceed what the pool supports:
// window*games + games must stay comfortably under the pool size.
const REPEAT_WINDOW_DAYS = Math.min(
  MAX_REPEAT_WINDOW_DAYS,
  Math.floor(allIds.length / GAMES_PER_DAY) - 1
);

const today = dateStr(new Date());
const oldSeq = schedule.fallback_sequence;

// ---------- tiered mode setup ----------
const UNTIERED = process.argv.includes('--untiered');
const TIERED = !UNTIERED && (process.argv.includes('--tiered') || Boolean(schedule.tiered_from));
const tierOf = new Map();
const countryOf = new Map(targets.resorts.map(r => [r.id, r.country_code]));
const lastUsed = new Map(); // id -> last date it was a puzzle (YYYY-MM-DD)
let tieredFrom = null;
let enablingTiers = false;
if (TIERED) {
  if (GAMES_PER_DAY !== TIER_LABELS.length) {
    throw new Error(`Tiered mode needs --games ${TIER_LABELS.length}`);
  }
  if (!fs.existsSync(DIFFICULTY_PATH)) {
    throw new Error('Missing data/resort-difficulty.json: run node scripts/rank-resorts.mjs first');
  }
  const difficulty = JSON.parse(fs.readFileSync(DIFFICULTY_PATH, 'utf8'));
  for (const r of difficulty.resorts) {
    tierOf.set(r.id, r.tier);
    if (r.last_played) lastUsed.set(r.id, r.last_played);
  }
  const unranked = allIds.filter(id => !tierOf.has(id));
  if (unranked.length) {
    throw new Error(`Resorts missing from resort-difficulty.json (rerun rank-resorts): ${unranked.join(', ')}`);
  }
  for (const label of TIER_LABELS) {
    if (!allIds.some(id => tierOf.get(id) === label)) throw new Error(`No resorts in tier ${label}`);
  }
  enablingTiers = !schedule.tiered_from;
  tieredFrom = schedule.tiered_from || arg('tiered-from', dateStr(addDays(new Date(today), 1)));
  if (enablingTiers && tieredFrom <= today) {
    throw new Error(`--tiered-from must be after today (${today} UTC) so live puzzles don't change`);
  }
}

// Pin today with the old v1 formula if it has no explicit entry
if (schedule.schedule[today] === undefined) {
  const todaysV1Id = oldSeq[daysSinceEpoch(today) % oldSeq.length];
  schedule.schedule[today] = [todaysV1Id];
  console.log(`Pinned today (${today}) to id ${todaysV1Id} via old formula`);
  if (TIERED && today >= tieredFrom) {
    console.warn(`Warning: today (${today}) had no entry, so its puzzles aren't tiered but will still be labeled Easy/Medium/Hard.`);
  }
}

// Normalize existing entries to arrays; drop unknown ids
for (const [date, entry] of Object.entries(schedule.schedule)) {
  if ((REWRITE_FUTURE && date > today) || (enablingTiers && date >= tieredFrom)) {
    delete schedule.schedule[date];
    continue;
  }
  const ids = (Array.isArray(entry) ? entry : [entry]).filter(id => allIds.includes(id));
  schedule.schedule[date] = ids;
}

// Fill today's remaining game slots (game 1 stays pinned)
const rand = mulberry32(hashString(today));
function pick(pool) {
  return pool[Math.floor(rand() * pool.length)];
}

// Track ids used in the trailing repeat window while walking forward
const usedByDate = new Map(Object.entries(schedule.schedule));

function recentIds(fromDateStr, windowDays = REPEAT_WINDOW_DAYS) {
  const recent = new Set();
  for (let i = 1; i <= windowDays; i++) {
    const d = dateStr(addDays(new Date(fromDateStr), -i));
    for (const id of usedByDate.get(d) || []) recent.add(id);
  }
  return recent;
}

// Schedule history counts as "shown" too (on top of last_played from GA)
for (const [date, ids] of usedByDate) {
  for (const id of ids) {
    if (!lastUsed.has(id) || lastUsed.get(id) < date) lastUsed.set(id, date);
  }
}

// One resort per tier, in TIER_LABELS order. Least recently shown first
// (never-shown resorts lead), seeded-random among ties; within the 5 stalest
// candidates, prefer a country not already in today's puzzles.
function fillTieredDay(dStr) {
  const existing = usedByDate.get(dStr) || [];
  if (existing.length === GAMES_PER_DAY) return;
  const ids = [];
  const countries = new Set();
  for (const label of TIER_LABELS) {
    const pool = allIds.filter(id => tierOf.get(id) === label && !ids.includes(id));
    const recent = recentIds(dStr, Math.min(REPEAT_WINDOW_DAYS, pool.length - 1));
    let candidates = pool.filter(id => !recent.has(id));
    if (candidates.length === 0) candidates = pool;
    const ranked = candidates
      .map(id => ({ id, last: lastUsed.get(id) || '', tie: rand() }))
      .sort((a, b) => (a.last < b.last ? -1 : a.last > b.last ? 1 : a.tie - b.tie));
    const choice = ranked.slice(0, 5).find(c => !countries.has(countryOf.get(c.id))) || ranked[0];
    ids.push(choice.id);
    countries.add(countryOf.get(choice.id));
    lastUsed.set(choice.id, dStr);
  }
  usedByDate.set(dStr, ids);
  schedule.schedule[dStr] = ids;
}

function fillDay(dStr) {
  // Today is never re-tiered: its puzzles may already be live
  if (TIERED && dStr >= tieredFrom && dStr > today) return fillTieredDay(dStr);
  const existing = usedByDate.get(dStr) || [];
  const ids = [...existing];
  const recent = recentIds(dStr);
  while (ids.length < GAMES_PER_DAY) {
    let pool = allIds.filter(id => !ids.includes(id) && !recent.has(id));
    if (pool.length === 0) pool = allIds.filter(id => !ids.includes(id));
    if (pool.length === 0) break;
    ids.push(pick(pool));
  }
  usedByDate.set(dStr, ids);
  schedule.schedule[dStr] = ids;
}

// Complete today's slots, then generate the future window
fillDay(today);
for (let i = 1; i <= DAYS; i++) {
  const dStr = dateStr(addDays(new Date(today), i));
  fillDay(dStr);
}

// Prune entries older than the repeat window (keeps the file small)
const cutoff = dateStr(addDays(new Date(today), -(REPEAT_WINDOW_DAYS + 1)));
for (const date of Object.keys(schedule.schedule)) {
  if (date < cutoff) delete schedule.schedule[date];
}

// Expand fallback_sequence: keep existing order, append missing ids
const newSeq = [...oldSeq.filter(id => allIds.includes(id))];
for (const id of allIds) {
  if (!newSeq.includes(id)) newSeq.push(id);
}

const out = {
  games_per_day: GAMES_PER_DAY,
  generated_on: today,
  // The worker labels puzzles with game_labels only on dates >= tiered_from
  ...(TIERED ? { tiered_from: tieredFrom, game_labels: TIER_LABELS } : {}),
  schedule: Object.fromEntries(Object.entries(schedule.schedule).sort()),
  fallback_sequence: newSeq
};

if (DRY_RUN) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const tmp = SCHEDULE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n');
  fs.renameSync(tmp, SCHEDULE_PATH);
  console.log(`Wrote ${SCHEDULE_PATH}: ${Object.keys(out.schedule).length} dated entries, ` +
    `${GAMES_PER_DAY} games/day, fallback of ${newSeq.length} resorts`);
  console.log(`Push to R2 today (${today} UTC), worker first; upload.js refuses if today's live puzzles would change:`);
  console.log('  node scripts/ingest/upload.js --data-only');
}
