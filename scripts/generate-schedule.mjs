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
// Usage: node scripts/generate-schedule.js [--days 90] [--games 3] [--dry-run]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEDULE_PATH = path.join(ROOT, 'data', 'daily-schedule.json');
const TARGETS_PATH = path.join(ROOT, 'data', 'target-resorts.json');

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

// Pin today with the old v1 formula if it has no explicit entry
if (schedule.schedule[today] === undefined) {
  const todaysV1Id = oldSeq[daysSinceEpoch(today) % oldSeq.length];
  schedule.schedule[today] = [todaysV1Id];
  console.log(`Pinned today (${today}) to id ${todaysV1Id} via old formula`);
}

// Normalize existing entries to arrays; drop unknown ids
for (const [date, entry] of Object.entries(schedule.schedule)) {
  if (REWRITE_FUTURE && date > today) {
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

function recentIds(fromDateStr) {
  const recent = new Set();
  for (let i = 1; i <= REPEAT_WINDOW_DAYS; i++) {
    const d = dateStr(addDays(new Date(fromDateStr), -i));
    for (const id of usedByDate.get(d) || []) recent.add(id);
  }
  return recent;
}

function fillDay(dStr) {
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
  console.log('Remember to push to R2 (worker first!): see scripts/ingest/upload.js or:');
  console.log('  cd cloudflare && npx wrangler r2 object put resortphotos/data/daily-schedule.json --remote --file ../data/daily-schedule.json');
}
