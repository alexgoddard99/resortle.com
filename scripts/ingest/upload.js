#!/usr/bin/env node
// Push data + map images to the production R2 bucket via wrangler.
// Local data/ is the source of truth; the three data JSONs are ALWAYS pushed
// together to avoid drift between them.
//
// Usage:
//   node upload.js --codes 1045,1046     # specific maps + all data JSONs
//   node upload.js --all-maps            # every numbered map + all data JSONs
//   node upload.js --data-only           # just the JSONs (e.g. after schedule regen)
//   node upload.js --maps-only --codes …  # maps without touching data JSONs

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ROOT, MAPS_DIR } from './lib.js';

const CF_DIR = path.join(ROOT, 'cloudflare');
const DATA_FILES = ['target-resorts.json', 'available-resorts.json', 'resort-codes.json', 'daily-schedule.json'];

// wrangler v3 writes to the real bucket by default and has no --remote flag;
// wrangler v4 requires --remote (default became the local simulator).
let remoteFlagSupported = null;

function put(bucketKey, filePath) {
  console.log(`  put ${bucketKey}`);
  const base = ['wrangler', 'r2', 'object', 'put', `resortphotos/${bucketKey}`, '--file', filePath];
  const run = args => execFileSync('npx', args, { cwd: CF_DIR, stdio: ['ignore', 'ignore', 'pipe'] });
  if (remoteFlagSupported !== false) {
    try {
      run([...base, '--remote']);
      remoteFlagSupported = true;
      return;
    } catch (e) {
      if (remoteFlagSupported === true || !String(e.stderr).includes('Unknown argument')) throw e;
      remoteFlagSupported = false;
    }
  }
  run(base);
}

export async function uploadResort(code) {
  console.log(`Uploading map + data for code ${code}:`);
  put(`${code}.jpeg`, path.join(MAPS_DIR, `${code}.jpeg`));
  uploadDataFiles();
}

export function uploadDataFiles() {
  console.log('Uploading data JSONs:');
  for (const f of DATA_FILES) {
    put(`data/${f}`, path.join(ROOT, 'data', f));
  }
}

// CLI entry
if (process.argv[1] && process.argv[1].endsWith('upload.js')) {
  const argv = process.argv.slice(2);
  const codesArg = argv.includes('--codes') ? argv[argv.indexOf('--codes') + 1] : null;
  const allMaps = argv.includes('--all-maps');
  const dataOnly = argv.includes('--data-only');
  const mapsOnly = argv.includes('--maps-only');

  let codes = [];
  if (allMaps) {
    codes = fs.readdirSync(MAPS_DIR)
      .filter(f => /^\d+\.jpeg$/.test(f))
      .map(f => f.replace('.jpeg', ''));
  } else if (codesArg) {
    codes = codesArg.split(',').map(s => s.trim()).filter(Boolean);
  }

  if (!dataOnly && codes.length === 0 && !mapsOnly) {
    console.error('Nothing to do. Pass --codes 1045,1046 | --all-maps | --data-only');
    process.exit(1);
  }

  if (codes.length) {
    console.log(`Uploading ${codes.length} map(s):`);
    for (const code of codes) {
      put(`${code}.jpeg`, path.join(MAPS_DIR, `${code}.jpeg`));
    }
  }
  if (!mapsOnly) {
    uploadDataFiles();
  }
  console.log('Done.');
}
