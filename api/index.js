// api/index.js - Serverless API handler for Vercel
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

// Create Express server
const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Helper function to get absolute path to data files
const getDataPath = (filename) => path.join(process.cwd(), 'data', filename);

// Load resort data
const targetResortsData = JSON.parse(fs.readFileSync(getDataPath('target-resorts.json'), 'utf8'));
const availableResortsData = JSON.parse(fs.readFileSync(getDataPath('available-resorts.json'), 'utf8'));
const resortCodesData = JSON.parse(fs.readFileSync(getDataPath('resort-codes.json'), 'utf8'));

// API endpoint to get available resorts for guessing
app.get('/api/available-resorts', (req, res) => {
  res.json(availableResortsData);
});

// API endpoint to get a random target resort
app.get('/api/random-target', (req, res) => {
  const targetResorts = targetResortsData.resorts;
  const randomResort = targetResorts[Math.floor(Math.random() * targetResorts.length)];
  
  // Don't send the name to the client to prevent cheating
  const { name, ...resortWithoutName } = randomResort;
  
  // Only send necessary data to the client
  res.json({
    id: randomResort.id,
    code: randomResort.code
  });
});

// API endpoint to get resort codes mapping
app.get('/api/resort-codes', (req, res) => {
  res.json(resortCodesData);
});

// API endpoint to check a guess
app.post('/api/check-guess', (req, res) => {
  const { guessedResortName, targetResortId } = req.body;
  
  // Find the guessed resort
  const guessedResort = availableResortsData.resorts.find(
    r => r.name.toLowerCase() === guessedResortName.toLowerCase()
  );
  
  // If no match found
  if (!guessedResort) {
    return res.status(400).json({ error: 'Resort not found' });
  }
  
  // Find target resort
  const targetResort = targetResortsData.resorts.find(r => r.id === targetResortId);
  if (!targetResort) {
    return res.status(400).json({ error: 'Invalid target resort' });
  }
  
  // Calculate result
  const distance = calculateDistance(
    guessedResort.latitude, guessedResort.longitude,
    targetResort.latitude, targetResort.longitude
  );
  
  const direction = getDirection(
    guessedResort.latitude, guessedResort.longitude,
    targetResort.latitude, targetResort.longitude
  );
  
  const similarity = calculateSimilarity(distance, guessedResort.name === targetResort.name);
  
  // Build response
  const result = {
    resort: guessedResort,
    distance,
    direction,
    similarity,
    correct: guessedResort.name === targetResort.name
  };
  
  // If the guess is correct, also send back the target resort name
  if (result.correct) {
    result.targetResortName = targetResort.name;
  }
  
  res.json(result);
});

// API endpoint to reveal the answer when game is over
// API endpoint to reveal the answer when game is over
app.get('/api/reveal/:targetId', (req, res) => {
  const targetId = parseInt(req.params.targetId);
  const targetResort = targetResortsData.resorts.find(r => r.id === targetId);
  
  if (!targetResort) {
    return res.status(404).json({ error: 'Target resort not found' });
  }
  
  // Create response object with required fields
  const response = {
    name: targetResort.name,
    country_code: targetResort.country_code
  };
  
  // Include description field if it exists in the resort data
  if (targetResort.description) {
    response.description = targetResort.description;
  }
  
  res.json(response);
});

// Serve trail map images
app.get('/api/trail-maps/:code', (req, res) => {
  const resortCode = req.params.code;
  const imagePath = getDataPath(`trail-maps/${resortCode}.jpeg`);
  
  // Check if file exists
  if (fs.existsSync(imagePath)) {
    res.sendFile(imagePath);
  } else {
    res.status(404).send('Image not found');
  }
});

// Helper function: Calculate distance between two coordinates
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

// Helper function: Calculate direction from guess to target resort
function getDirection(guessLat, guessLon, targetLat, targetLon) {
  // Calculate the differences between target and guess coordinates
  const dLat = targetLat - guessLat;
  const dLon = targetLon - guessLon;
  
  // Handle special case for longitude crossing the antimeridian (180 degrees)
  let adjustedDLon = dLon;
  if (Math.abs(dLon) > 180) {
    adjustedDLon = dLon > 0 ? dLon - 360 : dLon + 360;
  }
  
  // Determine if it's a cardinal or intercardinal direction
  const latAbs = Math.abs(dLat);
  const lonAbs = Math.abs(adjustedDLon);
  
  // Default for same point
  if (latAbs < 0.0001 && lonAbs < 0.0001) return 'North';
  
  // Using slope to determine direction more accurately
  if (latAbs > lonAbs * 2) {
    // Primarily North-South
    return dLat > 0 ? 'North' : 'South';
  } else if (lonAbs > latAbs * 2) {
    // Primarily East-West
    return adjustedDLon > 0 ? 'East' : 'West';
  } else {
    // Diagonal directions
    if (dLat > 0 && adjustedDLon > 0) return 'Northeast';
    if (dLat > 0 && adjustedDLon < 0) return 'Northwest';
    if (dLat < 0 && adjustedDLon > 0) return 'Southeast';
    if (dLat < 0 && adjustedDLon < 0) return 'Southwest';
  }
  
  return 'North'; // Fallback
}

// Modified similarity calculation
function calculateSimilarity(distance, isCorrect) {
  // If the guess is correct, always return 100%
  if (isCorrect) {
    return 100;
  }
  
  // Original calculation logic (with maximum capped at 99%)
  const maxDistance = 20000; // Original max distance
  const similarity = Math.max(0, 100 - (distance / maxDistance) * 100);
  
  // Cap at 99% for non-correct guesses
  return Math.min(99, Math.round(similarity));
}

// Add this new endpoint for resort details
app.get('/api/resort-details', (req, res) => {
  const id = parseInt(req.query.id);
  
  if (!id) {
    return res.status(400).json({ error: 'Resort ID is required' });
  }
  
  try {
    // Find the requested resort
    const resort = targetResortsData.resorts.find(r => r.id === id);
    
    if (!resort) {
      return res.status(404).json({ error: 'Resort not found' });
    }
    
    // Return the resort data (including description if it exists)
    return res.status(200).json(resort);
    
  } catch (error) {
    console.error('Error retrieving resort details:', error);
    return res.status(500).json({ error: 'Failed to retrieve resort details' });
  }
});

// Export the Express API
module.exports = app;