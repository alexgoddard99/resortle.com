// Resort details script
document.addEventListener('DOMContentLoaded', async function() {
    // Extract resort ID from URL parameters
    const urlParams = new URLSearchParams(window.location.search);
    const resortId = urlParams.get('id');
    
    // Check if the resort ID is provided
    if (!resortId) {
        showError();
        return;
    }
    
    // Check if the user has completed the game (from session storage)
    const completedResorts = JSON.parse(sessionStorage.getItem('completedResorts') || '[]');
    
    // Only allow access if this resort has been completed in the game
    if (!completedResorts.includes(parseInt(resortId))) {
        showError();
        return;
    }
    
    try {
        // Fetch resort data
        const response = await fetch('/api/resort-details?id=' + resortId);
        
        if (!response.ok) {
            throw new Error('Resort not found');
        }
        
        const resortData = await response.json();
        
        // Populate the page with resort data
        document.getElementById('resort-name').textContent = resortData.name;
        document.getElementById('resort-region').textContent = `${resortData.region}, ${resortData.country}`;
        document.getElementById('resort-difficulty').textContent = resortData.difficulty;
        document.getElementById('resort-runs').textContent = resortData.num_runs;
        document.getElementById('vertical-drop').textContent = `${resortData.vertical_drop_m} meters`;
        document.getElementById('location').textContent = `${resortData.latitude.toFixed(4)}, ${resortData.longitude.toFixed(4)}`;
        
        // Set the image
        document.getElementById('resort-image').src = `/api/trail-maps/${resortData.code}`;
        
        // Add description (this would come from your API, using placeholder for now)
        document.getElementById('resort-description').textContent = resortData.description || 
            `${resortData.name} is a ${resortData.difficulty.toLowerCase()} difficulty ski resort in ${resortData.region}, featuring ${resortData.num_runs} runs and a vertical drop of ${resortData.vertical_drop_m} meters.`;
        
        // Show the content
        document.getElementById('resort-loading').style.display = 'none';
        document.getElementById('resort-content').style.display = 'block';
        
        // Track pageview for this resort
        if (typeof gtag === 'function') {
            gtag('event', 'view_resort_details', {
                'resort_id': resortData.id,
                'resort_name': resortData.name
            });
        }
        
    } catch (error) {
        console.error('Error fetching resort details:', error);
        showError();
    }
});

function showError() {
    document.getElementById('resort-loading').style.display = 'none';
    document.getElementById('resort-error').style.display = 'block';
}