#!/usr/bin/env node
// Harvest the latest trail map for popular ski areas from skimap.org.
//
// For each curated candidate (scripts/skimap/candidates.mjs):
//   1. search skimap.org, pick the area whose name+country match (most maps wins)
//   2. fetch the area page, take its newest map (first in the list)
//   3. download the original file into data/skimap/ (skip PDFs, try next map)
//   4. refine curated lat/lon against OSM Nominatim (country-validated)
// Emits data/skimap/manifest.csv for scripts/ingest/batch-ingest.js and
// data/skimap/harvest-state.json for resumability.
//
// Usage: node scripts/skimap/harvest.mjs [--limit 50]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CANDIDATES } from './candidates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = path.join(ROOT, 'data', 'skimap');
const STATE_PATH = path.join(OUT_DIR, 'harvest-state.json');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.csv');

const LIMIT = parseInt(process.argv[process.argv.indexOf('--limit') + 1]) || 50;
const RETRY_FAILED = process.argv.includes('--retry-failed');
const UA = 'resortle-map-harvest/1.0 (contact: afg53@cornell.edu)';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function slugify(name) {
  return name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function detectType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00)) return 'tif';
  if (buf.slice(0, 4).toString() === '%PDF') return 'pdf';
  return null;
}

async function get(url, asBuffer = false) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return asBuffer ? Buffer.from(await res.arrayBuffer()) : await res.text();
}

function stripTags(s) {
  return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim();
}

function normalizeName(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\bmount\b/g, 'mt').replace(/[^a-z0-9]+/g, ' ').trim();
}

async function searchAreas(query, cand) {
  const html = await get(`https://skimap.org/search/results?query=${encodeURIComponent(query)}`);
  const results = [];
  for (const m of html.matchAll(/<a[^>]*href="(?:https:\/\/skimap\.org)?\/skiareas\/view\/(\d+)"[^>]*>(.*?)<\/a>/gs)) {
    const text = stripTags(m[2]);
    if (!text || text.includes('Abandoned')) continue;
    const maps = parseInt((text.match(/(\d+)\s+ski maps?/) || [])[1] || '0');
    if (maps === 0) continue;
    if (!text.includes(cand.country)) continue;
    const norm = normalizeName(text);
    if (!norm.includes(normalizeName(cand.search)) && !norm.includes(normalizeName(cand.name))) continue;
    results.push({ id: m[1], text, maps });
  }
  results.sort((a, b) => b.maps - a.maps);
  return results;
}

async function findArea(cand) {
  let results = await searchAreas(cand.search, cand);
  if (!results.length) {
    // Retry with punctuation stripped and shortest distinctive word set
    await sleep(1200);
    results = await searchAreas(normalizeName(cand.search), cand);
  }
  return results[0] || null;
}

async function downloadNewestMap(areaId, slug) {
  const html = await get(`https://skimap.org/skiareas/view/${areaId}`);
  const mapIds = [...new Set([...html.matchAll(/\/skimaps\/view\/(\d+)/g)].map(m => m[1]))];
  for (const mapId of mapIds.slice(0, 12)) {
    await sleep(1200);
    let buf;
    try {
      buf = await get(`https://skimap.org/skimaps/view/${mapId}`, true);
    } catch (e) {
      console.log(`      map ${mapId}: fetch failed (${e.message})`);
      continue;
    }
    const type = detectType(buf);
    if (!type || type === 'pdf' || buf.length < 15_000) {
      console.log(`      map ${mapId}: rejected (${type || 'unknown type'}, ${(buf.length / 1024).toFixed(0)} KB)`);
      continue;
    }
    const file = path.join(OUT_DIR, `${slug}.${type}`);
    fs.writeFileSync(file, buf);
    return { mapId, file, bytes: buf.length, type };
  }
  return null;
}

async function refineLatLon(cand) {
  try {
    const q = encodeURIComponent(`${cand.name} ski`);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=3&addressdetails=1`,
      { headers: { 'User-Agent': UA } });
    const hits = await res.json();
    for (const h of hits) {
      const lat = parseFloat(h.lat), lon = parseFloat(h.lon);
      const ccMatch = (h.address?.country_code || '').toUpperCase() === cand.cc;
      if (ccMatch && Math.abs(lat - cand.lat) < 0.6 && Math.abs(lon - cand.lon) < 0.6) {
        return { lat, lon, source: 'nominatim' };
      }
    }
  } catch (e) { /* fall through to curated */ }
  return { lat: cand.lat, lon: cand.lon, source: 'curated' };
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const state = fs.existsSync(STATE_PATH) ? JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) : { done: {}, failed: {} };
if (RETRY_FAILED) state.failed = {};

let successes = Object.keys(state.done).length;
for (const cand of CANDIDATES) {
  if (successes >= LIMIT) break;
  const slug = slugify(cand.name);
  if (state.done[slug]) { continue; }
  if (state.failed[slug]) { continue; }

  try {
    await sleep(1200);
    const area = await findArea(cand);
    if (!area) {
      console.log(`MISS  ${cand.name} — no matching area with maps`);
      state.failed[slug] = 'no-match';
      continue;
    }
    await sleep(1200);
    const dl = await downloadNewestMap(area.id, slug);
    if (!dl) {
      console.log(`MISS  ${cand.name} — no usable image (area ${area.id})`);
      state.failed[slug] = 'no-image';
      continue;
    }
    await sleep(1100);
    const geo = await refineLatLon(cand);
    state.done[slug] = {
      name: cand.name, areaId: area.id, areaText: area.text, mapId: dl.mapId,
      file: path.basename(dl.file), bytes: dl.bytes,
      lat: geo.lat, lon: geo.lon, geoSource: geo.source,
      region: cand.region, country: cand.country, cc: cand.cc,
      difficulty: cand.difficulty, vertical: cand.vertical, runs: cand.runs,
      extra: cand.extra, desc: cand.desc
    };
    successes++;
    console.log(`OK    ${cand.name} <- area ${area.id} map ${dl.mapId} (${(dl.bytes / 1024 / 1024).toFixed(1)} MB ${dl.type}, geo:${geo.source}) [${successes}/${LIMIT}]`);
  } catch (e) {
    console.log(`ERR   ${cand.name} — ${e.message}`);
    state.failed[slug] = e.message;
  } finally {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  }
}

// Emit manifest.csv for batch-ingest (image paths relative to the manifest)
const esc = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');
const header = 'image_path,name,latitude,longitude,region,country,country_code,difficulty,vertical_drop_m,num_runs,extra_names,description';
const rows = Object.values(state.done).map(d =>
  [d.file, d.name, d.lat, d.lon, d.region, d.country, d.cc, d.difficulty, d.vertical, d.runs, d.extra, d.desc].map(esc).join(','));
fs.writeFileSync(MANIFEST_PATH, header + '\n' + rows.join('\n') + '\n');

console.log(`\n${successes} maps harvested -> ${OUT_DIR}`);
console.log(`Manifest: ${MANIFEST_PATH}`);
const failed = Object.entries(state.failed);
if (failed.length) console.log(`Failed: ${failed.map(([s, r]) => `${s}(${r})`).join(', ')}`);
