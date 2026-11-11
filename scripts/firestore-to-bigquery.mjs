#!/usr/bin/env node
// Snapshot the Firestore "(default)" database of a Firebase project into BigQuery.
//
//   users/{uid}                -> <project>.<dataset>.users
//   users/{uid}/results/{id}   -> <project>.<dataset>.results
//   users/{uid}/trailguessr/{id} -> <project>.<dataset>.trailguessr
//
// Every row keeps the full document as a JSON column (`data`) plus a few
// promoted columns for convenient filtering. Each run fully replaces all
// tables, so re-run it whenever you want a fresh snapshot:
//
//   node scripts/firestore-to-bigquery.mjs
//   node scripts/firestore-to-bigquery.mjs --project resortle-2aceb --dataset firestore
//   node scripts/firestore-to-bigquery.mjs --dry-run      # write NDJSON only, no bq load
//
// Auth: reuses your `gcloud auth login` session (no service-account key, no npm deps).
// Requires: gcloud + bq CLIs, and the dataset to already exist (bq mk --location=US --dataset <project>:<dataset>).

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}
const PROJECT = arg('project', 'resortle-2aceb');
const DATASET = arg('dataset', 'firestore');
const OUT = arg('out', join(tmpdir(), `firestore-bq-${Date.now()}`));
const DRY_RUN = process.argv.includes('--dry-run');
const PAGE = 1000;

const token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

async function runQuery(structuredQuery) {
  const res = await fetch(`${BASE}:runQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
  return (await res.json()).filter((r) => r.document).map((r) => r.document);
}

// Pull every document of a collection (or collection group) in __name__ order, PAGE at a time.
async function fetchAll(collectionId, allDescendants) {
  const docs = [];
  let cursor = null;
  for (;;) {
    const q = {
      from: [{ collectionId, allDescendants }],
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: PAGE,
    };
    if (cursor) q.startAt = { values: [{ referenceValue: cursor }], before: false };
    const batch = await runQuery(q);
    docs.push(...batch);
    if (batch.length < PAGE) return docs;
    cursor = batch[batch.length - 1].name;
  }
}

// Firestore REST value -> plain JSON
function fromValue(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('mapValue' in v) return fromFields(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  if ('bytesValue' in v) return v.bytesValue;
  return null;
}
const fromFields = (fields = {}) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromValue(v)]));
const relPath = (name) => name.split('/documents/')[1];
const orNull = (x) => (x === undefined ? null : x);

const snapshotTime = new Date().toISOString();

const TABLES = {
  users: {
    schema: [
      { name: 'uid', type: 'STRING' },
      { name: 'display_name', type: 'STRING' },
      { name: 'email', type: 'STRING' },
      { name: 'last_seen', type: 'TIMESTAMP' },
      { name: 'data', type: 'JSON', description: 'Full Firestore document' },
      { name: 'doc_path', type: 'STRING' },
      { name: 'create_time', type: 'TIMESTAMP' },
      { name: 'update_time', type: 'TIMESTAMP' },
      { name: 'snapshot_time', type: 'TIMESTAMP' },
    ],
    row(doc) {
      const f = fromFields(doc.fields);
      const path = relPath(doc.name);
      return {
        uid: path.split('/')[1],
        display_name: orNull(f.displayName),
        email: orNull(f.email),
        last_seen: orNull(f.lastSeen),
        data: f,
        doc_path: path,
        create_time: doc.createTime,
        update_time: doc.updateTime,
        snapshot_time: snapshotTime,
      };
    },
  },
  results: {
    schema: [
      { name: 'uid', type: 'STRING' },
      { name: 'result_id', type: 'STRING', description: '{date}_g{game}' },
      { name: 'date', type: 'DATE' },
      { name: 'game', type: 'INT64' },
      { name: 'attempts', type: 'INT64' },
      { name: 'won', type: 'BOOL' },
      { name: 'target_resort_id', type: 'INT64' },
      { name: 'target_resort_name', type: 'STRING' },
      { name: 'target_country_code', type: 'STRING' },
      { name: 'synced_at', type: 'TIMESTAMP' },
      { name: 'guesses', type: 'JSON', description: 'Array of guess objects' },
      { name: 'data', type: 'JSON', description: 'Full Firestore document' },
      { name: 'doc_path', type: 'STRING' },
      { name: 'create_time', type: 'TIMESTAMP' },
      { name: 'update_time', type: 'TIMESTAMP' },
      { name: 'snapshot_time', type: 'TIMESTAMP' },
    ],
    row(doc) {
      const f = fromFields(doc.fields);
      const path = relPath(doc.name);
      const [, uid, , resultId] = path.split('/');
      return {
        uid,
        result_id: resultId,
        date: /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : null,
        game: orNull(f.game),
        attempts: orNull(f.attempts),
        won: orNull(f.won),
        target_resort_id: orNull(f.targetResortId),
        target_resort_name: orNull(f.targetResortName),
        target_country_code: orNull(f.targetCountryCode),
        synced_at: orNull(f.syncedAt),
        guesses: orNull(f.guesses),
        data: f,
        doc_path: path,
        create_time: doc.createTime,
        update_time: doc.updateTime,
        snapshot_time: snapshotTime,
      };
    },
  },
  trailguessr: {
    schema: [
      { name: 'uid', type: 'STRING' },
      { name: 'result_id', type: 'STRING', description: '{date} for daily, p_{epoch ms} for practice' },
      { name: 'mode', type: 'STRING', description: 'daily or practice' },
      { name: 'date', type: 'DATE', description: "Player's local date" },
      { name: 'total', type: 'INT64', description: 'Score out of 25,000' },
      { name: 'synced_at', type: 'TIMESTAMP' },
      { name: 'rounds', type: 'JSON', description: 'Array of {pts, km, n (trail), c (country), at, atn}' },
      { name: 'data', type: 'JSON', description: 'Full Firestore document' },
      { name: 'doc_path', type: 'STRING' },
      { name: 'create_time', type: 'TIMESTAMP' },
      { name: 'update_time', type: 'TIMESTAMP' },
      { name: 'snapshot_time', type: 'TIMESTAMP' },
    ],
    row(doc) {
      const f = fromFields(doc.fields);
      const path = relPath(doc.name);
      const [, uid, , resultId] = path.split('/');
      return {
        uid,
        result_id: resultId,
        mode: orNull(f.mode),
        date: /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : null,
        total: orNull(f.total),
        synced_at: orNull(f.syncedAt),
        rounds: orNull(f.rounds),
        data: f,
        doc_path: path,
        create_time: doc.createTime,
        update_time: doc.updateTime,
        snapshot_time: snapshotTime,
      };
    },
  },
};

mkdirSync(OUT, { recursive: true });
const [userDocs, resultDocs, tgDocs] = await Promise.all([
  fetchAll('users', false), fetchAll('results', true), fetchAll('trailguessr', true),
]);
console.log(`fetched ${userDocs.length} users, ${resultDocs.length} results, ${tgDocs.length} trailguessr games from ${PROJECT}`);
const DOCS = { users: userDocs, results: resultDocs, trailguessr: tgDocs };

for (const [table, { schema, row }] of Object.entries(TABLES)) {
  const docs = DOCS[table];
  const dataPath = join(OUT, `${table}.ndjson`);
  const schemaPath = join(OUT, `${table}.schema.json`);
  writeFileSync(dataPath, docs.map((d) => JSON.stringify(row(d))).join('\n') + '\n');
  writeFileSync(schemaPath, JSON.stringify(schema, null, 2));
  if (DRY_RUN) { console.log(`wrote ${dataPath}`); continue; }
  execFileSync('bq', [
    `--project_id=${PROJECT}`, 'load', '--replace', '--source_format=NEWLINE_DELIMITED_JSON',
    `--schema=${schemaPath}`, `${PROJECT}:${DATASET}.${table}`, dataPath,
  ], { stdio: 'inherit' });
  console.log(`loaded ${docs.length} rows into ${PROJECT}.${DATASET}.${table}`);
}
