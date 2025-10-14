// Game state
let targetResortId;
let targetResortCode;
let attempts = [];
const MAX_ATTEMPTS = 6;
let gameOver = false;
let todaysDate = '';
let hasPlayedToday = false;

// API URL - using relative path which works with Vercel
const API_BASE_URL = 'https://resortle-api.afg53.workers.dev/api';


// GA4 Tracking Functions
function trackGameStart(targetCode) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_start', {
      'target_code': targetCode
    });
  }
}

function trackGuess(guessedResortName, attemptNumber, distance, isCorrect) {
  if (typeof gtag === 'function') {
    gtag('event', 'make_guess', {
      'guessed_resort': guessedResortName,
      'attempt_number': attemptNumber,
      'distance': distance,
      'is_correct': isCorrect
    });
  }
}

function trackGameEnd(targetResortName, attemptsCount, isWin) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_end', {
      'target_resort': targetResortName,
      'attempts_count': attemptsCount,
      'is_win': isWin
    });
  }
}

function trackShare(shareMethod) {
  if (typeof gtag === 'function') {
    gtag('event', 'share_results', {
      'method': shareMethod,
      'attempts_count': attempts.length,
      'is_win': attempts.some(a => a.correct)
    });
  }
}

// Generate shareable text result
function generateShareText(targetResortName) {
  const isWin = attempts.some(a => a.correct);
  const attemptsCount = attempts.length;
  
  // Header
  let shareText = `Resortle ${todaysDate}\n`;
  shareText += isWin ? `${attemptsCount}/${MAX_ATTEMPTS}\n\n` : `X/${MAX_ATTEMPTS}\n\n`;
  
  // Generate emoji grid for each attempt
  attempts.forEach(attempt => {
    if (attempt.correct) {
      // Correct guess - all green
      shareText += '🟩🟩🟩🟩🟩\n';
    } else {
      // Generate based on similarity percentage
      const similarity = attempt.similarity;
      
      if (similarity >= 90) {
        shareText += '🟩🟩🟩🟩🟨\n';
      } else if (similarity >= 70) {
        shareText += '🟩🟩🟩🟨🟨\n';
      } else if (similarity >= 50) {
        shareText += '🟩🟩🟨🟨⬜\n';
      } else if (similarity >= 30) {
        shareText += '🟩🟨🟨⬜⬜\n';
      } else if (similarity >= 10) {
        shareText += '🟨🟨⬜⬜⬜\n';
      } else {
        shareText += '⬜⬜⬜⬜⬜\n';
      }
    }
  });
  
  // Add empty rows if didn't use all attempts
  const remainingAttempts = MAX_ATTEMPTS - attemptsCount;
  for (let i = 0; i < remainingAttempts; i++) {
    shareText += '⬜⬜⬜⬜⬜\n';
  }
  
  shareText += `\n${window.location.origin}`;
  
  return shareText;
}

// Copy share text to clipboard
async function copyShareText() {
  const targetResortName = attempts.find(a => a.correct)?.resort.name || 'Unknown';
  const shareText = generateShareText(targetResortName);
  
  try {
    await navigator.clipboard.writeText(shareText);
    
    // Update button to show success
    const shareBtn = document.getElementById('share-btn');
    const originalText = shareBtn.innerHTML;
    shareBtn.innerHTML = '✓ Copied!';
    shareBtn.style.backgroundColor = '#4caf50';
    
    setTimeout(() => {
      shareBtn.innerHTML = originalText;
      shareBtn.style.backgroundColor = '';
    }, 2000);
    
    // Track share in GA4
    trackShare('clipboard');
  } catch (err) {
    console.error('Failed to copy:', err);
    alert('Failed to copy to clipboard. Please try again.');
  }
}

// Native share (for mobile)
async function nativeShare() {
  const targetResortName = attempts.find(a => a.correct)?.resort.name || 'Unknown';
  const shareText = generateShareText(targetResortName);
  
  try {
    await navigator.share({
      title: 'Resortle Results',
      text: shareText
    });
    
    // Track share in GA4
    trackShare('native');
  } catch (err) {
    // User cancelled or share not supported
    console.log('Share cancelled or not supported:', err);
  }
}

// Function to load game data from backend
async function loadGameData() {
  console.log("Loading game data from server...");
  try {
    // Get today's date first
    const todayResponse = await fetch(`${API_BASE_URL}/today`);
    const todayData = await todayResponse.json();
    todaysDate = todayData.date;
    
    // Check if user has already played today
    const lastPlayedDate = localStorage.getItem('resortle_last_played');
    const gameResult = localStorage.getItem(`resortle_result_${todaysDate}`);
    
    hasPlayedToday = (lastPlayedDate === todaysDate);
    
    // Load available resorts and resort codes as before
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
    
    // Initialize game or show completed state
    if (hasPlayedToday && gameResult) {
      showCompletedGame(JSON.parse(gameResult));
    } else {
      initGame();
    }
  } catch (error) {
    console.error('Error loading game data:', error);
    alert('Failed to load game data. Please refresh the page.');
  }
}

// Initialize game by getting a random target resort from the backend
async function initGame() {
  console.log("Initializing daily game...");
  
  // Check if user has already played today
  if (hasPlayedToday) {
    showAlreadyPlayed();
    return;
  }
  
  try {
    // Show loader
    document.getElementById('map-container').classList.remove('loaded');
    
    // Get today's target resort
    const targetResponse = await fetch(`${API_BASE_URL}/daily-target`);
    if (!targetResponse.ok) {
      throw new Error(`HTTP error! Status: ${targetResponse.status}`);
    }
    
    const targetData = await targetResponse.json();
    targetResortId = targetData.id;
    targetResortCode = targetData.code;
    
    // Track game start in GA4
    trackGameStart(targetResortCode);
    
    const trailMapImg = document.getElementById('trail-map');
    trailMapImg.src = `${API_BASE_URL}/trail-maps/${targetResortCode}`;
    console.log("Trail map updated using code:", targetResortCode);
    
    trailMapImg.onload = function() {
      document.getElementById('map-container').classList.add('loaded');
    };
    
    setTimeout(() => {
      document.getElementById('map-container').classList.add('loaded');
    }, 5000);
    
    // Reset game state
    attempts = [];
    gameOver = false;
    
    // Update UI
    document.getElementById('guesses').innerHTML = '';
    
    // Create placeholder guess slots
    createPlaceholders();
    
    // Update attempts counter
    const attemptsCounter = document.getElementById('attempts-left');
    if (attemptsCounter) {
      attemptsCounter.textContent = `${MAX_ATTEMPTS} guesses remaining`;
    }
    
    // Clear any old game over message
    const oldGameOver = document.getElementById('game-over');
    if (oldGameOver) {
      oldGameOver.remove();
    }
    
    // Clear any already played messages
    const alreadyPlayedMsg = document.getElementById('already-played-message');
    if (alreadyPlayedMsg) {
      alreadyPlayedMsg.remove();
    }
    
    const previousResults = document.getElementById('previous-results');
    if (previousResults) {
      previousResults.remove();
    }
    
    // Enable input
    const input = document.getElementById('guess-input');
    if (input) {
      input.disabled = false;
      input.value = '';
      input.focus();
    }
    
    // Show the input field
    const guessForm = document.getElementById('guess-form');
    if (guessForm) {
      guessForm.style.display = 'flex';
    }
    
    console.log("Daily game initialized successfully");
  } catch (error) {
    document.getElementById('map-container').classList.add('loaded');
    console.error('Error initializing game:', error);
    alert('Failed to initialize game. Please refresh the page.');
  }
}

// Function to show when user has already played today
function showAlreadyPlayed() {
  const gameElement = document.getElementById('game');
  
  // Hide the input form and guesses
  const guessForm = document.getElementById('guess-form');
  if (guessForm) {
    guessForm.style.display = 'none';
  }
  
  // Create or update the already played message
  let alreadyPlayedDiv = document.getElementById('already-played-message');
  if (!alreadyPlayedDiv) {
    alreadyPlayedDiv = document.createElement('div');
    alreadyPlayedDiv.id = 'already-played-message';
    alreadyPlayedDiv.className = 'already-played-message';
    gameElement.appendChild(alreadyPlayedDiv);
  }
  
  alreadyPlayedDiv.innerHTML = `
    <h3>You've already played today's game!</h3>
    <p>Come back tomorrow for a new resort to guess.</p>
    <p>Next game in: <span id="countdown">${getTimeUntilNextGame()}</span></p>
  `;
  
  // Update countdown every minute
  const countdownInterval = setInterval(() => {
    const countdownElement = document.getElementById('countdown');
    if (countdownElement) {
      countdownElement.textContent = getTimeUntilNextGame();
    } else {
      clearInterval(countdownInterval);
    }
  }, 60000);
}

// Function to show completed game with previous results
function showCompletedGame(result) {
  console.log("Showing completed game:", result);
  
  // Get today's target resort data to show the map
  fetch(`${API_BASE_URL}/daily-target`)
    .then(response => response.json())
    .then(targetData => {
      targetResortCode = targetData.code;
      const trailMapImg = document.getElementById('trail-map');
      if (trailMapImg) {
        trailMapImg.src = `${API_BASE_URL}/trail-maps/${targetResortCode}`;
      }
    })
    .catch(error => console.error('Error loading target for completed game:', error));
  
  // First show that they already played
  showAlreadyPlayed();
  
  // Then add their previous game results
  const gameElement = document.getElementById('game');
  let resultsDiv = document.getElementById('previous-results');
  
  if (!resultsDiv) {
    resultsDiv = document.createElement('div');
    resultsDiv.id = 'previous-results';
    resultsDiv.className = 'previous-results';
    gameElement.appendChild(resultsDiv);
  }
  
  const winText = result.won ? 
    `You won in ${result.attempts} ${result.attempts === 1 ? 'try' : 'tries'}!` : 
    `You didn't guess it in ${result.attempts} tries.`;
  
  resultsDiv.innerHTML = `
    <h4>Today's Result:</h4>
    <p>${winText}</p>
  `;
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
  
  console.log("Created", MAX_ATTEMPTS, "placeholders");
}

// Check guess against target by sending to backend
async function makeGuess() {
  if (gameOver) {
    return;
  }
  
  // Get input value
  const guessInput = document.getElementById('guess-input');
  const guessText = guessInput.value.trim();
  console.log("Guess attempt:", guessText);
  
  if (guessText === '') {
    return;
  }
  
  // Clear input
  guessInput.value = '';
  
  try {
    // Send guess to backend for checking
    const response = await fetch(`${API_BASE_URL}/check-guess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        guessedResortName: guessText,
        targetResortId: targetResortId
      })
    });
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to check guess');
    }
    
    const result = await response.json();
    console.log("Guess result:", result);
    
    // Record attempt
    attempts.push(result);
    
    // Track this guess in GA4
    trackGuess(
      result.resort.name,
      attempts.length,
      result.distance,
      result.correct
    );
    
    // Add to UI
    addGuessToUI(result, attempts.length - 1);
    
    // Update attempts left
    const attemptsLeft = document.getElementById('attempts-left');
    if (attemptsLeft) {
      attemptsLeft.textContent = `${MAX_ATTEMPTS - attempts.length} guesses remaining`;
    }
    
    // Check for game end
    if (result.correct || attempts.length >= MAX_ATTEMPTS) {
      endGame(result.correct ? result.targetResortName : null);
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
function addGuessToUI(attempt, index) {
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
      <span class="distance">${attempt.correct ? '0' : attempt.distance} km</span>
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
  console.log("Added guess to UI for:", attempt.resort.name);
  
  setTimeout(() => {
    animateSimilarityGrid(guessItem, attempt.similarity);
  }, 100);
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

// Updated endGame function with share widget
async function endGame(correctResortName) {
  console.log("endGame called with resort name:", correctResortName);
  
  gameOver = true;
  
  // Save that user played today
  localStorage.setItem('resortle_last_played', todaysDate);
  
  // Save game result
  const gameResult = {
    date: todaysDate,
    attempts: attempts.length,
    won: Boolean(correctResortName),
    targetResortId: targetResortId
  };
  localStorage.setItem(`resortle_result_${todaysDate}`, JSON.stringify(gameResult));
  
  let targetResortName = correctResortName;
  let targetCountryCode = '';
  
  // If the game ended without a correct guess, fetch the target resort info
  if (!targetResortName) {
    try {
      const response = await fetch(`${API_BASE_URL}/reveal/${targetResortId}`);
      if (response.ok) {
        const data = await response.json();
        console.log("Reveal API response:", data);
        targetResortName = data.name;
        targetCountryCode = data.country_code;
        
        // Create game over message
        const gameOverElem = document.createElement('div');
        gameOverElem.id = 'game-over';
        
        let gameOverHTML = `
          <h3>Game Over!</h3>
          <p>The resort was: ${getCountryFlag(targetCountryCode)} ${targetResortName}</p>
          <p>You used all ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        `;
        
        // Add share widget
        gameOverHTML += createShareWidget();
        
        if (data.description) {
          gameOverHTML += `<a href="resort.html?id=${targetResortId}" class="resort-details-link">View Resort Details</a>`;
        }
        
        gameOverHTML += `<button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>`;
        gameOverElem.innerHTML = gameOverHTML;
        
        document.getElementById('game').appendChild(gameOverElem);
        
        // Attach event listeners to share buttons
        attachShareListeners();
      }
    } catch (error) {
      console.error('Error revealing target resort:', error);
    }
  } else {
    // Handle case where game ended with correct guess
    console.log("Win path triggered for resort:", targetResortName);
    try {
      const correctAttempt = attempts.find(a => a.correct);
      if (correctAttempt) {
        targetCountryCode = correctAttempt.resort.country_code;
      }
      
      const response = await fetch(`${API_BASE_URL}/resort-details?id=${targetResortId}`);
      
      if (response.ok) {
        const data = await response.json();
        
        const gameOverElem = document.createElement('div');
        gameOverElem.id = 'game-over';
        
        let gameOverHTML = `
          <h3>Congratulations!</h3>
          <p>The resort was: ${getCountryFlag(targetCountryCode)} ${targetResortName}</p>
          <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        `;
        
        // Add share widget
        gameOverHTML += createShareWidget();
        
        if (data.description) {
          gameOverHTML += `<a href="resort.html?id=${targetResortId}" class="resort-details-link">View Resort Details</a>`;
        }
        
        gameOverHTML += `<button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>`;
        gameOverElem.innerHTML = gameOverHTML;
        
        document.getElementById('game').appendChild(gameOverElem);
        
        // Attach event listeners to share buttons
        attachShareListeners();
      }
    } catch (error) {
      console.error('Error fetching resort details:', error);
      
      const gameOverElem = document.createElement('div');
      gameOverElem.id = 'game-over';
      gameOverElem.innerHTML = `
        <h3>Congratulations!</h3>
        <p>You guessed the resort: ${targetResortName}</p>
        <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        ${createShareWidget()}
        <button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>
      `;
      document.getElementById('game').appendChild(gameOverElem);
      attachShareListeners();
    }
  }
  
  // Track game end
  trackGameEnd(
    targetResortName,
    attempts.length,
    targetResortName === correctResortName
  );
  
  // Disable input
  const input = document.getElementById('guess-input');
  if (input) {
    input.disabled = true;
  }
  
  // Hide the guess form
  const guessForm = document.getElementById('guess-form');
  if (guessForm) {
    guessForm.style.display = 'none';
  }
  
  // Update the countdown on the button every minute
  const updateButtonCountdown = () => {
    const nextGameBtn = document.getElementById('next-game-btn');
    if (nextGameBtn) {
      nextGameBtn.textContent = `Next game in ${getTimeUntilNextGame()}`;
    }
  };
  
  setTimeout(updateButtonCountdown, 1000);
  setInterval(updateButtonCountdown, 60000);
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
  
  const filteredResorts = window.availableResorts.filter(resort => 
    resort.name.toLowerCase().includes(searchText)
  );
  
  dropdown.innerHTML = '';
  
  if (filteredResorts.length > 0) {
    filteredResorts.forEach(resort => {
      const option = document.createElement('div');
      option.className = 'dropdown-item';
      option.innerHTML = `
        ${getCountryFlag(resort.country_code)}
        <span>${resort.name}</span>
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
  loadGameData();
});