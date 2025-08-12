// Game state
let targetResortId;
let targetResortCode;
let attempts = [];
const MAX_ATTEMPTS = 6;
let gameOver = false;
let todaysDate = '';
let hasPlayedToday = false;

// API URL - using relative path which works with Vercel
const API_BASE_URL = '/api';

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
    
    // Get today's target resort (changed from random-target to daily-target)
    const targetResponse = await fetch(`${API_BASE_URL}/daily-target`);
    if (!targetResponse.ok) {
      throw new Error(`HTTP error! Status: ${targetResponse.status}`);
    }
    
    const targetData = await targetResponse.json();
    targetResortId = targetData.id;
    targetResortCode = targetData.code;
    
    // Track game start in GA4
    trackGameStart(targetResortCode);
    
    // Rest of your existing initGame code stays the same...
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
  }, 60000); // Update every minute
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
      attempts.length, // Current attempt number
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
  // Get the placeholder at this index
  const placeholder = document.querySelector(`.guess-placeholder[data-index="${index}"]`);
  
  if (!placeholder) {
    console.log("No placeholder found for index:", index);
    return;
  }
  
  // Create guess item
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
  
  // Replace placeholder with guess
  placeholder.parentNode.replaceChild(guessItem, placeholder);
  console.log("Added guess to UI for:", attempt.resort.name);
  
  // Animate similarity grid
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

// Get direction arrow with SVG icons for better cross-browser compatibility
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
  
  // Convert country code to regional indicator symbols (emoji flags)
  // Each letter is converted to a Regional Indicator Symbol Letter
  const flagEmoji = countryCode
    .toUpperCase()
    .split('')
    .map(char => String.fromCodePoint(char.charCodeAt(0) + 127397))
    .join('');
  
  return `<span class="flag-emoji">${flagEmoji}</span>`;
}

// Updated endGame function with daily game logic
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
          <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        `;
        
        // Only add the link if description exists and is not null
        if (data.description) {
          console.log("Description found in loss path:", data.description);
          gameOverHTML += `<a href="resort.html?id=${targetResortId}" class="resort-details-link">View Resort Details</a>`;
        } else {
          console.log("No description found in loss path");
        }
        
        // Changed button text and functionality for daily game
        gameOverHTML += `<button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>`;
        gameOverElem.innerHTML = gameOverHTML;
        
        document.getElementById('game').appendChild(gameOverElem);
      }
    } catch (error) {
      console.error('Error revealing target resort:', error);
    }
  } else {
    // Handle case where game ended with correct guess
    console.log("Win path triggered for resort:", targetResortName);
    try {
      // Find the correct attempt to get country code
      const correctAttempt = attempts.find(a => a.correct);
      if (correctAttempt) {
        targetCountryCode = correctAttempt.resort.country_code;
      }
      
      // Get full resort data including description
      console.log("Fetching details from:", `${API_BASE_URL}/resort-details?id=${targetResortId}`);
      const response = await fetch(`${API_BASE_URL}/resort-details?id=${targetResortId}`);
      
      console.log("Resort details response status:", response.status);
      
      if (response.ok) {
        const data = await response.json();
        console.log("Full API response data:", data);
        console.log("Description field exists:", Boolean(data.description));
        console.log("Description value:", data.description);
        
        // Create game over message
        const gameOverElem = document.createElement('div');
        gameOverElem.id = 'game-over';
        
        let gameOverHTML = `
          <h3>Congratulations!</h3>
          <p>The resort was: ${getCountryFlag(targetCountryCode)} ${targetResortName}</p>
          <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        `;
        
        // Only add the link if description exists and is not null
        if (data.description) {
          console.log("Adding resort details link");
          gameOverHTML += `<a href="resort.html?id=${targetResortId}" class="resort-details-link">View Resort Details</a>`;
        } else {
          console.log("Not adding resort details link - no description found");
        }
        
        // Changed button text and functionality for daily game
        gameOverHTML += `<button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>`;
        gameOverElem.innerHTML = gameOverHTML;
        
        document.getElementById('game').appendChild(gameOverElem);
        console.log("Game over element added to DOM");
      }
    } catch (error) {
      console.error('Error fetching resort details:', error);
      
      // Fallback if the API call fails
      const gameOverElem = document.createElement('div');
      gameOverElem.id = 'game-over';
      gameOverElem.innerHTML = `
        <h3>Congratulations!</h3>
        <p>You guessed the resort: ${targetResortName}</p>
        <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
        <button id="next-game-btn" disabled style="opacity: 0.5;">Next game in ${getTimeUntilNextGame()}</button>
      `;
      document.getElementById('game').appendChild(gameOverElem);
    }
  }
  
  // Track game end
  trackGameEnd(
    targetResortName,
    attempts.length,
    targetResortName === correctResortName // isWin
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
  
  // Update immediately and then every minute
  setTimeout(updateButtonCountdown, 1000);
  setInterval(updateButtonCountdown, 60000);
}

// Show dropdown options based on input
function updateDropdown() {
  const input = document.getElementById('guess-input');
  const dropdown = document.getElementById('resort-dropdown');
  
  const searchText = input.value.trim().toLowerCase();
  
  // Hide dropdown if input is empty
  if (searchText.length === 0) {
    dropdown.innerHTML = '';
    dropdown.style.display = 'none';
    return;
  }
  
  // Filter available resorts based on input
  const filteredResorts = window.availableResorts.filter(resort => 
    resort.name.toLowerCase().includes(searchText)
  );
  
  // Build dropdown options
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
  
  // Create the search container and input
  const searchContainer = document.createElement('div');
  searchContainer.className = 'search-container';
  searchContainer.innerHTML = `
    <input type="text" id="guess-input" placeholder="Pick a ski resort">
    <div id="resort-dropdown" class="dropdown"></div>
  `;
  
  // Create the form
  const guessForm = document.createElement('div');
  guessForm.id = 'guess-form';
  guessForm.appendChild(searchContainer);
  
  // Create the button
  const guessButton = document.createElement('button');
  guessButton.textContent = 'Guess';
  guessButton.onclick = makeGuess;
  guessForm.appendChild(guessButton);
  
  // Insert form before guesses
  const gameElement = document.getElementById('game');
  const guessesElement = document.getElementById('guesses');
  
  if (gameElement && guessesElement) {
    gameElement.insertBefore(guessForm, guessesElement);
  } else {
    console.error("Required elements not found");
  }
  
  // Add attempts counter if not exists
  if (!document.getElementById('attempts-left')) {
    const attemptsLeft = document.createElement('div');
    attemptsLeft.id = 'attempts-left';
    attemptsLeft.textContent = `${MAX_ATTEMPTS} guesses remaining`;
    gameElement.appendChild(attemptsLeft);
  }
  
  // Set up event listeners for the dropdown
  const input = document.getElementById('guess-input');
  
  if (input) {
    // Setup input event listener
    input.addEventListener('input', updateDropdown);
    
    // Handle Enter key
    input.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        makeGuess();
      }
    });
  }
  
  // Hide dropdown when clicking outside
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
  
  // Add loading text to loader container (where the snowflake is)
  const loaderContainer = document.querySelector('.loader-container');
  if (loaderContainer && !document.querySelector('.loading-text')) {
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
      width: 100%;
      display: block;
    `;
    loaderContainer.appendChild(loadingText);
    
    // Only add flex styling if it doesn't already exist, and preserve existing styles
    const currentDisplay = getComputedStyle(loaderContainer).display;
    if (currentDisplay === 'block' || currentDisplay === 'static') {
      loaderContainer.style.display = 'flex';
      loaderContainer.style.flexDirection = 'column';
      loaderContainer.style.alignItems = 'center';
      loaderContainer.style.justifyContent = 'center';
    }
  }
  
  // Also hide loader when trail map image loads on initial page load
  const trailMap = document.getElementById('trail-map');
  if (trailMap) {
    trailMap.addEventListener('load', function() {
      const container = document.getElementById('map-container');
      container.classList.add('loaded');
      // Hide loading text
      const loadingText = document.querySelector('.loading-text');
      if (loadingText) {
        loadingText.style.opacity = '0';
      }
    });
    
    // Fallback timeout for initial load
    setTimeout(() => {
      const container = document.getElementById('map-container');
      container.classList.add('loaded');
      const loadingText = document.querySelector('.loading-text');
      if (loadingText) {
        loadingText.style.opacity = '0';
      }
    }, 5000);
  }
  
  // Create the game UI
  createGameUI();
  
  // Load resort data from the backend
  loadGameData();
});