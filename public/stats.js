// Stats page: everything is computed from the finished-game results in
// localStorage (which firebase-sync.js merges with the signed-in user's cloud
// results — a pull triggers a reload, so this page updates itself after sync).

(function () {
  const RESULT_KEY_RE = /^resortle_result_(\d{4}-\d{2}-\d{2})_g(\d+)$/;

  // ---------- collect ----------
  const byDay = {}; // date -> [{game, won, attempts, name}]
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, X: 0 };
  let played = 0;
  let won = 0;

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const m = key && key.match(RESULT_KEY_RE);
    if (!m) continue;
    let r;
    try { r = JSON.parse(localStorage.getItem(key)); } catch (e) { continue; }
    const attempts = r.attempts || (r.guesses ? r.guesses.length : 0);
    (byDay[m[1]] = byDay[m[1]] || []).push({
      game: Number(m[2]),
      won: Boolean(r.won),
      attempts,
      name: r.targetResortName || '',
    });
    played++;
    if (r.won) {
      won++;
      dist[Math.min(Math.max(attempts, 1), 6)]++;
    } else {
      dist.X++;
    }
  }

  // ---------- streaks (UTC days) ----------
  function shiftDay(dateStr, delta) {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  const days = Object.keys(byDay).sort();
  let maxStreak = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = (prev && shiftDay(prev, 1) === d) ? run + 1 : 1;
    if (run > maxStreak) maxStreak = run;
    prev = d;
  }

  // Current streak counts back from today; a quiet today doesn't break it
  // (you can still play), it just doesn't count yet.
  const utcToday = new Date().toISOString().slice(0, 10);
  let cursor = byDay[utcToday] ? utcToday : shiftDay(utcToday, -1);
  let currentStreak = 0;
  while (byDay[cursor]) {
    currentStreak++;
    cursor = shiftDay(cursor, -1);
  }

  // ---------- render ----------
  if (played === 0) {
    document.getElementById('stats-empty').style.display = 'block';
    return;
  }
  document.getElementById('stats-body').style.display = 'block';

  document.getElementById('stat-streak').textContent = currentStreak;
  document.getElementById('stat-max-streak').textContent = maxStreak;
  document.getElementById('stat-played').textContent = played;
  document.getElementById('stat-winpct').textContent =
    `${Math.round((won / played) * 100)}%`;

  const distEl = document.getElementById('guess-dist');
  const maxCount = Math.max(1, ...Object.values(dist));
  for (const bucket of ['1', '2', '3', '4', '5', '6', 'X']) {
    const count = dist[bucket];
    const row = document.createElement('div');
    row.className = 'dist-row';
    // Zero rows keep a stub bar on the shared track so the chart stays aligned
    const pct = Math.max((count / maxCount) * 100, 9);
    const cls = count === 0 ? ' dist-bar-zero' : (bucket === 'X' ? ' dist-bar-loss' : '');
    row.innerHTML = `
      <div class="dist-bucket">${bucket}</div>
      <div class="dist-bar-track">
        <div class="dist-bar${cls}" style="width: ${count === 0 ? '32px' : pct + '%'}">${count}</div>
      </div>`;
    distEl.appendChild(row);
  }

  const dayList = document.getElementById('day-list');
  const newestFirst = [...days].reverse().slice(0, 60);
  for (const date of newestFirst) {
    const games = byDay[date].sort((a, b) => a.game - b.game);
    const label = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
    });
    const chips = games.map((g) => `
      <span class="day-chip ${g.won ? 'day-chip-win' : 'day-chip-loss'}"
            title="${g.name ? g.name.replace(/"/g, '&quot;') : ''}">
        G${g.game} ${g.won ? '✓' + g.attempts : '✗'}
      </span>`).join('');
    const row = document.createElement('div');
    row.className = 'day-row';
    row.innerHTML = `
      <div class="day-date">${label}${date === utcToday ? ' <span class="day-today">today</span>' : ''}</div>
      <div class="day-chips">${chips}</div>
      <div class="day-count">${games.length} game${games.length === 1 ? '' : 's'}</div>`;
    dayList.appendChild(row);
  }
})();
