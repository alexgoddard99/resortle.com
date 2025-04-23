// Simplified api/resort-details.js
const fs = require('fs');
const path = require('path');

module.exports = async (req, res) => {
  const { id } = req.query;
  
  if (!id) {
    return res.status(400).json({ error: 'Resort ID is required' });
  }
  
  try {
    // Read the target resorts data
    const targetResortsPath = path.join(process.cwd(), 'data/target-resorts.json');
    const targetResortsData = JSON.parse(fs.readFileSync(targetResortsPath, 'utf8'));
    
    // Find the requested resort
    const resort = targetResortsData.resorts.find(r => r.id === parseInt(id));
    
    if (!resort) {
      return res.status(404).json({ error: 'Resort not found' });
    }
    
    // Add resort descriptions (you can expand this data with real descriptions)
    const resortDescriptions = {
      // US Resorts
      2: "Vail is one of North America's largest and most famous ski resorts, offering 5,317 acres of skiable terrain across its front side and legendary back bowls.",
      3: "Park City Mountain Resort offers diverse terrain for all skill levels and is connected to Canyons Resort, creating one of the largest ski areas in the United States.",
      4: "Killington, known as 'The Beast of the East', is the largest ski area in eastern North America with six peaks and extensive snowmaking capabilities.",
      5: "Mammoth Mountain boasts California's highest lift-served terrain and one of the longest ski seasons in North America, often operating from November to July.",
      7: "Breckenridge offers five peaks of alpine terrain with Imperial Express, North America's highest chairlift, reaching 12,840 feet.",
      
      // International Resorts
      101: "Niseko is Japan's premier ski destination, famous for receiving over 15 meters of light, dry powder snow annually and its night skiing opportunities.",
      103: "Chamonix, nestled beneath Mont Blanc, is a legendary alpine destination offering some of the most challenging off-piste skiing in the world.",
      104: "Zermatt sits beneath the iconic Matterhorn and offers year-round glacier skiing with some of the highest pistes in Europe.",
      105: "St. Anton is the birthplace of alpine skiing technique and offers some of Austria's most challenging terrain and legendary après-ski.",
      
      // Add more descriptions as needed
    };
    
    // Add the description if available
    if (resortDescriptions[resort.id]) {
      resort.description = resortDescriptions[resort.id];
    }
    
    // Return the resort data
    return res.status(200).json(resort);
    
  } catch (error) {
    console.error('Error retrieving resort details:', error);
    return res.status(500).json({ error: 'Failed to retrieve resort details' });
  }
};