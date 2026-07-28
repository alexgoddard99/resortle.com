#!/usr/bin/env node
// Merge EXTRA_GUESSABLES into data/available-resorts.json (guess-only entries).
// Dedupes by case-insensitive name against everything already present.
// Usage: node scripts/skimap/add-guessables.mjs [--dry-run]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { EXTRA_GUESSABLES } from './extra-guessables.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AVAILABLE_PATH = path.join(ROOT, 'data', 'available-resorts.json');
const DRY = process.argv.includes('--dry-run');

const data = JSON.parse(fs.readFileSync(AVAILABLE_PATH, 'utf8'));
const existing = new Set(data.resorts.map(r => r.name.toLowerCase()));

let added = 0;
for (const [name, lat, lon, region, country, cc, difficulty] of EXTRA_GUESSABLES) {
  if (existing.has(name.toLowerCase())) continue;
  data.resorts.push({
    name,
    latitude: lat,
    longitude: lon,
    difficulty,
    region,
    country_code: cc,
    country
  });
  existing.add(name.toLowerCase());
  added++;
}

data.resorts.sort((a, b) => a.name.localeCompare(b.name));

if (DRY) {
  console.log(`[dry-run] would add ${added} resorts (total ${data.resorts.length})`);
} else {
  const tmp = AVAILABLE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, AVAILABLE_PATH);
  console.log(`Added ${added} guess-only resorts; available-resorts.json now has ${data.resorts.length} entries.`);
}
