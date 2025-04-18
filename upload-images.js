// upload-images.js
const { put } = require('@vercel/blob');
const fs = require('fs');
const path = require('path');

async function uploadImages() {
  const imageDir = path.join(process.cwd(), 'data/trail-maps');
  
  // Check if directory exists
  if (!fs.existsSync(imageDir)) {
    console.error(`Directory not found: ${imageDir}`);
    return;
  }
  
  const files = fs.readdirSync(imageDir);
  console.log(`Found ${files.length} files in ${imageDir}`);
  
  let uploadCount = 0;
  
  for (const file of files) {
    if (file.endsWith('.jpeg') || file.endsWith('.jpg')) {
      const filePath = path.join(imageDir, file);
      console.log(`Processing ${file}...`);
      
      try {
        const fileContent = fs.readFileSync(filePath);
        const blob = await put(`trail-maps/${file}`, fileContent, {
          access: 'public',
          contentType: 'image/jpeg',
          cacheControlMaxAge: 31536000 // Cache for 1 year
        });
        
        console.log(`✅ Uploaded ${file} to ${blob.url}`);
        uploadCount++;
      } catch (error) {
        console.error(`❌ Failed to upload ${file}:`, error);
      }
    }
  }
  
  console.log(`Upload complete. Successfully uploaded ${uploadCount} images.`);
}

// Call the function
uploadImages().catch(console.error);