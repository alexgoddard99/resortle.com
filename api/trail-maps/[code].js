// api/trail-maps/[code].js
const { getBlob } = require('@vercel/blob');

module.exports = async (req, res) => {
  const { code } = req.query;
  
  try {
    // Try to get the image from your Vercel Blob store
    // Using the store pathname pattern you've established
    const blob = await getBlob(`trail-maps/${code}.jpeg`, {
      storeName: 'resortle-store', // Add your store name here
    });
    
    if (!blob) {
      return res.status(404).send('Image not found');
    }
    
    // Redirect to the CDN URL
    return res.redirect(307, blob.url);
  } catch (error) {
    console.error('Error retrieving image:', error);
    
    // On error, try to fall back to the original image path
    try {
      const originalPath = path.join(process.cwd(), 'data/trail-maps', `${code}.jpeg`);
      if (fs.existsSync(originalPath)) {
        return res.sendFile(originalPath);
      } else {
        return res.status(500).send('Error retrieving image');
      }
    } catch (fallbackError) {
      return res.status(500).send('Error retrieving image');
    }
  }
};