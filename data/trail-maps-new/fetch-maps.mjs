#!/usr/bin/env node
// Download the hand-picked winter trail map for each of the 25 new resorts.
//
// Unlike scripts/skimap/harvest.mjs this does NOT search or guess: the exact
// skimap.org map IDs in picks.json were chosen by hand after reading each
// area page, so summer / bike / hiking / village / base / parking / master-plan
// maps are already excluded.
//
// It also handles PDFs, which harvest.mjs rejected outright — most current
// skimap.org uploads are PDFs, which is why several resorts previously failed
// with "no-image".
//
// Usage:
//   node fetch-maps.mjs                 # download primary picks
//   node fetch-maps.mjs --fallback foo  # use the fallback map for slug "foo"
//   node fetch-maps.mjs --only foo,bar  # only these slugs
//   node fetch-maps.mjs --force         # re-download even if present

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PICKS = JSON.parse(fs.readFileSync(path.join(HERE, process.env.PICKS || 'picks.json'), 'utf8'));
const RAW_DIR = path.join(HERE, 'raw');
const UA = 'resortle-map-fetch/1.0 (contact: afg53@cornell.edu)';

const arg = (flag) => {
  const i = process.argv.indexOf(flag);
  return i === -1 ? null : process.argv[i + 1];
};
const FORCE = process.argv.includes('--force');
const ONLY = arg('--only')?.split(',').map(s => s.trim()).filter(Boolean) ?? null;
const USE_FALLBACK = new Set((arg('--fallback') ?? '').split(',').map(s => s.trim()).filter(Boolean));

const sleep = ms => new Promise(r => setTimeout(r, ms));

function detectType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00)) return 'tif';
  if (buf.slice(0, 4).toString() === '%PDF') return 'pdf';
  if (buf.slice(0, 5).toString().toLowerCase().includes('<?xml')) return 'xml';
  return null;
}

fs.mkdirSync(RAW_DIR, { recursive: true });
const report = [];

for (const r of PICKS.resorts) {
  if (ONLY && !ONLY.includes(r.slug)) continue;

  const pick = USE_FALLBACK.has(r.slug) ? r.fallback : r.primary;
  const which = USE_FALLBACK.has(r.slug) ? 'fallback' : 'primary';

  const existing = fs.readdirSync(RAW_DIR).filter(f => f.startsWith(r.slug + '.'));
  if (existing.length && !FORCE) {
    console.log(`SKIP  ${r.name} — already have ${existing[0]}`);
    report.push({ slug: r.slug, status: 'skipped', file: existing[0] });
    continue;
  }

  const url = `https://skimap.org/skimaps/view/${pick.mapId}`;
  try {
    await sleep(1200);
    const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const type = detectType(buf);
    if (!type || type === 'xml') throw new Error(`unrecognised file type (${buf.length} bytes)`);
    if (buf.length < 40_000) throw new Error(`suspiciously small (${(buf.length / 1024).toFixed(0)} KB)`);

    const file = path.join(RAW_DIR, `${r.slug}.${type}`);
    for (const stale of existing) fs.unlinkSync(path.join(RAW_DIR, stale));
    fs.writeFileSync(file, buf);
    console.log(`OK    ${r.name} <- map ${pick.mapId} (${which}, ${(buf.length / 1048576).toFixed(1)} MB ${type})`);
    report.push({ slug: r.slug, status: 'ok', which, mapId: pick.mapId, type, bytes: buf.length, file: path.basename(file), finalUrl: res.url });
  } catch (e) {
    console.log(`FAIL  ${r.name} — ${e.message}   (retry: node fetch-maps.mjs --only ${r.slug} --fallback ${r.slug})`);
    report.push({ slug: r.slug, status: 'failed', which, mapId: pick.mapId, error: e.message });
  }
}

fs.writeFileSync(path.join(HERE, 'fetch-report.json'), JSON.stringify(report, null, 1));
const ok = report.filter(x => x.status === 'ok').length;
const skipped = report.filter(x => x.status === 'skipped').length;
const failed = report.filter(x => x.status === 'failed');
console.log(`\n${ok} downloaded, ${skipped} already present, ${failed.length} failed`);
if (failed.length) console.log(`Failed: ${failed.map(f => f.slug).join(', ')}`);
console.log(`Raw files -> ${RAW_DIR}`);
console.log(`Next: python3 prepare.py   (rasterises PDFs, normalises to JPEG)`);
