#!/usr/bin/env node
// Re-pick a different map for an already-ingested resort when the newest
// skimap.org upload turned out to be promo/planning art rather than the
// actual trail map.
//
// Usage: node scripts/skimap/refetch-map.mjs <code> [--skip 1]
//   --skip N  skip the first N usable images (0 = same as harvest pick)
//
// Overwrites data/skimap/<slug>.<ext>, data/trail-maps/<code>.jpeg and the
// original copy, deletes the code's scrub sidecar (so scrub.py re-OCRs).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { processImage } from '../ingest/lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = path.join(ROOT, 'data', 'skimap');
const STATE_PATH = path.join(OUT_DIR, 'harvest-state.json');
const UA = 'resortle-map-harvest/1.0 (contact: afg53@cornell.edu)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const code = process.argv[2];
const skip = parseInt(process.argv[process.argv.indexOf('--skip') + 1]) || 0;
if (!code) { console.error('usage: refetch-map.mjs <code> [--skip N]'); process.exit(1); }

const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
const targets = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'target-resorts.json'), 'utf8'));
const resort = targets.resorts.find(r => String(r.code) === String(code));
if (!resort) { console.error(`code ${code} not in target-resorts.json`); process.exit(1); }

const slug = Object.keys(state.done).find(s => state.done[s].name === resort.name);
const entry = state.done[slug];
if (!entry) { console.error(`no harvest entry for ${resort.name}`); process.exit(1); }

function detectType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if ((buf[0] === 0x49 && buf[1] === 0x49) || (buf[0] === 0x4d && buf[1] === 0x4d)) return 'tif';
  if (buf.slice(0, 4).toString() === '%PDF') return 'pdf';
  return null;
}

const html = await (await fetch(`https://skimap.org/skiareas/view/${entry.areaId}`, { headers: { 'User-Agent': UA } })).text();
const mapIds = [...new Set([...html.matchAll(/\/skimaps\/view\/(\d+)/g)].map(m => m[1]))];
console.log(`${resort.name} (area ${entry.areaId}): ${mapIds.length} maps, skipping first ${skip} usable`);

let usable = 0;
for (const mapId of mapIds) {
  await sleep(1200);
  const res = await fetch(`https://skimap.org/skimaps/view/${mapId}`, { headers: { 'User-Agent': UA } });
  if (!res.ok) continue;
  const buf = Buffer.from(await res.arrayBuffer());
  const type = detectType(buf);
  if (!type || type === 'pdf' || buf.length < 15_000) continue;
  if (usable++ < skip) { console.log(`  skipping usable map ${mapId} (${type})`); continue; }

  const file = path.join(OUT_DIR, `${slug}.${type}`);
  for (const ext of ['jpg', 'png', 'webp', 'tif']) {
    const old = path.join(OUT_DIR, `${slug}.${ext}`);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  fs.writeFileSync(file, buf);
  const img = await processImage(file, code);
  const sidecar = path.join(ROOT, 'data', 'trail-maps', 'sidecars', `${code}.scrub.json`);
  if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  // The pristine copy must match the new pick; processImage wrote originals/<code>-original.<ext>,
  // but scrub reads originals/<code>-original.jpeg — remove any stale jpeg copy of the OLD map.
  const staleJpeg = path.join(ROOT, 'data', 'trail-maps', 'originals', `${code}-original.jpeg`);
  if (fs.existsSync(staleJpeg) && path.extname(file) !== '.jpeg') fs.unlinkSync(staleJpeg);
  entry.mapId = mapId; entry.file = path.basename(file); entry.bytes = buf.length;
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  console.log(`  replaced with map ${mapId}: ${img.width}x${img.height}, ${(img.bytes / 1024).toFixed(0)} KB -> ${code}.jpeg`);
  console.log(`  now rerun: scrub.py --codes ${code} --apply`);
  process.exit(0);
}
console.error('no replacement found');
process.exit(1);
