#!/usr/bin/env node
// Adds 100 curated guess-only resorts to data/available-resorts.json:
// the 75 harvest candidates (all household names, full metadata) plus 25
// hand-picked famous areas from the wider extras list. Guess-only = they
// appear in the dropdown and score distance/direction, but are never the
// daily answer (no map, not in target-resorts.json).
//
// Usage: node scripts/skimap/add-top100-guessables.mjs [--dry-run]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CANDIDATES } from './candidates.mjs';
import { EXTRA_GUESSABLES } from './extra-guessables.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AVAILABLE_PATH = path.join(ROOT, 'data', 'available-resorts.json');
const DRY = process.argv.includes('--dry-run');

const FAMOUS_EXTRAS = [
  'Aspen Mountain', 'Aspen Highlands', 'Buttermilk', 'Alyeska', 'Mad River Glen',
  'Méribel', 'Morzine', 'Les Deux Alpes', 'Flaine', 'La Clusaz',
  'Wengen', 'Mürren', 'Gstaad', 'Crans-Montana', 'Saas-Fee', 'Andermatt',
  'Lech', 'Zell am See', 'Schladming', 'Mayrhofen',
  'Courmayeur', 'Sestriere', 'Madonna di Campiglio', 'Bormio', 'Levi'
];

const data = JSON.parse(fs.readFileSync(AVAILABLE_PATH, 'utf8'));
const existing = new Set(data.resorts.map(r => r.name.toLowerCase()));

const additions = [];

for (const c of CANDIDATES) {
  if (existing.has(c.name.toLowerCase())) continue;
  additions.push({
    name: c.name, latitude: c.lat, longitude: c.lon, difficulty: c.difficulty,
    region: c.region, country_code: c.cc, country: c.country
  });
  existing.add(c.name.toLowerCase());
}

for (const name of FAMOUS_EXTRAS) {
  const row = EXTRA_GUESSABLES.find(e => e[0] === name);
  if (!row) { console.error(`extras list missing: ${name}`); process.exit(1); }
  if (existing.has(name.toLowerCase())) continue;
  const [n, lat, lon, region, country, cc, difficulty] = row;
  additions.push({ name: n, latitude: lat, longitude: lon, difficulty, region, country_code: cc, country });
  existing.add(name.toLowerCase());
}

// Top up to exactly 100 new entries from the wider extras list (ordered
// roughly famous-first within each region)
for (const [n, lat, lon, region, country, cc, difficulty] of EXTRA_GUESSABLES) {
  if (additions.length >= 100) break;
  if (existing.has(n.toLowerCase())) continue;
  additions.push({ name: n, latitude: lat, longitude: lon, difficulty, region, country_code: cc, country });
  existing.add(n.toLowerCase());
}

console.log(`adding ${additions.length} new guess-only resorts`);
if (additions.length !== 100) {
  console.error(`expected exactly 100, got ${additions.length}`);
  process.exit(1);
}

if (DRY) {
  console.log(additions.map(a => a.name).join(', '));
  process.exit(0);
}

data.resorts.push(...additions);
data.resorts.sort((a, b) => a.name.localeCompare(b.name));
const tmp = AVAILABLE_PATH + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
fs.renameSync(tmp, AVAILABLE_PATH);
console.log(`available-resorts.json now has ${data.resorts.length} entries`);
