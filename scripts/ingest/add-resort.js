#!/usr/bin/env node
// Add a single resort + trail map.
//
// Usage:
//   node add-resort.js --image path/to/map.png --name "Alta" --lat 40.588 --lon -111.638 \
//     --region "Utah" --country "United States" --country-code US \
//     [--difficulty Advanced] [--vertical 620] [--runs 116] \
//     [--extra-names "Little Cottonwood;Alf's Lodge"] [--description "..."] \
//     [--dry-run] [--upload]

import { readJson, assignIds, validateRecord, processImage, updateData } from './lib.js';
import { uploadResort } from './upload.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        args[key] = argv[++i];
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

const rec = {
  name: args.name,
  latitude: args.lat,
  longitude: args.lon,
  region: args.region,
  country: args.country,
  country_code: args['country-code'],
  difficulty: args.difficulty,
  vertical_drop_m: args.vertical,
  num_runs: args.runs,
  extra_names: args['extra-names'],
  description: args.description
};

const targets = readJson('target-resorts.json');
const available = readJson('available-resorts.json');

const errors = validateRecord(rec, targets, available);
if (!args.image) errors.push('--image is required');
if (errors.length) {
  console.error('Validation failed:');
  errors.forEach(e => console.error('  -', e));
  process.exit(1);
}

const { id, code } = assignIds(targets);
console.log(`Assigning id ${id}, code ${code} to "${rec.name}"`);

if (args['dry-run']) {
  console.log('[dry-run] Would process image:', args.image);
  console.log('[dry-run] Would append to target-resorts.json, available-resorts.json, resort-codes.json');
  process.exit(0);
}

const img = await processImage(args.image, code);
console.log(`Image written: ${img.outPath} (${img.width}x${img.height}, ${(img.bytes / 1024).toFixed(0)} KB)`);
console.log(`Original preserved: ${img.originalDest}`);

const record = updateData(rec, { id, code });
console.log(`Data files updated for ${record.name} (id ${record.id})`);

if (args.upload) {
  await uploadResort(code);
} else {
  console.log('Not uploaded. Run with --upload, or later: node upload.js --codes ' + code);
}
console.log('Reminder: rerun scripts/generate-schedule.mjs so the new resort enters rotation.');
