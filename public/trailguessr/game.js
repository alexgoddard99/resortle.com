/* ══════════════════════════════════════════════════════════════
   TRAILGUESSR — game logic
   A Mapillary 360° panorama on a hiking trail; pin your guess
   anywhere on a Leaflet map; score by distance. 5 rounds.
   No Google: imagery is Mapillary (free), map is Leaflet + OpenStreetMap.
   ══════════════════════════════════════════════════════════════ */

const ROUNDS = 5;
const MAX_PTS = 5000;
const PERFECT_KM = 1;            // inside this = full marks
const SCORE_SCALE_KM = 1500;     // pts = 5000 · e^(−km/1500), GeoGuessr-style
const TOKEN_STORE = "tg_mly_token";
const DAILY_STORE = "tg_daily";
// OSM's own tiles: free, no key. (CARTO's keyless basemaps now come watermarked.)
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const $ = (id) => document.getElementById(id);
const MILES = /^en-(US|GB|LR|MM)/.test(navigator.language || "");

/* ── state ── */
let TOKEN = null;
let viewer = null;
let guessMap = null, resultMap = null;
let guessMarker = null, guessLL = null;
let state = null;          // {mode, order, ptr, round, total, rounds:[]}
let current = null;        // the spot being played
let roundLive = false;

/* ══════════ helpers ══════════ */
function haversineKm(la1, lo1, la2, lo2) {
  const R = 6371, rad = Math.PI / 180;
  const dLa = (la2 - la1) * rad, dLo = (lo2 - lo1) * rad;
  const a = Math.sin(dLa / 2) ** 2 +
    Math.cos(la1 * rad) * Math.cos(la2 * rad) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function scoreFor(km) {
  if (km <= PERFECT_KM) return MAX_PTS;
  return Math.round(MAX_PTS * Math.exp(-km / SCORE_SCALE_KM));
}

function fmtDist(km) {
  const v = MILES ? km * 0.621371 : km, u = MILES ? "mi" : "km";
  if (v < 1) return MILES ? Math.round(v * 5280).toLocaleString() + " ft" : Math.round(v * 1000) + " m";
  return (v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString()) + " " + u;
}

function countUp(el, to, ms = 800) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = to.toLocaleString(); return; }
  const t0 = performance.now();
  (function tick(t) {
    const p = Math.min(1, (t - t0) / ms);
    el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString();
    if (p < 1) requestAnimationFrame(tick);
  })(t0);
}

// small seeded PRNG so everyone gets the same daily trails
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function dayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dayNumber() {
  const d = new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
}

// GA4 (Resortle's property). Events are prefixed tg_ so they don't mix with
// Resortle's own game_start / game_end reports.
function track(name, params) {
  if (typeof gtag === "function") gtag("event", name, { game: "trailguessr", ...params });
}

function dailyResult() {
  try {
    const s = JSON.parse(localStorage.getItem(DAILY_STORE) || "null");
    return s && s.date === dayKey() ? s : null;
  } catch { return null; }
}

/* ══════════ round order ══════════ */
const WALKABLE = 10;   // frames in the capture: enough to move around in
const walkable = (s) => (s.f || 1) >= WALKABLE;

// One trail never appears twice in a game. Panoramas you can walk around
// in are prioritised twice over: they win within a trail, and walkable
// trails are 4x as likely to be drawn as ones with only a lone photosphere.
function buildOrder(mode) {
  const rnd = mode === "daily" ? mulberry32(dayNumber() * 2654435761) : Math.random;
  const best = new Map();
  for (const s of shuffled(TG_SPOTS, rnd)) {
    const k = s.n + "|" + s.r, cur = best.get(k);
    if (!cur || (walkable(s) && !walkable(cur))) best.set(k, s);
  }
  // weighted shuffle (Efraimidis–Spirakis); countries with many trails
  // (Australia, the UK) are damped so a game isn't half bush tracks
  const perCountry = new Map();
  for (const s of best.values()) perCountry.set(s.c, (perCountry.get(s.c) || 0) + 1);
  const weight = (s) => (walkable(s) ? 4 : 1) / Math.sqrt(Math.max(1, perCountry.get(s.c) / 6));
  return [...best.values()]
    .map((s) => ({ s, key: Math.pow(rnd(), 1 / weight(s)) }))
    .sort((x, y) => y.key - x.key)
    .map((o) => o.s);
}

/* ══════════ guess map ══════════ */
function pinIcon(cls, w, h) {
  return L.divIcon({ className: "", html: `<div class="${cls}"></div>`, iconSize: [w, h], iconAnchor: [w / 2, h / 2] });
}

function buildGuessMap() {
  guessMap = L.map("guess-map", { worldCopyJump: true, zoomControl: true, minZoom: 1 }).setView([25, 5], 1);
  guessMap.attributionControl.setPrefix(false);
  L.tileLayer(TILES, { maxZoom: 18, attribution: TILE_ATTR }).addTo(guessMap);

  guessMap.on("click", (e) => {
    if (!roundLive) return;
    guessLL = e.latlng.wrap();
    if (!guessMarker) guessMarker = L.marker(guessLL, { icon: pinIcon("pin-guess", 18, 18), interactive: false }).addTo(guessMap);
    else guessMarker.setLatLng(e.latlng);
    $("pick-label").textContent = "Pin placed. Click again to move it";
    $("guess-btn").disabled = false;
  });

  const card = $("map-card");
  card.addEventListener("transitionend", (e) => {
    if (e.propertyName === "width" || e.propertyName === "height") guessMap.invalidateSize();
  });
  $("map-toggle").addEventListener("click", () => {
    const open = card.classList.toggle("open");
    $("map-toggle").textContent = open ? "Back to the trail" : "Open map";
    $("map-toggle").setAttribute("aria-expanded", open);
    setTimeout(() => guessMap.invalidateSize(), 30);
  });
}

/* ══════════ Mapillary viewer ══════════ */
function ensureViewer(imageId) {
  if (viewer) return viewer.moveTo(imageId);
  viewer = new mapillary.Viewer({
    accessToken: TOKEN,
    container: "pano",
    imageId,
    component: {
      cover: false,        // no splash — straight into the panorama
      sequence: false,     // no play/scrub bar
      direction: true,     // walk along the trail (free on Mapillary)
      zoom: true,
      bearing: true,       // compass, like GeoGuessr
    },
  });
  return new Promise((resolve, reject) => {
    const ok = () => { viewer.off("image", ok); resolve(); };
    viewer.on("image", ok);
    setTimeout(() => reject(new Error("timeout")), 15000);
  });
}

// the walking arrows appear once Mapillary has fetched the capture's
// neighbouring frames; wait for that (briefly) so they show up with the image
function edgesReady(ms = 3000) {
  return new Promise((resolve) => {
    const done = () => { viewer.off("sequenceedges", onEdges); resolve(); };
    const onEdges = (e) => { if (e.status && e.status.edges && e.status.edges.length) done(); };
    viewer.on("sequenceedges", onEdges);
    setTimeout(done, ms);
  });
}

async function loadNextSpot() {
  while (state.ptr < state.order.length) {
    const spot = state.order[state.ptr++];
    try {
      // stay inside this hiker's own capture when walking
      await ensureViewer(spot.id);
      viewer.setFilter(spot.seq ? ["==", "sequenceId", spot.seq] : []);
      viewer.setCenter([Math.random(), 0.5]);
      viewer.setZoom(0);
      if ((spot.f || 1) >= WALKABLE) await edgesReady();
      return spot;
    } catch (e) {
      console.warn("skipping panorama", spot.id, e);   // deleted or unreachable
    }
  }
  return null;
}

/* ══════════ rounds ══════════ */
function drawHud() {
  $("round-label").textContent = `Trail ${state.round} of ${ROUNDS}`;
  const b = $("blazes");
  b.innerHTML = "";
  for (let i = 1; i <= ROUNDS; i++) {
    const d = document.createElement("div");
    d.className = "blaze" + (i < state.round ? " done" : i === state.round ? " now" : "");
    b.appendChild(d);
  }
}

async function startRound() {
  roundLive = false;
  guessLL = null;
  if (guessMarker) { guessMarker.remove(); guessMarker = null; }
  $("guess-btn").disabled = true;
  $("pick-label").textContent = "Click the map to place your pin";
  $("result").hidden = true;
  $("map-card").classList.remove("open");
  $("map-toggle").textContent = "Open map";
  $("veil").classList.remove("hide");
  $("veil-text").textContent = "Finding the trailhead…";
  drawHud();

  const spot = await loadNextSpot();
  if (!spot) {
    $("veil-text").textContent = "Couldn't load a panorama. Check your connection (or Mapillary token) and reload.";
    return;
  }
  current = spot;
  guessMap.invalidateSize();
  guessMap.setView([25, 5], 1);
  setTimeout(() => $("veil").classList.add("hide"), 500);
  roundLive = true;
}

function showResult() {
  roundLive = false;
  const km = haversineKm(guessLL.lat, guessLL.lng, current.la, current.lo);
  const pts = scoreFor(km);
  state.total += pts;
  state.rounds.push({ pts, km, n: current.n, c: current.c, at: current.at || null, atn: current.atn || null });
  track("tg_guess", { mode: state.mode, round: state.round, km: Math.round(km), points: pts, trail: current.n, country: current.c });

  $("result").hidden = false;
  $("result-name").textContent = current.n;
  $("result-dist").textContent = fmtDist(km);
  $("result-place").textContent = `${current.r}, ${current.c}`;
  const at = $("result-alltrails");
  at.hidden = !current.at;
  if (current.at) {
    at.href = current.at;
    at.textContent = `${current.atn || current.n} on AllTrails`;
  }
  $("result-credit").textContent =
    `Panorama by ${current.by || "a Mapillary contributor"}${current.date ? ", " + current.date : ""}, via Mapillary (CC BY-SA)`;
  countUp($("result-points"), pts);
  countUp($("total-score"), state.total);
  $("meter-fill").style.width = "0%";
  requestAnimationFrame(() => { $("meter-fill").style.width = (pts / MAX_PTS) * 100 + "%"; });
  $("next-btn").textContent = state.round === ROUNDS ? "See final score" : "Next trail";

  if (resultMap) { resultMap.remove(); resultMap = null; }
  resultMap = L.map("result-map", { zoomControl: false });
  resultMap.attributionControl.setPrefix(false);
  L.tileLayer(TILES, { maxZoom: 18, attribution: TILE_ATTR }).addTo(resultMap);

  // draw the line the short way round the globe
  const aLL = [current.la, current.lo];
  let gLng = guessLL.lng;
  if (gLng - current.lo > 180) gLng -= 360;
  if (gLng - current.lo < -180) gLng += 360;
  const gLL = [guessLL.lat, gLng];
  L.polyline([gLL, aLL], { color: "#15140f", weight: 2, dashArray: "6 8" }).addTo(resultMap);
  L.marker(gLL, { icon: pinIcon("pin-guess", 18, 18) })
    .bindTooltip("Your pin", { className: "tg-tip", permanent: true, direction: "bottom", offset: [0, 10] })
    .addTo(resultMap);
  L.marker(aLL, { icon: pinIcon("pin-answer", 26, 18) })
    .bindTooltip(current.n, { className: "tg-tip", permanent: true, direction: "top", offset: [0, -11] })
    .addTo(resultMap);
  resultMap.fitBounds(L.latLngBounds([gLL, aLL]).pad(0.3), { maxZoom: 12 });
  $("next-btn").focus();
}

/* ══════════ final ══════════ */
function verdictFor(total) {
  const f = total / (ROUNDS * MAX_PTS);
  return f >= 0.9 ? "Thru-hiker" :
    f >= 0.7 ? "Trail regular" :
    f >= 0.45 ? "Weekend walker" :
    f >= 0.2 ? "Took a wrong fork" : "Lost before the trailhead";
}

function shareText(res) {
  const squares = res.rounds.map((r) =>
    r.pts >= 4500 ? "🟩" : r.pts >= 3000 ? "🟨" : r.pts >= 1000 ? "🟧" : "🟥").join("");
  const head = res.mode === "daily" ? `TrailGuessr ${res.date}` : "TrailGuessr practice";
  return `${head}\n${squares} ${res.total.toLocaleString()}/${(ROUNDS * MAX_PTS).toLocaleString()}`;
}
const SITE_URL = location.origin + location.pathname.replace(/[^/]*$/, "");

// share buttons: the system share sheet where there is one, else X / WhatsApp / Facebook
function wireShare(res) {
  const text = shareText(res);
  const native = $("share-native");
  native.hidden = !navigator.share;
  native.onclick = () => track("tg_share", { method: "native", mode: res.mode, total: res.total }) || navigator.share({ title: "TrailGuessr", text, url: SITE_URL }).catch(() => {});
  $("share-x").href = "https://twitter.com/intent/tweet?text=" + encodeURIComponent(text) + "&url=" + encodeURIComponent(SITE_URL);
  $("share-wa").href = "https://wa.me/?text=" + encodeURIComponent(text + "\n" + SITE_URL);
  for (const [id, method] of [["share-x", "x"], ["share-wa", "whatsapp"], ["share-fb", "facebook"]]) {
    $(id).onclick = () => track("tg_share", { method, mode: res.mode, total: res.total });
  }
  $("share-fb").href = "https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(SITE_URL) + "&quote=" + encodeURIComponent(text);
}

function showFinal(res, justPlayed = true) {
  $("final-verdict").textContent = verdictFor(res.total);
  if (justPlayed) countUp($("final-total"), res.total, 1100);
  else $("final-total").textContent = res.total.toLocaleString();
  const list = $("final-rounds");
  list.innerHTML = "";
  res.rounds.forEach((r, i) => {
    const row = document.createElement("div");
    row.className = "final-row";
    const name = document.createElement("span");
    name.textContent = `${r.n}, ${r.c} `;
    const off = document.createElement("small");
    off.textContent = `${fmtDist(r.km)} off`;
    name.appendChild(off);
    if (r.at) {
      const a = document.createElement("a");
      a.href = r.at; a.target = "_blank"; a.rel = "noopener";
      a.className = "final-at";
      a.textContent = "AllTrails";
      a.title = `${r.atn || r.n} on AllTrails`;
      name.appendChild(a);
    }
    const pts = document.createElement("b");
    pts.textContent = r.pts.toLocaleString();
    row.append(name, pts);
    list.appendChild(row);
  });
  $("final-note").textContent = res.mode === "daily"
    ? "New trails tomorrow. Practice rounds are unlimited."
    : "";
  wireShare(res);
  $("share-btn").textContent = "Copy result";
  $("share-btn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(shareText(res) + "\n" + SITE_URL);
      track("tg_share", { method: "copy", mode: res.mode, total: res.total });
      $("share-btn").textContent = "Copied";
    } catch { $("share-btn").textContent = "Couldn't copy"; }
  };
  $("final").hidden = false;
}

/* ══════════ flow ══════════ */
function newGame(mode) {
  $("gate").hidden = true;
  $("game").hidden = false;
  $("final").hidden = true;
  state = { mode, order: buildOrder(mode), ptr: 0, round: 1, total: 0, rounds: [] };
  $("total-score").textContent = "0";
  guessMap.invalidateSize();
  track("tg_game_start", { mode });
  startRound();
}

function finishGame() {
  const res = { mode: state.mode, date: dayKey(), total: state.total, rounds: state.rounds };
  if (state.mode === "daily") localStorage.setItem(DAILY_STORE, JSON.stringify(res));
  track("tg_game_end", { mode: res.mode, total: res.total });
  window.tgCloud?.saveResult(res);
  showFinal(res);
}

function refreshGate() {
  const haveToken = !!TOKEN;
  $("token-section").hidden = haveToken;
  $("daily-btn").disabled = $("practice-btn").disabled = !haveToken;
  const done = dailyResult();
  $("daily-btn").textContent = done ? "See today's result" : "Play today's trails";
  $("gate-note").textContent = done
    ? `Today's score: ${done.total.toLocaleString()}. New trails tomorrow.`
    : `${new Set(TG_SPOTS.map((s) => s.n + "|" + s.r)).size} trails in ${new Set(TG_SPOTS.map((s) => s.c)).size} countries, all real 360° photos from hikers on Mapillary.`;
}

// for cloud.js: the date key it syncs, and a way to redraw the start screen
window.tgDayKey = dayKey;
window.tgRefreshGate = () => { if (TOKEN) refreshGate(); };

function init() {
  buildGuessMap();

  TOKEN = (typeof TG_MLY_TOKEN !== "undefined" && TG_MLY_TOKEN) || localStorage.getItem(TOKEN_STORE) || null;
  refreshGate();

  $("token-save").addEventListener("click", () => {
    const t = $("token-input").value.trim();
    if (!/^MLY\|/.test(t)) {
      $("token-error").textContent = "That doesn't look like a Mapillary client token. It starts with MLY|";
      $("token-error").hidden = false;
      return;
    }
    TOKEN = t;
    localStorage.setItem(TOKEN_STORE, t);
    refreshGate();
  });

  $("daily-btn").addEventListener("click", () => {
    const done = dailyResult();
    if (done) {
      $("gate").hidden = true;
      $("game").hidden = false;
      showFinal(done, false);
    } else newGame("daily");
  });
  $("practice-btn").addEventListener("click", () => newGame("practice"));
  $("again-btn").addEventListener("click", () => newGame("practice"));

  $("guess-btn").addEventListener("click", () => { if (guessLL && roundLive) showResult(); });
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && roundLive && guessLL && e.target.tagName !== "INPUT" && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      showResult();
    }
  });

  $("home-btn").addEventListener("click", () => {
    if (viewer && current) viewer.moveTo(current.id).catch(() => {});
  });

  $("next-btn").addEventListener("click", () => {
    $("result").hidden = true;
    if (resultMap) { resultMap.remove(); resultMap = null; }
    if (state.round === ROUNDS) { finishGame(); return; }
    state.round++;
    startRound();
  });

  window.addEventListener("resize", () => { if (viewer) viewer.resize(); });
}

document.addEventListener("DOMContentLoaded", init);
