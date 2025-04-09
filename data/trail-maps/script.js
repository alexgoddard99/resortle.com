// Game state
let targetResort;
let attempts = [];
const MAX_ATTEMPTS = 6;
let gameOver = false;
let resortCodeMapping = {}; // New mapping of codes to resorts

// GA4 Tracking Functions
// Track when a game starts
function trackGameStart(targetResortName) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_start', {
      'target_resort': targetResortName
    });
  }
}

// Track when a guess is made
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

// Track when a game ends
function trackGameEnd(targetResortName, attemptsCount, isWin) {
  if (typeof gtag === 'function') {
    gtag('event', 'game_end', {
      'target_resort': targetResortName,
      'attempts_count': attemptsCount,
      'is_win': isWin
    });
  }
}

// Function to load resort data and code mapping
async function loadGameData() {
  console.log("Loading game data...");
  try {
    // Load the list of available resorts for guessing
    const availableResortsResponse = await fetch('available-resorts.json');
    if (!availableResortsResponse.ok) {
      throw new Error(`HTTP error! Status: ${availableResortsResponse.status}`);
    }
    const availableResortsData = await availableResortsResponse.json();
    window.availableResorts = availableResortsData.resorts;
    console.log(`Loaded ${window.availableResorts.length} available resorts for guessing`);
    
    // Load the list of resorts that can appear as targets
    const targetResortsResponse = await fetch('target-resorts.json');
    if (!targetResortsResponse.ok) {
      throw new Error(`HTTP error! Status: ${targetResortsResponse.status}`);
    }
    const targetResortsData = await targetResortsResponse.json();
    window.targetResorts = targetResortsData.resorts;
    console.log(`Loaded ${window.targetResorts.length} target resorts`);
    
    // Load resort code mapping
    const codeMapResponse = await fetch('resort-codes.json');
    if (!codeMapResponse.ok) {
      throw new Error(`HTTP error! Status: ${codeMapResponse.status}`);
    }
    const codeMapData = await codeMapResponse.json();
    resortCodeMapping = codeMapData.mapping;
    console.log(`Loaded ${Object.keys(resortCodeMapping).length} resort code mappings`);
    
    // Initialize the game with loaded data
    initGame();
  } catch (error) {
    console.error('Error loading game data:', error);
    console.log("Using fallback data");
    
    // Fallback to a few hardcoded resorts
    window.availableResorts = [
      {
        name: "Niseko",
        country_code: "JP",
        country: "JP",
        latitude: 42.8048,
        longitude: 140.6874,
        difficulty: "Medium",
        region: "Hokkaido"
      },
      {
        name: "Stowe",
        country_code: "US",
        country: "US",
        latitude: 44.5303,
        longitude: -72.7814,
        difficulty: "Medium",
        region: "Vermont"
      },
      // Add more for fallback
    ];
    
    window.targetResorts = [
      {
        id: 101,
        name: "Niseko",
        country_code: "JP",
        country: "JP",
        latitude: 42.8048,
        longitude: 140.6874,
        difficulty: "Medium",
        region: "Hokkaido",
        code: 1001 // Fallback code
      },
      {
        id: 15,
        name: "Stowe",
        country_code: "US",
        country: "US",
        latitude: 44.5303,
        longitude: -72.7814,
        difficulty: "Medium",
        region: "Vermont",
        code: 1002 // Fallback code
      }
    ];
    
    resortCodeMapping = {
      "1001": "Niseko",
      "1002": "Stowe"
    };
    
    initGame();
  }
}

// Initialize game
function initGame() {
  console.log("Initializing game...");
  
  // Select random resort from target resorts only
  targetResort = window.targetResorts[Math.floor(Math.random() * window.targetResorts.length)];
  console.log("Target resort code selected:", targetResort.code);
  
  // Track game start in GA4
  trackGameStart(targetResort.name);
  
  // Update image using the resort code instead of name
  document.getElementById('trail-map').src = `trail-maps/${targetResort.code}.jpeg`;
  console.log("Trail map updated using code:", targetResort.code);
  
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
  
  console.log("Game initialized successfully");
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

// Calculate distance between two coordinates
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

// Get direction between two coordinates, supporting 8 directions
function getDirection(lat1, lon1, lat2, lon2) {
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  
  // Determine if it's a cardinal or intercardinal direction
  const latAbs = Math.abs(dLat);
  const lonAbs = Math.abs(dLon);
  
  // Using slope to determine direction more accurately
  if (latAbs < 0.0001 && lonAbs < 0.0001) return 'North'; // Default if same point
  
  if (latAbs > lonAbs * 2) {
    // Primarily North-South
    return dLat > 0 ? 'North' : 'South';
  } else if (lonAbs > latAbs * 2) {
    // Primarily East-West
    return dLon > 0 ? 'East' : 'West';
  } else {
    // Diagonal directions
    if (dLat > 0 && dLon > 0) return 'Northeast';
    if (dLat > 0 && dLon < 0) return 'Northwest';
    if (dLat < 0 && dLon > 0) return 'Southeast';
    if (dLat < 0 && dLon < 0) return 'Southwest';
  }
  
  return 'North'; // Fallback
}

// Calculate similarity percentage
function calculateSimilarity(distance) {
  const maxDistance = 20000; // Maximum possible distance in km
  const similarity = Math.max(0, 100 - (distance / maxDistance) * 100);
  return Math.round(similarity);
}

// Check guess against target
function makeGuess() {
  if (gameOver) {
    return;
  }
  
  // Get input value
  const guessInput = document.getElementById('guess-input');
  const guessText = guessInput.value.trim();
  console.log("Guess attempt:", guessText);
  
  // Clear input
  guessInput.value = '';
  
  // Find matching resort from available resorts
  const guessedResort = window.availableResorts.find(r => 
    r.name.toLowerCase() === guessText.toLowerCase());
  
  // If no match found
  if (!guessedResort) {
    console.log("No matching resort found for:", guessText);
    alert('Resort not found. Please try again.');
    return;
  }
  
  console.log("Matched resort:", guessedResort.name);
  
  // Calculate result
  const distance = calculateDistance(
    guessedResort.latitude, guessedResort.longitude,
    targetResort.latitude, targetResort.longitude
  );
  
  const direction = getDirection(
    guessedResort.latitude, guessedResort.longitude,
    targetResort.latitude, targetResort.longitude
  );
  
  const similarity = calculateSimilarity(distance);
  
  console.log("Guess result:", {
    distance,
    direction,
    similarity,
    correct: guessedResort.name === targetResort.name
  });
  
  // Record attempt
  const attempt = {
    resort: guessedResort,
    distance,
    direction,
    similarity,
    correct: guessedResort.name === targetResort.name
  };
  
  attempts.push(attempt);
  
  // Track this guess in GA4
  trackGuess(
    guessedResort.name,
    attempts.length, // Current attempt number
    distance,
    attempt.correct
  );
  
  // Add to UI
  addGuessToUI(attempt, attempts.length - 1);
  
  // Update attempts left
  const attemptsLeft = document.getElementById('attempts-left');
  if (attemptsLeft) {
    attemptsLeft.textContent = `${MAX_ATTEMPTS - attempts.length} guesses remaining`;
  }
  
  // Check for game end
  if (attempt.correct || attempts.length >= MAX_ATTEMPTS) {
    endGame();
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
      <span class="external-link">↗</span>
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

// Function to get flag using flag-icon-css library
function getCountryFlag(countryCode) {
  if (!countryCode || countryCode.length !== 2) {
    return `<span class="flag-placeholder">${countryCode}</span>`;
  }
  return `<span class="flag-icon flag-icon-${countryCode.toLowerCase()}"></span>`;
}

// End game
function endGame() {
  gameOver = true;
  console.log("Game over. Target was:", targetResort.name);
  
  // Track game end in GA4
  const isWin = attempts.some(a => a.correct);
  trackGameEnd(
    targetResort.name,
    attempts.length,
    isWin
  );
  
  // Disable input
  const input = document.getElementById('guess-input');
  if (input) {
    input.disabled = true;
  }
  
  // Create game over message
  const gameOverElem = document.createElement('div');
  gameOverElem.id = 'game-over';
  gameOverElem.innerHTML = `
    <h3>Game Over!</h3>
    <p>The resort was: ${getCountryFlag(targetResort.country_code)} ${targetResort.name}</p>
    <p>You got it in ${attempts.length} ${attempts.length === 1 ? 'try' : 'tries'}!</p>
    <button onclick="initGame()">Play Again</button>
  `;
  
  // Add to document
  document.getElementById('game').appendChild(gameOverElem);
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
  
  // Create the game UI
  createGameUI();
  
  // Load resort data and code mapping
  loadGameData();
});