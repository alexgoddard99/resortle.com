#!/usr/bin/env node
// Batch-ingest resorts from a CSV manifest (see manifest.example.csv).
// Validates every row before touching anything; all-or-nothing on validation.
//
// Usage: node batch-ingest.js manifest.csv [--dry-run] [--upload]

import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { readJson, assignIds, validateRecord, processImage, updateData } from './lib.js';
import { uploadResort, uploadDataFiles } from './upload.js';

const argv = process.argv.slice(2);
const manifestPath = argv.find(a => !a.startsWith('--'));
const DRY_RUN = argv.includes('--dry-run');
const UPLOAD = argv.includes('--upload');

if (!manifestPath || !fs.existsSync(manifestPath)) {
  console.error('Usage: node batch-ingest.js manifest.csv [--dry-run] [--upload]');
  process.exit(1);
}

const rows = parse(fs.readFileSync(manifestPath, 'utf8'), {
  columns: true,
  skip_empty_lines: true,
  trim: true
});

console.log(`Manifest: ${rows.length} row(s)`);

// ---- Validate everything first ----
const targets = readJson('target-resorts.json');
const available = readJson('available-resorts.json');
const seenNames = new Set();
let hasErrors = false;

rows.forEach((row, i) => {
  const errors = validateRecord(row, targets, available);
  const imgPath = path.resolve(path.dirname(manifestPath), row.image_path || '');
  if (!row.image_path || !fs.existsSync(imgPath)) {
    errors.push(`image not found: ${row.image_path}`);
  }
  const nameKey = (row.name || '').toLowerCase();
  if (seenNames.has(nameKey)) {
    errors.push(`duplicate name within manifest: ${row.name}`);
  }
  seenNames.add(nameKey);
  if (errors.length) {
    hasErrors = true;
    console.error(`Row ${i + 1} (${row.name || '?'}):`);
    errors.forEach(e => console.error('  -', e));
  }
});

if (hasErrors) {
  console.error('\nValidation failed — nothing ingested.');
  process.exit(1);
}
console.log('All rows valid.');

if (DRY_RUN) {
  const { id } = assignIds(targets);
  rows.forEach((row, i) => {
    console.log(`[dry-run] ${row.name} -> id ${id + i}, code ${1000 + id + i}`);
  });
  process.exit(0);
}

// ---- Ingest ----
const report = [];
for (const row of rows) {
  // Re-read targets each iteration so ids advance
  const currentTargets = readJson('target-resorts.json');
  const { id, code } = assignIds(currentTargets);
  const imgPath = path.resolve(path.dirname(manifestPath), row.image_path);

  const img = await processImage(imgPath, code);
  const record = updateData(row, { id, code });
  console.log(`Ingested ${record.name}: id ${id}, code ${code}, ${img.width}x${img.height}, ${(img.bytes / 1024).toFixed(0)} KB`);
  report.push({ name: record.name, id, code, image: `${code}.jpeg`, bytes: img.bytes });

  if (UPLOAD) {
    await uploadResort(code);
  }
}

if (UPLOAD && rows.length) {
  uploadDataFiles();
}

const reportPath = manifestPath.replace(/\.csv$/, '') + '.report.json';
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(`\nDone. Report: ${reportPath}`);
console.log('Reminder: rerun scripts/generate-schedule.mjs so new resorts enter rotation, then push the schedule.');
