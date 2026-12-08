// Game state — one entry per daily game: {game, id, code, attempts: [], over, won, targetName, targetCountryCode}
let games = {};
let gamesPerDay = 1;
let currentGame = 1;
const MAX_ATTEMPTS = 6;
// todaysDate is the date whose puzzles are loaded (may be an archive day);
// realToday is the actual current UTC date.
let todaysDate = '';
let realToday = '';
let archiveDays = 3;
let staticDataLoaded = false;

// Archive page (index.html?archive=1): play the last archiveDays days
const ARCHIVE_MODE = new URLSearchParams(window.location.search).has('archive');

// Bump when served map images change (e.g. after name-scrubbing) — maps are
// cached immutable for a year, so this is the only way returning players get
// the new files.
const MAP_VERSION = 2;

// localhost -> local wrangler dev; resortle.com -> production API;
// anything else (Vercel preview deployments) -> staging API + staging data
const API_BASE_URL = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://localhost:8787/api'
  : ['www.resortle.com', 'resortle.com'].includes(window.location.hostname)
    ? 'https://resortle-api.afg53.workers.dev/api'
    : 'https://resortle-api-dev.afg53.workers.dev/api';

// ==================== localStorage keys ====================

function resultKey(gameNum) {
  return `resortle_result_${todaysDate}_g${gameNum}`;
}

function progressKey(gameNum) {
  return `resortle_progress_${todaysDate}_g${gameNum}`;
}

// Pre-multi-game clients stored a single result under resortle_result_<date>.
// Game 1's target is computed with the same formula as the old daily target,
// so that result maps directly onto game 1.
function migrateLegacyResult() {
  const legacy = localStorage.getItem(`resortle_result_${todaysDate}`);
  if (legacy && !localStorage.getItem(resultKey(1))) {
    try {
      const parsed = JSON.parse(legacy);
      parsed.game = 1;
      localStorage.setItem(resultKey(1), JSON.stringify(parsed));
    } catch (e) {
      console.error('Failed to migrate legacy result:', e);
    }
  }
}

// ==================== Distance units ====================

// Distances come back from the API in whole km; the player can flip the whole
// board to miles. Preference is per-browser and persists across days.
const UNITS_KEY = 'resortle_units';
let distanceUnit = localStorage.getItem(UNITS_KEY) === 'mi' ? 'mi' : 'km';

function formatDistance(km) {
  const value = Number(km) || 0;
  return distanceUnit === 'mi'
    ? `${Math.round(value * 0.621371)} mi`
    : `${value} km`;
}

// Re-label every distance already on the board (guesses keep their km in
// data-km so switching units never needs a re-fetch).
function refreshDistanceLabels() {
  document.querySelectorAll('.distance[data-km]').forEach(el => {
    el.textContent = formatDistance(el.dataset.km);
  });
}

function setDistanceUnit(unit) {
  distanceUnit = unit === 'mi' ? 'mi' : 'km';
  localStorage.setItem(UNITS_KEY, distanceUnit);
  document.querySelectorAll('#unit-toggle .unit-option').forEach(btn => {
    const active = btn.dataset.unit === distanceUnit;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  refreshDistanceLabels();
}

// ==================== GA4 Tracking ====================

function trackGameStart(targetCode, gameNum, difficulty) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_start', {
      'target_code': targetCode,
      'game_number': gameNum,
      'difficulty': difficulty || 'none'
    });
  }
}

function trackGuess(guessedResortName, attemptNumber, distance, isCorrect, gameNum) {
  if (typeof gtag === 'function') {
    gtag('event', 'make_guess', {
      'guessed_resort': guessedResortName,
      'attempt_number': attemptNumber,
      'distance': distance,
      'is_correct': isCorrect,
      'game_number': gameNum
    });
  }
}

function trackGameEnd(targetResortName, attemptsCount, isWin, gameNum, gamesCompletedToday, difficulty) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_end', {
      'target_resort': targetResortName,
      'attempts_count': attemptsCount,
      'is_win': isWin,
      'game_number': gameNum,
      'games_completed_today': gamesCompletedToday,
      'difficulty': difficulty || 'none'
    });
  }
}

// Fired once when the user's final game of the day ends
function trackAllGamesComplete() {
  if (typeof gtag === 'function') {
    const finished = Object.values(games);
    gtag('event', 'all_games_complete', {
      'games_per_day': gamesPerDay,
      'wins': finished.filter(g => g.won).length,
      'total_attempts': finished.reduce((sum, g) => sum + g.attempts.length, 0)
    });
  }
}

function trackShare(shareMethod, gameNum) {
  const game = games[gameNum];
  if (typeof gtag === 'function' && game) {
    gtag('event', 'share_results', {
      'method': shareMethod,
      'attempts_count': game.attempts.length,
      'is_win': game.won,
      'game_number': gameNum
    });
  }
}

// ==================== Difficulty (ski trail ratings) ====================

// Labels come from the API; anything unknown is ignored
const DIFFICULTY_SYMBOLS = { Easy: '🟢', Medium: '🟦', Hard: '◆' };

function difficultyOf(game) {
  return game && DIFFICULTY_SYMBOLS[game.label] ? game.label : null;
}

function difficultyBadge(label) {
  return `<span class="difficulty-badge difficulty-${label.toLowerCase()}">` +
    `<span class="trail-symbol" aria-hidden="true"></span>${label}</span>`;
}

// ==================== Share text ====================

function emojiRowFor(attempt) {
  if (attempt.correct) return '🟩🟩🟩🟩🟩\n';
  const similarity = attempt.similarity;
  if (similarity >= 90) return '🟩🟩🟩🟩🟨\n';
  if (similarity >= 70) return '🟩🟩🟩🟨🟨\n';
  if (similarity >= 50) return '🟩🟩🟨🟨⬜\n';
  if (similarity >= 30) return '🟩🟨🟨⬜⬜\n';
  if (similarity >= 10) return '🟨🟨⬜⬜⬜\n';
  return '⬜⬜⬜⬜⬜\n';
}

function emojiGridFor(game) {
  let grid = '';
  game.attempts.forEach(attempt => {
    grid += emojiRowFor(attempt);
  });
  for (let i = game.attempts.length; i < MAX_ATTEMPTS; i++) {
    grid += '⬜⬜⬜⬜⬜\n';
  }
  return grid;
}

function scoreFor(game) {
  return game.won ? `${game.attempts.length}/${MAX_ATTEMPTS}` : `X/${MAX_ATTEMPTS}`;
}

function generateShareText(gameNum) {
  const game = games[gameNum];
  let shareText = `Resortle ${todaysDate}`;
  const difficulty = difficultyOf(game);
  if (difficulty) {
    shareText += ` · ${DIFFICULTY_SYMBOLS[difficulty]} ${difficulty}`;
  } else if (gamesPerDay > 1) {
    shareText += ` · Game ${gameNum}`;
  }
  shareText += `\n${scoreFor(game)}\n\n`;
  shareText += emojiGridFor(game);
  shareText += `\n${window.location.origin}`;
  return shareText;
}

async function copyTextToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const originalText = btn.innerHTML;
      btn.innerHTML = '✓ Copied!';
      btn.style.backgroundColor = '#4caf50';
      setTimeout(() => {
        btn.innerHTML = originalText;
        btn.style.backgroundColor = '';
      }, 2000);
    }
    return true;
  } catch (err) {
    console.error('Failed to copy:', err);
    alert('Failed to copy to clipboard. Please try again.');
    return false;
  }
}

async function copyShareText() {
  const ok = await copyTextToClipboard(generateShareText(currentGame), document.getElementById('share-btn'));
  if (ok) trackShare('clipboard', currentGame);
}

async function nativeShare() {
  try {
    await navigator.share({
      title: 'Resortle Results',
      text: generateShareText(currentGame)
    });
    trackShare('native', currentGame);
  } catch (err) {
    console.log('Share cancelled or not supported:', err);
  }
}

// ==================== Loading game data ====================

async function loadGameData(dateStr) {
  console.log("Loading game data from server...", dateStr || 'today');
  try {
    // Fetch the requested day's games (falls back to the single-game
    // endpoint if the worker hasn't been updated yet)
    let dailyGames;
    const dateParam = dateStr ? `?date=${dateStr}` : '';
    const targetsResponse = await fetch(`${API_BASE_URL}/daily-targets${dateParam}`);
    if (targetsResponse.ok) {
      const data = await targetsResponse.json();
      todaysDate = data.date;
      realToday = data.today || data.date;
      if (data.archiveDays !== undefined) archiveDays = data.archiveDays;
      gamesPerDay = data.gamesPerDay;
      dailyGames = data.games;
    } else {
      const singleResponse = await fetch(`${API_BASE_URL}/daily-target`);
      if (!singleResponse.ok) {
        throw new Error(`HTTP error! Status: ${singleResponse.status}`);
      }
      const single = await singleResponse.json();
      todaysDate = single.date;
      realToday = single.date;
      gamesPerDay = 1;
      dailyGames = [{ game: 1, id: single.id, code: single.code }];
    }

    if (!staticDataLoaded) {
      const availableResortsResponse = await fetch(`${API_BASE_URL}/available-resorts`);
      if (!availableResortsResponse.ok) {
        throw new Error(`HTTP error! Status: ${availableResortsResponse.status}`);
      }
      const availableResortsData = await availableResortsResponse.json();
      window.availableResorts = availableResortsData.resorts;

      const codeMapResponse = await fetch(`${API_BASE_URL}/resort-codes`);
      if (!codeMapResponse.ok) {
        throw new Error(`HTTP error! Status: ${codeMapResponse.status}`);
      }
      const codeMapData = await codeMapResponse.json();
      window.resortCodeMapping = codeMapData.mapping;
      staticDataLoaded = true;
    }

    if (todaysDate === realToday) {
      migrateLegacyResult();
    }
    hydrateGames(dailyGames);
    renderDayTabs();

    // Open the first unfinished game, or the last game if everything is done
    const firstUnfinished = Object.values(games).find(g => !g.over);
    selectGame(firstUnfinished ? firstUnfinished.game : gamesPerDay);
  } catch (error) {
    console.error('Error loading game data:', error);
    alert('Failed to load game data. Please refresh the page.');
  }
}

// ==================== Day tabs (today + recent days) ====================

function shortDayLabel(dateStr) {
  return new Date(dateStr + 'T00:00:00Z')
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function pastDates() {
  const dates = [];
  for (let i = 1; i <= archiveDays; i++) {
    const d = new Date(realToday + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    dates.push(d.toISOString().split('T')[0]);
  }
  return dates;
}

function renderDayTabs() {
  const container = document.getElementById('day-tabs');
  if (!container || !realToday) return;

  // Day tabs only exist on the Archive page; the main page is today-only
  if (!ARCHIVE_MODE) {
    container.style.display = 'none';
    return;
  }
  container.style.display = 'flex';
  container.innerHTML = '';

  pastDates().forEach(date => {
    const tab = document.createElement('button');
    tab.className = 'day-tab';
    if (date === todaysDate) tab.classList.add('active');
    tab.textContent = shortDayLabel(date);
    tab.addEventListener('click', () => {
      if (date !== todaysDate) loadGameData(date);
    });
    container.appendChild(tab);
  });
}

function setupArchiveChrome() {
  if (!ARCHIVE_MODE) return;
  const title = document.getElementById('page-title');
  if (title) title.textContent = 'Resortle Archive';
  const subtitle = document.getElementById('archive-subtitle');
  if (subtitle) subtitle.style.display = 'block';
  const navPlay = document.getElementById('nav-play');
  const navArchive = document.getElementById('nav-archive');
  if (navPlay) navPlay.classList.remove('active');
  if (navArchive) navArchive.classList.add('active');
}

function hydrateGames(dailyGames) {
  games = {};
  dailyGames.forEach(g => {
    const state = {
      game: g.game,
      id: g.id,
      code: g.code,
      label: g.label || null,
      attempts: [],
      over: false,
      won: false,
      targetName: null,
      targetCountryCode: ''
    };

    let result = null;
    const savedResult = localStorage.getItem(resultKey(g.game));
    if (savedResult) {
      try {
        result = JSON.parse(savedResult);
      } catch (e) {
        console.error('Bad saved result for game', g.game, e);
      }
      // If a puzzle was swapped mid-day, a result for a different resort
      // doesn't count: let the player play the new one (it overwrites this)
      if (result && result.targetResortId && result.targetResortId !== g.id) {
        result = null;
      }
    }
    if (result) {
      state.over = true;
      state.won = Boolean(result.won);
      state.attempts = result.guesses || [];
      state.targetName = result.targetResortName || null;
      state.targetCountryCode = result.targetCountryCode || '';
    } else {
      const savedProgress = localStorage.getItem(progressKey(g.game));
      if (savedProgress) {
        try {
          const progress = JSON.parse(savedProgress);
          if (progress.targetResortId === g.id && Array.isArray(progress.attempts)) {
            state.attempts = progress.attempts;
          }
        } catch (e) {
          console.error('Bad saved progress for game', g.game, e);
        }
      }
    }

    games[g.game] = state;
  });
}

function allGamesComplete() {
  return Object.values(games).every(g => g.over);
}

// ==================== Puzzle indicator ====================

function renderGameTabs() {
  const indicator = document.getElementById('game-tabs');
  if (!indicator) return;

  if (gamesPerDay <= 1) {
    indicator.style.display = 'none';
    return;
  }

  indicator.style.display = 'block';
  const difficulty = difficultyOf(games[currentGame]);
  indicator.innerHTML = (difficulty ? difficultyBadge(difficulty) : '') +
    `<span class="game-indicator">Puzzle ${currentGame} of ${gamesPerDay}</span>`;
}

function selectGame(gameNum) {
  const game = games[gameNum];
  if (!game) return;
  currentGame = gameNum;

  // Swap the map
  const trailMapImg = document.getElementById('trail-map');
  const mapContainer = document.getElementById('map-container');
  const newSrc = `${API_BASE_URL}/trail-maps/${game.code}?v=${MAP_VERSION}`;
  if (trailMapImg.getAttribute('src') !== newSrc) {
    mapContainer.classList.remove('loaded');
    trailMapImg.src = newSrc;
    trailMapImg.onload = () => mapContainer.classList.add('loaded');
    setTimeout(() => mapContainer.classList.add('loaded'), 5000);
  }

  if (!game.over && game.attempts.length === 0 && !game.startTracked) {
    game.startTracked = true;
    trackGameStart(game.code, gameNum, difficultyOf(game));
  }

  // Rebuild guess list for this game
  createPlaceholders();
  game.attempts.forEach((attempt, index) => addGuessToUI(attempt, index, false));

  const attemptsLeft = document.getElementById('attempts-left');
  if (attemptsLeft) {
    attemptsLeft.textContent = `${MAX_ATTEMPTS - game.attempts.length} guesses remaining`;
    attemptsLeft.style.display = game.over ? 'none' : 'block';
  }

  clearEndPanels();

  const guessForm = document.getElementById('guess-form');
  const input = document.getElementById('guess-input');
  if (game.over) {
    if (guessForm) guessForm.style.display = 'none';
    showGameOverPanel(game);
  } else {
    if (guessForm) guessForm.style.display = 'flex';
    if (input) {
      input.disabled = false;
      input.value = '';
    }
  }

  renderGameTabs();
}

function clearEndPanels() {
  ['game-over', 'already-played-message', 'previous-results'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.remove();
  });
}

// ==================== Guessing ====================

async function makeGuess() {
  const game = games[currentGame];
  if (!game || game.over) {
    return;
  }

  const guessInput = document.getElementById('guess-input');
  const guessText = guessInput.value.trim();
  console.log("Guess attempt:", guessText);

  if (guessText === '') {
    return;
  }

  guessInput.value = '';

  try {
    const response = await fetch(`${API_BASE_URL}/check-guess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        guessedResortName: guessText,
        targetResortId: game.id
      })
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to check guess');
    }

    const result = await response.json();
    console.log("Guess result:", result);

    game.attempts.push(result);

    // Persist in-progress attempts so a refresh or tab switch doesn't lose them
    localStorage.setItem(progressKey(game.game), JSON.stringify({
      targetResortId: game.id,
      attempts: game.attempts
    }));

    trackGuess(
      result.resort.name,
      game.attempts.length,
      result.distance,
      result.correct,
      game.game
    );

    addGuessToUI(result, game.attempts.length - 1, true);

    const attemptsLeft = document.getElementById('attempts-left');
    if (attemptsLeft) {
      attemptsLeft.textContent = `${MAX_ATTEMPTS - game.attempts.length} guesses remaining`;
    }

    renderGameTabs();

    if (result.correct || game.attempts.length >= MAX_ATTEMPTS) {
      endGame(game, result.correct ? result.targetResortName : null);
    }

  } catch (error) {
    console.error('Error making guess:', error);
    if (error.message === 'Resort not found') {
      alert('Resort not found. Please try again.');
    } else {
      alert('Error checking guess. Please try again.');
    }
  }
}

// Add guess to UI
function addGuessToUI(attempt, index, animate = true) {
  const placeholder = document.querySelector(`.guess-placeholder[data-index="${index}"]`);

  if (!placeholder) {
    console.log("No placeholder found for index:", index);
    return;
  }

  const guessItem = document.createElement('div');
  guessItem.className = `guess-item ${attempt.correct ? 'correct' : ''}`;

  guessItem.innerHTML = `
    <div class="resort-name">
      ${getCountryFlag(attempt.resort.country_code)}
      <span>${attempt.resort.name}</span>
    </div>
    <div class="guess-info">
      <span class="distance" data-km="${attempt.correct ? 0 : attempt.distance}">${formatDistance(attempt.correct ? 0 : attempt.distance)}</span>
      <div class="direction">${getDirectionArrow(attempt.direction)}</div>
      <div class="similarity">
        <div class="similarity-grid">
          ${createSimilarityGrid(attempt.similarity)}
        </div>
        <span class="percentage">${attempt.similarity}%</span>
      </div>
    </div>
  `;

  placeholder.parentNode.replaceChild(guessItem, placeholder);

  if (animate) {
    setTimeout(() => {
      animateSimilarityGrid(guessItem, attempt.similarity);
    }, 100);
  } else {
    fillSimilarityGrid(guessItem, attempt.similarity);
  }
}

// Create placeholder slots for guesses
function createPlaceholders() {
  const guessesContainer = document.getElementById('guesses');
  guessesContainer.innerHTML = '';

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const placeholder = document.createElement('div');
    placeholder.className = 'guess-placeholder';
    placeholder.dataset.index = i;
    guessesContainer.appendChild(placeholder);
  }
}

// Create similarity grid
function createSimilarityGrid(similarity) {
  let html = '';
  for (let i = 0; i < 10; i++) {
    html += `<div class="grid-square" data-index="${i}"></div>`;
  }
  return html;
}

// Animate similarity grid
function animateSimilarityGrid(guessItem, similarity) {
  const filledSquares = Math.round((similarity / 100) * 10);
  const squares = guessItem.querySelectorAll('.grid-square');

  for (let i = 0; i < filledSquares; i++) {
    setTimeout(() => {
      squares[i].classList.add('filled');
    }, i * 200);
  }
}

// Fill similarity grid instantly (restoring saved guesses)
function fillSimilarityGrid(guessItem, similarity) {
  const filledSquares = Math.round((similarity / 100) * 10);
  const squares = guessItem.querySelectorAll('.grid-square');
  for (let i = 0; i < filledSquares; i++) {
    squares[i].classList.add('filled');
  }
}

// Get direction arrow with SVG icons
function getDirectionArrow(direction) {
  const arrows = {
    'North': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>',
    'South': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>',
    'East': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>',
    'West': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>',
    'Northeast': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg>',
    'Northwest': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="17" x2="7" y2="7"></line><polyline points="17 7 7 7 7 17"></polyline></svg>',
    'Southeast': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="7" x2="17" y2="17"></line><polyline points="17 7 17 17 7 17"></polyline></svg>',
    'Southwest': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="7" x2="7" y2="17"></line><polyline points="7 7 7 17 17 17"></polyline></svg>'
  };

  return arrows[direction] || '•';
}

// Function to get flag using Unicode emoji
function getCountryFlag(countryCode) {
  if (!countryCode || countryCode.length !== 2) {
    return `<span class="flag-placeholder">${countryCode}</span>`;
  }

  const flagEmoji = countryCode
    .toUpperCase()
    .split('')
    .map(char => String.fromCodePoint(char.charCodeAt(0) + 127397))
    .join('');

  return `<span class="flag-emoji">${flagEmoji}</span>`;
}

// ==================== Game end ====================

async function endGame(game, correctResortName) {
  console.log(`endGame for game ${game.game}, resort:`, correctResortName);

  game.over = true;
  game.won = Boolean(correctResortName);

  if (game.won) {
    game.targetName = correctResortName;
    const correctAttempt = game.attempts.find(a => a.correct);
    if (correctAttempt) {
      game.targetCountryCode = correctAttempt.resort.country_code;
    }
  } else {
    try {
      const response = await fetch(`${API_BASE_URL}/reveal/${game.id}`);
      if (response.ok) {
        const data = await response.json();
        game.targetName = data.name;
        game.targetCountryCode = data.country_code;
      }
    } catch (error) {
      console.error('Error revealing target resort:', error);
    }
  }

  // Persist the result (legacy-compatible shape plus full guesses for re-rendering)
  const finishedResult = {
    date: todaysDate,
    game: game.game,
    attempts: game.attempts.length,
    won: game.won,
    targetResortId: game.id,
    targetResortName: game.targetName,
    targetCountryCode: game.targetCountryCode,
    guesses: game.attempts,
    // Firestore rejects undefined fields, so only add it when there is one
    ...(difficultyOf(game) ? { difficulty: difficultyOf(game) } : {})
  };
  localStorage.setItem(resultKey(game.game), JSON.stringify(finishedResult));
  localStorage.removeItem(progressKey(game.game));
  // Mirror to the signed-in user's cloud results (no-op when signed out or
  // Firebase isn't configured)
  window.resortleCloud?.saveResult(todaysDate, game.game, finishedResult);

  if (allGamesComplete() && todaysDate === realToday) {
    // Kept for any stale-cached old frontend that still reads this key
    localStorage.setItem('resortle_last_played', todaysDate);
  }

  const gamesCompletedToday = Object.values(games).filter(g => g.over).length;
  trackGameEnd(game.targetName, game.attempts.length, game.won, game.game, gamesCompletedToday, difficultyOf(game));
  if (allGamesComplete()) {
    trackAllGamesComplete();
  }

  const input = document.getElementById('guess-input');
  if (input) {
    input.disabled = true;
  }
  const guessForm = document.getElementById('guess-form');
  if (guessForm) {
    guessForm.style.display = 'none';
  }
  const attemptsLeft = document.getElementById('attempts-left');
  if (attemptsLeft) {
    attemptsLeft.style.display = 'none';
  }

  renderGameTabs();
  showGameOverPanel(game);
}

async function showGameOverPanel(game) {
  // Migrated legacy results may lack the resort name — fetch it on demand
  if (!game.targetName) {
    try {
      const response = await fetch(`${API_BASE_URL}/reveal/${game.id}`);
      if (response.ok) {
        const data = await response.json();
        game.targetName = data.name;
        game.targetCountryCode = data.country_code;
      }
    } catch (error) {
      console.error('Error revealing target resort:', error);
    }
  }

  clearEndPanels();

  const gameOverElem = document.createElement('div');
  gameOverElem.id = 'game-over';

  const triesWord = game.attempts.length === 1 ? 'try' : 'tries';
  const resortLine = game.targetName
    ? `<p>The resort was: ${getCountryFlag(game.targetCountryCode)} ${game.targetName}</p>`
    : '';

  let gameOverHTML;
  if (game.won) {
    gameOverHTML = `
      <h3>Congratulations!</h3>
      ${resortLine}
      <p>You got it in ${game.attempts.length} ${triesWord}!</p>
    `;
  } else {
    gameOverHTML = `
      <h3>Game Over!</h3>
      ${resortLine}
      <p>You used all ${game.attempts.length} ${triesWord}!</p>
    `;
  }

  const nextGame = Object.values(games).find(g => !g.over);
  const isArchiveDay = todaysDate !== realToday;
  if (nextGame) {
    const nextDifficulty = difficultyOf(nextGame);
    gameOverHTML += `<button id="next-game-btn" class="next-game-button">Next Puzzle${nextDifficulty ? `: ${nextDifficulty}` : ''} →</button>`;
  } else if (isArchiveDay) {
    gameOverHTML += `
      <p class="all-done-line">That's all ${gamesPerDay} puzzles from ${shortDayLabel(todaysDate)}!</p>
      <button id="back-to-today-btn" class="next-game-button">Play today's puzzles →</button>
    `;
  } else if (gamesPerDay > 1) {
    gameOverHTML += `
      <p class="all-done-line">That's all ${gamesPerDay} games for today!</p>
      <p style="color: #666; font-size: 14px; margin: 10px 0;">Next games in <span id="countdown">${getTimeUntilNextGame()}</span></p>
    `;
  } else {
    gameOverHTML += `<p style="color: #666; font-size: 14px; margin: 10px 0;">Next game in <span id="countdown">${getTimeUntilNextGame()}</span></p>`;
  }

  gameOverHTML += createShareWidget();
  // Resort details live on powdermaps.com; resorts it doesn't have keep resort.html
  const pmSlug = window.POWDERMAPS_SLUGS?.[game.id];
  gameOverHTML += pmSlug
    ? `<a href="https://www.powdermaps.com/resort/${pmSlug}" target="_blank" rel="noopener" class="resort-details-link" id="resort-details-link">View Resort Details</a>`
    : `<a href="resort.html?id=${game.id}" class="resort-details-link" id="resort-details-link">View Resort Details</a>`;

  gameOverElem.innerHTML = gameOverHTML;
  document.getElementById('game').appendChild(gameOverElem);

  attachShareListeners();
  document.getElementById('resort-details-link')?.addEventListener('click', () => {
    if (typeof gtag === 'function') {
      gtag('event', 'resort_details_click', { destination: pmSlug ? 'powdermaps' : 'resortle', game_number: game.game });
    }
  });

  const nextBtn = document.getElementById('next-game-btn');
  if (nextBtn && nextGame) {
    nextBtn.addEventListener('click', () => selectGame(nextGame.game));
  }

  const backBtn = document.getElementById('back-to-today-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      if (ARCHIVE_MODE) {
        window.location.href = 'index.html';
      } else {
        loadGameData();
      }
    });
  }

  if (!nextGame && !isArchiveDay) {
    startCountdownTimer();
  }
}

function startCountdownTimer() {
  const countdownInterval = setInterval(() => {
    const countdownElement = document.getElementById('countdown');
    if (countdownElement) {
      countdownElement.textContent = getTimeUntilNextGame();
    } else {
      clearInterval(countdownInterval);
    }
  }, 60000);
}

// Function to calculate time until next game (midnight UTC)
function getTimeUntilNextGame() {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  tomorrow.setUTCHours(0, 0, 0, 0);

  const msUntilTomorrow = tomorrow.getTime() - now.getTime();
  const hoursUntil = Math.floor(msUntilTomorrow / (1000 * 60 * 60));
  const minutesUntil = Math.floor((msUntilTomorrow % (1000 * 60 * 60)) / (1000 * 60));

  return `${hoursUntil}h ${minutesUntil}m`;
}

// Create share widget HTML
function createShareWidget() {
  const hasNativeShare = navigator.share !== undefined;

  return `
    <div class="share-widget">
      <button id="share-btn" class="share-button">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path>
          <polyline points="16 6 12 2 8 6"></polyline>
          <line x1="12" y1="2" x2="12" y2="15"></line>
        </svg>
        Copy Results
      </button>
      ${hasNativeShare ? `
      <button id="native-share-btn" class="share-button">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="18" cy="5" r="3"></circle>
          <circle cx="6" cy="12" r="3"></circle>
          <circle cx="18" cy="19" r="3"></circle>
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
        </svg>
        Share
      </button>
      ` : ''}
    </div>
  `;
}

// Attach event listeners to share buttons
function attachShareListeners() {
  const shareBtn = document.getElementById('share-btn');
  if (shareBtn) {
    shareBtn.addEventListener('click', copyShareText);
  }

  const nativeShareBtn = document.getElementById('native-share-btn');
  if (nativeShareBtn) {
    nativeShareBtn.addEventListener('click', nativeShare);
  }
}

// ==================== Input / dropdown / page setup ====================

// Show dropdown options based on input
function updateDropdown() {
  const input = document.getElementById('guess-input');
  const dropdown = document.getElementById('resort-dropdown');

  const searchText = input.value.trim().toLowerCase();

  if (searchText.length === 0) {
    dropdown.innerHTML = '';
    dropdown.style.display = 'none';
    return;
  }

  // Match by resort name first; also match state/province or country so
  // typing e.g. "Colorado" or "Switzerland" lists everything there.
  const nameMatches = [];
  const placeMatches = [];
  for (const resort of window.availableResorts) {
    if (resort.name.toLowerCase().includes(searchText)) {
      nameMatches.push(resort);
    } else if ((resort.region || '').toLowerCase().includes(searchText) ||
               (resort.country || '').toLowerCase().includes(searchText)) {
      placeMatches.push(resort);
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  const filteredResorts = [...nameMatches.sort(byName), ...placeMatches.sort(byName)].slice(0, 50);

  dropdown.innerHTML = '';

  if (filteredResorts.length > 0) {
    filteredResorts.forEach(resort => {
      const option = document.createElement('div');
      option.className = 'dropdown-item';
      // US resorts are best known by state; everywhere else, by country
      const place = resort.country_code === 'US'
        ? (resort.region || 'United States')
        : (resort.country || resort.region || '');
      option.innerHTML = `
        ${getCountryFlag(resort.country_code)}
        <span>${resort.name}</span>
        <span class="dropdown-place">${place}</span>
      `;

      option.addEventListener('click', () => {
        input.value = resort.name;
        dropdown.innerHTML = '';
        dropdown.style.display = 'none';
      });

      dropdown.appendChild(option);
    });
    dropdown.style.display = 'block';
  } else {
    dropdown.style.display = 'none';
  }
}

// Function to create initial game UI
function createGameUI() {
  console.log("Creating game UI...");

  const searchContainer = document.createElement('div');
  searchContainer.className = 'search-container';
  searchContainer.innerHTML = `
    <input type="text" id="guess-input" placeholder="Pick a ski resort">
    <div id="resort-dropdown" class="dropdown"></div>
  `;

  const guessForm = document.createElement('div');
  guessForm.id = 'guess-form';
  guessForm.appendChild(searchContainer);

  const guessButton = document.createElement('button');
  guessButton.textContent = 'Guess';
  guessButton.onclick = makeGuess;
  guessForm.appendChild(guessButton);

  const gameElement = document.getElementById('game');
  const guessesElement = document.getElementById('guesses');

  if (gameElement && guessesElement) {
    gameElement.insertBefore(guessForm, guessesElement);
    const tipRow = document.createElement('div');
    tipRow.id = 'tip-row';
    tipRow.innerHTML = `
      <div id="search-tip">Tip: type a country or state — like “Switzerland” or “Colorado” — to see every resort there.</div>
      <div id="unit-toggle" role="group" aria-label="Distance units">
        <button type="button" class="unit-option" data-unit="km">km</button>
        <button type="button" class="unit-option" data-unit="mi">mi</button>
      </div>
    `;
    gameElement.insertBefore(tipRow, guessesElement);

    tipRow.querySelectorAll('.unit-option').forEach(btn => {
      btn.addEventListener('click', () => setDistanceUnit(btn.dataset.unit));
    });
    setDistanceUnit(distanceUnit);
  } else {
    console.error("Required elements not found");
  }

  if (!document.getElementById('attempts-left')) {
    const attemptsLeft = document.createElement('div');
    attemptsLeft.id = 'attempts-left';
    attemptsLeft.textContent = `${MAX_ATTEMPTS} guesses remaining`;
    gameElement.appendChild(attemptsLeft);
  }

  const input = document.getElementById('guess-input');

  if (input) {
    input.addEventListener('input', updateDropdown);

    input.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        makeGuess();
      }
    });
  }

  document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('resort-dropdown');
    if (dropdown && e.target.id !== 'guess-input' && !e.target.classList.contains('dropdown-item')) {
      dropdown.style.display = 'none';
    }
  });

  console.log("Game UI created");
}

// Document ready function
document.addEventListener('DOMContentLoaded', function() {
  console.log("DOM fully loaded");

  const loaderContainer = document.querySelector('.loader-container');
  if (loaderContainer && !document.querySelector('.loading-text')) {
    loaderContainer.style.flexDirection = 'column';

    const loadingText = document.createElement('div');
    loadingText.className = 'loading-text';
    loadingText.textContent = 'Loading...';
    loadingText.style.cssText = `
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif;
      color: #4A90E2;
      font-size: 18px;
      font-weight: 600;
      text-align: center;
      margin-top: 20px;
      opacity: 1;
      transition: opacity 0.3s ease;
    `;
    loaderContainer.appendChild(loadingText);
  }

  const trailMap = document.getElementById('trail-map');
  if (trailMap) {
    trailMap.addEventListener('load', function() {
      const container = document.getElementById('map-container');
      container.classList.add('loaded');
      const loadingText = document.querySelector('.loading-text');
      if (loadingText) {
        loadingText.style.opacity = '0';
      }
    });

    setTimeout(() => {
      const container = document.getElementById('map-container');
      container.classList.add('loaded');
      const loadingText = document.querySelector('.loading-text');
      if (loadingText) {
        loadingText.style.opacity = '0';
      }
    }, 5000);
  }

  createGameUI();
  setupArchiveChrome();

  if (ARCHIVE_MODE) {
    // Land on yesterday's puzzles
    fetch(`${API_BASE_URL}/today`)
      .then(r => r.json())
      .then(t => {
        realToday = t.date;
        loadGameData(pastDates()[0]);
      })
      .catch(() => loadGameData());
  } else {
    loadGameData();
  }
});
