// cloudflare/workers/api.js
import { Router } from 'itty-router';

const router = Router();

// ==================== HELPER FUNCTIONS ====================

function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return Math.round(R * c);
}

function getDirection(guessLat, guessLon, targetLat, targetLon) {
  const dLat = targetLat - guessLat;
  const dLon = targetLon - guessLon;
  
  let adjustedDLon = dLon;
  if (Math.abs(dLon) > 180) {
    adjustedDLon = dLon > 0 ? dLon - 360 : dLon + 360;
  }
  
  const latAbs = Math.abs(dLat);
  const lonAbs = Math.abs(adjustedDLon);
  
  if (latAbs < 0.0001 && lonAbs < 0.0001) return 'North';
  
  if (latAbs > lonAbs * 2) {
    return dLat > 0 ? 'North' : 'South';
  } else if (lonAbs > latAbs * 2) {
    return adjustedDLon > 0 ? 'East' : 'West';
  } else {
    if (dLat > 0 && adjustedDLon > 0) return 'Northeast';
    if (dLat > 0 && adjustedDLon < 0) return 'Northwest';
    if (dLat < 0 && adjustedDLon > 0) return 'Southeast';
    if (dLat < 0 && adjustedDLon < 0) return 'Southwest';
  }
  
  return 'North';
}

function calculateSimilarity(distance, isCorrect) {
  if (isCorrect) return 100;
  const maxDistance = 20000;
  const similarity = Math.max(0, 100 - (distance / maxDistance) * 100);
  return Math.min(99, Math.round(similarity));
}

// Returns the ordered list of today's target resorts (one per game).
// Schedule entries may be a scalar id (v1) or an array of ids (v2).
// Missing/short/invalid entries are filled from fallback_sequence using
// index (daysSinceEpoch + g*stride) % len, which for game 1 (g=0) is the
// original single-game formula — so deploying this never changes the
// puzzle existing players see mid-day.
function getDailyResorts(targetResorts, schedule, dateStr) {
  const today = dateStr || new Date().toISOString().split('T')[0];
  const gamesPerDay = Math.max(1, schedule.games_per_day || 1);
  const resorts = targetResorts.resorts;
  const seq = schedule.fallback_sequence || [];
  const daysSinceEpoch = Math.floor(new Date(today).getTime() / (1000 * 60 * 60 * 24));
  const stride = Math.max(1, Math.floor(seq.length / gamesPerDay));

  const ids = [];
  const rawScheduled = schedule.schedule[today];
  const scheduledIds = rawScheduled === undefined ? [] :
    (Array.isArray(rawScheduled) ? rawScheduled : [rawScheduled]);

  for (const id of scheduledIds) {
    if (ids.length >= gamesPerDay) break;
    if (!ids.includes(id) && resorts.some(r => r.id === id)) ids.push(id);
  }

  for (let g = 0; g < seq.length && ids.length < gamesPerDay; g++) {
    const id = seq[(daysSinceEpoch + g * stride) % seq.length];
    if (!ids.includes(id) && resorts.some(r => r.id === id)) ids.push(id);
  }

  // Last resort if the sequence is too small to fill every slot
  for (const r of resorts) {
    if (ids.length >= gamesPerDay) break;
    if (!ids.includes(r.id)) ids.push(r.id);
  }

  return ids.map(id => resorts.find(r => r.id === id));
}

// Difficulty label per game (e.g. Easy/Medium/Hard), or null. Only for dates
// on or after the schedule's tiered_from, and only when every game came
// straight from that date's entry (fallback fill-ins aren't tiered).
function getGameLabels(schedule, dateStr, dailyResorts) {
  const labels = schedule.game_labels;
  if (!Array.isArray(labels) || !schedule.tiered_from || dateStr < schedule.tiered_from) return null;
  const entry = schedule.schedule[dateStr];
  if (!Array.isArray(entry)) return null;
  const fromEntry = dailyResorts.every((r, i) => r && r.id === entry[i] && labels[i]);
  return fromEntry ? labels.slice(0, dailyResorts.length) : null;
}

// Helper to fetch JSON from R2. DATA_PREFIX lets the dev worker read a
// separate copy of the data files (dev-data/) from the same bucket;
// production has no DATA_PREFIX var and keeps reading data/.
async function getJsonFromR2(env, name) {
  const key = (env.DATA_PREFIX || 'data/') + name;
  const object = await env.TRAIL_MAPS.get(key);
  if (!object) {
    throw new Error(`File not found: ${key}`);
  }
  return JSON.parse(await object.text());
}

// ==================== CORS ====================

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders
    }
  });
}

// ==================== ROUTES ====================

// Handle CORS preflight
router.options('*', () => new Response(null, { headers: corsHeaders }));

// GET /api/available-resorts
router.get('/api/available-resorts', async (request, env) => {
  try {
    const data = await getJsonFromR2(env, 'available-resorts.json');
    return jsonResponse(data);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// GET /api/daily-target — legacy single-game endpoint; always game 1.
// Optional ?game=n returns another of today's games.
router.get('/api/daily-target', async (request, env) => {
  try {
    const targetResorts = await getJsonFromR2(env, 'target-resorts.json');
    const schedule = await getJsonFromR2(env, 'daily-schedule.json');

    const dailyResorts = getDailyResorts(targetResorts, schedule);
    const url = new URL(request.url);
    const gameNum = parseInt(url.searchParams.get('game')) || 1;
    const dailyResort = dailyResorts[gameNum - 1] || dailyResorts[0];

    return jsonResponse({
      id: dailyResort.id,
      code: dailyResort.code,
      date: new Date().toISOString().split('T')[0]
    });
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// How many past days stay playable in the archive
const ARCHIVE_DAYS = 3;

// GET /api/daily-targets — today's games, or a recent past day via
// ?date=YYYY-MM-DD. Only today and the last ARCHIVE_DAYS days are served,
// so future puzzles can never be fetched early.
router.get('/api/daily-targets', async (request, env) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const url = new URL(request.url);
    let date = url.searchParams.get('date') || today;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return jsonResponse({ error: 'Invalid date' }, 400);
    }
    const diffDays = (new Date(today).getTime() - new Date(date).getTime()) / 86400000;
    if (diffDays < 0 || diffDays > ARCHIVE_DAYS || Number.isNaN(diffDays)) {
      return jsonResponse({ error: 'Date out of range' }, 400);
    }

    const targetResorts = await getJsonFromR2(env, 'target-resorts.json');
    const schedule = await getJsonFromR2(env, 'daily-schedule.json');

    const dailyResorts = getDailyResorts(targetResorts, schedule, date);
    const labels = getGameLabels(schedule, date, dailyResorts);

    return jsonResponse({
      date,
      today,
      archiveDays: ARCHIVE_DAYS,
      gamesPerDay: dailyResorts.length,
      games: dailyResorts.map((r, i) => ({
        game: i + 1,
        id: r.id,
        code: r.code,
        ...(labels ? { label: labels[i] } : {})
      }))
    });
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// GET /api/today
router.get('/api/today', () => {
  return jsonResponse({
    date: new Date().toISOString().split('T')[0]
  });
});

// GET /api/resort-codes
router.get('/api/resort-codes', async (request, env) => {
  try {
    const data = await getJsonFromR2(env, 'resort-codes.json');
    return jsonResponse(data);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// POST /api/check-guess
router.post('/api/check-guess', async (request, env) => {
  try {
    const { guessedResortName, targetResortId } = await request.json();
    
    const availableResorts = await getJsonFromR2(env, 'available-resorts.json');
    const targetResorts = await getJsonFromR2(env, 'target-resorts.json');
    
    const guessedResort = availableResorts.resorts.find(
      r => r.name.toLowerCase() === guessedResortName.toLowerCase()
    );
    
    if (!guessedResort) {
      return jsonResponse({ error: 'Resort not found' }, 400);
    }
    
    const targetResort = targetResorts.resorts.find(r => r.id === targetResortId);
    if (!targetResort) {
      return jsonResponse({ error: 'Invalid target resort' }, 400);
    }
    
    const distance = calculateDistance(
      guessedResort.latitude, guessedResort.longitude,
      targetResort.latitude, targetResort.longitude
    );
    
    const direction = getDirection(
      guessedResort.latitude, guessedResort.longitude,
      targetResort.latitude, targetResort.longitude
    );
    
    const similarity = calculateSimilarity(distance, guessedResort.name === targetResort.name);
    
    const result = {
      resort: guessedResort,
      distance,
      direction,
      similarity,
      correct: guessedResort.name === targetResort.name
    };
    
    if (result.correct) {
      result.targetResortName = targetResort.name;
    }
    
    return jsonResponse(result);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// GET /api/reveal/:targetId
router.get('/api/reveal/:targetId', async (request, env) => {
  try {
    const targetId = parseInt(request.params.targetId);
    const targetResorts = await getJsonFromR2(env, 'target-resorts.json');
    
    const targetResort = targetResorts.resorts.find(r => r.id === targetId);
    
    if (!targetResort) {
      return jsonResponse({ error: 'Target resort not found' }, 404);
    }
    
    const response = {
      name: targetResort.name,
      country_code: targetResort.country_code
    };
    
    if (targetResort.description) {
      response.description = targetResort.description;
    }
    
    return jsonResponse(response);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// GET /api/resort-details
router.get('/api/resort-details', async (request, env) => {
  try {
    const url = new URL(request.url);
    const id = parseInt(url.searchParams.get('id'));
    
    if (!id) {
      return jsonResponse({ error: 'Resort ID is required' }, 400);
    }
    
    const targetResorts = await getJsonFromR2(env, 'target-resorts.json');
    const resort = targetResorts.resorts.find(r => r.id === id);
    
    if (!resort) {
      return jsonResponse({ error: 'Resort not found' }, 404);
    }
    
    return jsonResponse(resort);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
});

// GET /api/trail-maps/:code
router.get('/api/trail-maps/:code', async (request, env) => {
    try {
      const { code } = request.params;
      
      // Fetch  image from R2 root (no trail-maps/ prefix)
      const object = await env.TRAIL_MAPS.get(`${code}.jpeg`);
      
      if (!object) {
        return new Response('Image not found', { 
          status: 404,
          headers: corsHeaders
        });
      }
      
      return new Response(object.body, {
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=31536000, immutable',
          ...corsHeaders
        }
      });
    } catch (error) {
      return new Response('Error loading image', { 
        status: 500,
        headers: corsHeaders
      });
    }
  });

// 404 handler
router.all('*', () => jsonResponse({ error: 'Not Found' }, 404));

// ==================== MAIN EXPORT ====================

export default {
  async fetch(request, env, ctx) {
    return router.handle(request, env, ctx);
  }
};