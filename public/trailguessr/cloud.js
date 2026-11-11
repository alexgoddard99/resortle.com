// TrailGuessr's account layer, sharing Resortle's Firebase project.
// Sign-in is the same Google account as Resortle (same origin, so a player
// signed in on Resortle is already signed in here). Finished games are
// written to users/{uid}/trailguessr/{id}:
//   daily     -> id = the local date, e.g. 2026-11-10
//   practice  -> id = p_<epoch ms>
// localStorage stays the source of truth for the game itself; this mirrors it.
// If window.FIREBASE_CONFIG is missing the module is inert.

(async () => {
  if (!window.FIREBASE_CONFIG) return;

  const [{ initializeApp, getApps }, authMod, fsMod] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js'),
  ]);
  const { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } = authMod;
  const { getFirestore, doc, setDoc, getDoc, serverTimestamp } = fsMod;

  const app = getApps()[0] || initializeApp(window.FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const DAILY_STORE = 'tg_daily';
  const gamesCol = (uid) => ['users', uid, 'trailguessr'];

  function localDaily() {
    try { return JSON.parse(localStorage.getItem(DAILY_STORE) || 'null'); } catch { return null; }
  }

  function save(uid, id, res) {
    return setDoc(doc(db, ...gamesCol(uid), id), {
      game: 'trailguessr',
      mode: res.mode,
      date: res.date,
      total: res.total,
      rounds: res.rounds,
      syncedAt: serverTimestamp(),
    });
  }

  // On sign-in: push today's local daily result if the cloud lacks it, or
  // pull it down if this device hasn't played today but another one has.
  async function syncDaily(user) {
    const local = localDaily();
    const today = window.tgDayKey ? window.tgDayKey() : null;
    if (local && local.date) {
      const snap = await getDoc(doc(db, ...gamesCol(user.uid), local.date));
      if (!snap.exists()) await save(user.uid, local.date, local);
    }
    let pulled = false;
    if (today && (!local || local.date !== today)) {
      const snap = await getDoc(doc(db, ...gamesCol(user.uid), today));
      if (snap.exists()) {
        const d = snap.data();
        localStorage.setItem(DAILY_STORE, JSON.stringify({ mode: 'daily', date: d.date, total: d.total, rounds: d.rounds }));
        pulled = true;
      }
    }
    await setDoc(doc(db, 'users', user.uid), {
      displayName: user.displayName || '',
      email: user.email || '',
      lastSeen: serverTimestamp(),
    }, { merge: true });
    return pulled;
  }

  // Called from game.js when a game finishes.
  window.tgCloud = {
    saveResult(res) {
      const user = auth.currentUser;
      if (!user) return;
      const id = res.mode === 'daily' ? res.date : `p_${Date.now()}`;
      save(user.uid, id, res).catch((e) => console.error('[trailguessr] cloud save failed:', e));
    },
  };

  // ---------- header sign-in link ----------
  const btn = document.getElementById('tg-auth');
  if (btn) {
    btn.hidden = false;
    btn.addEventListener('click', async () => {
      if (auth.currentUser) { await signOut(auth); return; }
      try {
        await signInWithPopup(auth, new GoogleAuthProvider());
        if (typeof gtag === 'function') gtag('event', 'login', { method: 'google', game: 'trailguessr' });
      } catch (e) {
        if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
          console.error('[trailguessr] sign-in failed:', e);
        }
      }
    });
  }

  onAuthStateChanged(auth, async (user) => {
    if (typeof gtag === 'function') gtag('set', 'user_properties', { signed_in: user ? 'yes' : 'no' });
    if (btn) {
      btn.textContent = user ? 'Sign out' : 'Sign in';
      btn.title = user ? `Signed in as ${user.displayName || user.email || ''}. Scores save to your Resortle account.` : 'Sign in with Google to save your scores';
    }
    if (!user) return;
    try {
      const pulled = await syncDaily(user);
      if (pulled && window.tgRefreshGate) window.tgRefreshGate();
    } catch (e) {
      console.error('[trailguessr] sync failed:', e);
    }
  });
})();
