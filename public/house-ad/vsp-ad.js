// House ad (300x250) for vintageskiposters.com, rendered into the right side rail (#sidebar).
// Crossfades through 10 posters; a click opens the poster currently shown.
// Skipped if the rail is hidden (<1280px) or already holds something (e.g. Mediavine ads resumed).
(function () {
  var rail = document.getElementById('sidebar');
  if (!rail || rail.children.length || getComputedStyle(rail).display === 'none') return;

  var SHOP = 'https://vintageskiposters.com';
  var UTM = '?utm_source=resortle&utm_medium=house_ad&utm_content=300x250';
  var POSTERS = [ // [image, caption, product handle]
    ['poster-vsw-alta', 'Ski Alta, Utah (1941)', 'ski-alta-utah-1941-poster'],
    ['poster-vsw-sunvalley', 'Sun Valley, Idaho', 'sun-valley-gretchen-fraser-poster'],
    ['gal-cappiello-superbagneres', 'Superbagnères-Luchon (1929), Cappiello', 'superbagneres-luchon-1929-ski-poster-by-leonetto-cappiello'],
    ['ch-cardinaux-arosa-1915', 'Arosa (1915), Emil Cardinaux', 'arosa-1915-alpenglow-poster-by-emil-cardinaux'],
    ['poster-vsw-lake-placid', 'Ski at Lake Placid, Sascha Maurer', 'ski-at-lake-placid-poster-by-sascha-maurer'],
    ['at-binder-austria-skier-1930s', 'Austria (1930s), Joseph Binder', 'austria-1930s-sun-visor-skier-poster-by-joseph-binder'],
    ['it-cortina-d-ampezzo-1920', "Cortina d'Ampezzo (1920s)", 'cortina-dampezzo-1920s-dolomites-ski-poster'],
    ['poster-nesm-mad-river', 'Mad River Glen, Vermont', 'gateway-to-mad-river-glen-vermont-poster'],
    ['poster-oly-28-moritz', 'St. Moritz 1928 Winter Olympics', 'st-moritz-1928-winter-olympics-official-poster'],
    ['poster-vsw-murren', 'Mürren, Switzerland', 'murren-switzerland-ski-poster']
  ];

  var css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = '/house-ad/vsp-ad.css';
  document.head.appendChild(css);

  var ad = document.createElement('a');
  ad.className = 'vsp-ad'; ad.target = '_blank'; ad.rel = 'noopener sponsored';
  ad.innerHTML = '<div class="vsp-stage"></div><div class="vsp-side">' +
    '<span class="vsp-tag">Ad</span><span class="vsp-brand">Vintage Ski Posters</span>' +
    '<span class="vsp-blurb">Restored resort and railway posters from 1900–1960, printed to order.</span>' +
    '<div class="vsp-title"></div><div class="vsp-foot"><span class="vsp-btn">Shop posters</span></div></div>';
  var stage = ad.querySelector('.vsp-stage'), title = ad.querySelector('.vsp-title');
  var imgs = POSTERS.map(function (p, k) {
    var im = new Image();
    im.alt = p[1]; im.loading = k ? 'lazy' : 'eager'; im.src = '/house-ad/posters/' + p[0] + '.jpg';
    stage.appendChild(im); return im;
  });

  var i = Math.floor(Math.random() * POSTERS.length);
  function show() {
    imgs.forEach(function (im, k) { im.classList.toggle('on', k === i); });
    title.textContent = POSTERS[i][1];
    ad.href = SHOP + '/products/' + POSTERS[i][2] + UTM;
  }
  show();
  setInterval(function () { if (!document.hidden) { i = (i + 1) % POSTERS.length; show(); } }, 3500);

  ad.addEventListener('click', function () {
    if (typeof gtag === 'function') gtag('event', 'house_ad_click', { ad_name: 'vintageskiposters', poster: POSTERS[i][0] });
  });
  rail.removeAttribute('aria-hidden');
  rail.appendChild(ad);
})();
