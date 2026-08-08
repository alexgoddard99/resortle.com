// Map lightbox: click/tap the trail map to pop it out fullscreen, then
// scroll-wheel or pinch to zoom, drag to pan, double-click/tap to toggle zoom.
// Pure pointer-events — no libraries.

(function () {
  const mapImg = document.getElementById('trail-map');
  const mapContainer = document.getElementById('map-container');
  if (!mapImg || !mapContainer) return;

  // ---------- DOM ----------
  const expandBtn = document.createElement('button');
  expandBtn.id = 'map-expand-btn';
  expandBtn.setAttribute('aria-label', 'Expand map');
  expandBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  mapContainer.appendChild(expandBtn);

  const overlay = document.createElement('div');
  overlay.id = 'map-lightbox';
  overlay.innerHTML = `
    <img id="lightbox-img" alt="Ski trail map" draggable="false">
    <button id="lightbox-close" aria-label="Close">&times;</button>
    <div id="lightbox-controls">
      <button id="lightbox-zoom-in" aria-label="Zoom in">+</button>
      <button id="lightbox-zoom-out" aria-label="Zoom out">&minus;</button>
    </div>
    <div id="lightbox-hint">Scroll or pinch to zoom &middot; drag to pan</div>`;
  document.body.appendChild(overlay);

  const img = overlay.querySelector('#lightbox-img');
  const hint = overlay.querySelector('#lightbox-hint');

  // ---------- pan/zoom state ----------
  const MIN_SCALE = 1;
  const MAX_SCALE = 8;
  let scale = 1;
  let tx = 0;
  let ty = 0;

  function applyTransform() {
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    img.style.cursor = scale > 1 ? 'grab' : 'zoom-in';
  }

  // Keep at least a third of the image on screen in each axis
  function clampPan() {
    const w = img.offsetWidth * scale;
    const h = img.offsetHeight * scale;
    const maxX = Math.max(0, (w - img.offsetWidth) / 2) + img.offsetWidth / 3;
    const maxY = Math.max(0, (h - img.offsetHeight) / 2) + img.offsetHeight / 3;
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  }

  // Zoom by `factor` keeping the client point (px, py) visually fixed.
  // transform-origin is the image center; layoutCenter is that center
  // with the current translation removed.
  function zoomAt(px, py, factor) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    const f = next / scale;
    if (f === 1) return;
    const rect = img.getBoundingClientRect();
    const cx = rect.left + rect.width / 2 - tx;
    const cy = rect.top + rect.height / 2 - ty;
    tx = (1 - f) * (px - cx) + f * tx;
    ty = (1 - f) * (py - cy) + f * ty;
    scale = next;
    if (scale === 1) { tx = 0; ty = 0; }
    clampPan();
    applyTransform();
    if (hint) hint.classList.add('faded');
  }

  // ---------- open / close ----------
  function openLightbox() {
    if (!mapImg.src) return;
    img.src = mapImg.src;
    scale = 1; tx = 0; ty = 0;
    applyTransform();
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    if (hint) hint.classList.remove('faded');
  }

  function closeLightbox() {
    overlay.classList.remove('open');
    document.body.style.overflow = '';
    pointers.clear();
  }

  mapImg.addEventListener('click', openLightbox);
  expandBtn.addEventListener('click', openLightbox);
  overlay.querySelector('#lightbox-close').addEventListener('click', closeLightbox);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeLightbox();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('open')) closeLightbox();
  });

  // ---------- wheel zoom ----------
  overlay.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0022));
  }, { passive: false });

  // ---------- buttons ----------
  overlay.querySelector('#lightbox-zoom-in').addEventListener('click', () =>
    zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.5));
  overlay.querySelector('#lightbox-zoom-out').addEventListener('click', () =>
    zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / 1.5));

  // ---------- drag pan + pinch zoom (pointer events) ----------
  const pointers = new Map();
  let lastPinchDist = 0;

  img.addEventListener('pointerdown', (e) => {
    // no preventDefault here — it would suppress the derived dblclick event
    img.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    if (scale > 1) img.style.cursor = 'grabbing';
  });

  img.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      if (scale <= 1) return; // nothing to pan at fit-to-screen
      tx += e.clientX - prev.x;
      ty += e.clientY - prev.y;
      clampPan();
      applyTransform();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist > 0) {
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / lastPinchDist);
      }
      lastPinchDist = dist;
    }
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    lastPinchDist = 0;
    if (scale > 1) img.style.cursor = 'grab';
  }
  img.addEventListener('pointerup', endPointer);
  img.addEventListener('pointercancel', endPointer);

  // ---------- double click / double tap ----------
  const toggleZoom = (x, y) => zoomAt(x, y, scale > 1.01 ? 1 / scale : 2.5);
  let lastTap = 0;
  let lastTouchZoom = 0;
  img.addEventListener('dblclick', (e) => {
    e.preventDefault();
    // A touch double-tap also produces a derived dblclick — the pointerup
    // detector below already handled it, so ignore the echo.
    if (Date.now() - lastTouchZoom < 700) return;
    toggleZoom(e.clientX, e.clientY);
  });
  img.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch') return;
    const now = Date.now();
    if (now - lastTap < 300) {
      toggleZoom(e.clientX, e.clientY);
      lastTouchZoom = now;
      lastTap = 0;
    } else {
      lastTap = now;
    }
  });
})();
