import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const MAPS_DIR = path.join(DATA_DIR, 'trail-maps');
export const ORIGINALS_DIR = path.join(MAPS_DIR, 'originals');

const MAX_DIMENSION = 2200;
const JPEG_QUALITY = 78;

export function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
}

export function writeJsonAtomic(name, data) {
  const target = path.join(DATA_DIR, name);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, target);
}

// id and code are linked by the invariant code === 1000 + id, which the
// worker and data files rely on. Always assign both together.
export function assignIds(targets) {
  const nextId = Math.max(...targets.resorts.map(r => r.id)) + 1;
  return { id: nextId, code: 1000 + nextId };
}

export async function processImage(srcPath, code) {
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Image not found: ${srcPath}`);
  }
  fs.mkdirSync(ORIGINALS_DIR, { recursive: true });

  const ext = path.extname(srcPath).toLowerCase() || '.img';
  const originalDest = path.join(ORIGINALS_DIR, `${code}-original${ext}`);
  fs.copyFileSync(srcPath, originalDest);

  const outPath = path.join(MAPS_DIR, `${code}.jpeg`);
  const info = await sharp(srcPath)
    .rotate()
    .resize(MAX_DIMENSION, MAX_DIMENSION, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .toFile(outPath);

  return { outPath, originalDest, width: info.width, height: info.height, bytes: info.size };
}

export function validateRecord(rec, targets, available) {
  const errors = [];
  if (!rec.name || !rec.name.trim()) errors.push('name is required');
  const lat = parseFloat(rec.latitude);
  const lon = parseFloat(rec.longitude);
  if (isNaN(lat) || lat < -90 || lat > 90) errors.push(`bad latitude: ${rec.latitude}`);
  if (isNaN(lon) || lon < -180 || lon > 180) errors.push(`bad longitude: ${rec.longitude}`);
  if (!rec.country_code || rec.country_code.length !== 2) errors.push(`bad country_code: ${rec.country_code}`);
  if (rec.name && targets.resorts.some(r => r.name.toLowerCase() === rec.name.trim().toLowerCase())) {
    errors.push(`duplicate target resort name: ${rec.name}`);
  }
  return errors;
}

// Appends a resort to all three data files. Returns the full target record.
export function updateData(rec, { id, code }) {
  const targets = readJson('target-resorts.json');
  const available = readJson('available-resorts.json');
  const codes = readJson('resort-codes.json');

  const name = rec.name.trim();
  const record = {
    id,
    name,
    code,
    latitude: parseFloat(rec.latitude),
    longitude: parseFloat(rec.longitude),
    difficulty: rec.difficulty || 'Intermediate',
    region: rec.region || '',
    country_code: (rec.country_code || '').toUpperCase(),
    country: rec.country || '',
    vertical_drop_m: parseInt(rec.vertical_drop_m) || 0,
    num_runs: parseInt(rec.num_runs) || 0,
    description: rec.description || '',
    giveaway_names: (rec.extra_names || '')
      .split(';')
      .map(s => s.trim())
      .filter(Boolean)
  };

  targets.resorts.push(record);
  codes.mapping[String(code)] = name;
  if (!available.resorts.some(r => r.name.toLowerCase() === name.toLowerCase())) {
    available.resorts.push({
      name,
      latitude: record.latitude,
      longitude: record.longitude,
      difficulty: record.difficulty,
      region: record.region,
      country_code: record.country_code,
      country: record.country
    });
  }

  writeJsonAtomic('target-resorts.json', targets);
  writeJsonAtomic('available-resorts.json', available);
  writeJsonAtomic('resort-codes.json', codes);

  return record;
}
