#!/usr/bin/env node
// Prefills empty latitude/longitude columns in a manifest CSV by querying
// OpenStreetMap Nominatim for "<name> ski resort". Results are SUGGESTIONS —
// verify every coordinate by hand before ingesting; never trust them blindly.
//
// Usage: node prefill-latlon.js manifest.csv   (writes manifest.prefilled.csv)

import fs from 'fs';
import { parse } from 'csv-parse/sync';

const manifestPath = process.argv[2];
if (!manifestPath || !fs.existsSync(manifestPath)) {
  console.error('Usage: node prefill-latlon.js manifest.csv');
  process.exit(1);
}

const rows = parse(fs.readFileSync(manifestPath, 'utf8'), {
  columns: true,
  skip_empty_lines: true,
  trim: true
});

const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const row of rows) {
  if (row.latitude && row.longitude) continue;
  const query = encodeURIComponent(`${row.name} ski resort`);
  const url = `https://nominatim.openstreetmap.org/search?q=${query}&format=json&limit=1`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'resortle-ingest/1.0 (map metadata prefill)' } });
    const results = await res.json();
    if (results.length) {
      row.latitude = results[0].lat;
      row.longitude = results[0].lon;
      console.log(`${row.name}: ${row.latitude}, ${row.longitude}  (${results[0].display_name})`);
    } else {
      console.log(`${row.name}: NOT FOUND — fill by hand`);
    }
  } catch (e) {
    console.error(`${row.name}: lookup failed — ${e.message}`);
  }
  await sleep(1100); // Nominatim usage policy: max 1 req/sec
}

const header = Object.keys(rows[0]);
const csvEscape = v => /[",\n]/.test(v ?? '') ? `"${String(v).replace(/"/g, '""')}"` : (v ?? '');
const out = [header.join(',')]
  .concat(rows.map(r => header.map(h => csvEscape(r[h])).join(',')))
  .join('\n') + '\n';

const outPath = manifestPath.replace(/\.csv$/, '') + '.prefilled.csv';
fs.writeFileSync(outPath, out);
console.log(`\nWrote ${outPath} — review coordinates by hand before ingesting.`);
