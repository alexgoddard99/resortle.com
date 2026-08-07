// Optional account layer: Google sign-in + Firestore sync of finished games.
// Results stay in localStorage exactly as before — this module mirrors them to
// users/{uid}/results/{date}_g{n} so they follow the player across devices.
// If window.FIREBASE_CONFIG is null the whole module is inert and the sign-in
// UI never appears, so the game works unchanged without Firebase.

(async () => {
  if (!window.FIREBASE_CONFIG) {
    console.warn('[resortle] Firebase not configured; sign-in disabled.');
    return;
  }

  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js'),
  ]);
  const {
    getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut,
  } = authMod;
  const {
    getFirestore, doc, setDoc, getDocs, collection, serverTimestamp,
  } = fsMod;

  const app = initializeApp(window.FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const RESULT_KEY_RE = /^resortle_result_(\d{4}-\d{2}-\d{2})_g(\d+)$/;

  function localResults() {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const m = key && key.match(RESULT_KEY_RE);
      if (!m) continue;
      try {
        out[`${m[1]}_g${m[2]}`] = JSON.parse(localStorage.getItem(key));
      } catch (e) { /* ignore corrupt entries */ }
    }
    return out;
  }

  function resultsCol(uid) {
    return collection(db, 'users', uid, 'results');
  }

  // Two-way merge. Finished results are immutable, so this is a pure union:
  // push local docs the cloud lacks, write cloud docs localStorage lacks.
  // Returns how many results were pulled down.
  async function syncResults(user) {
    const local = localResults();
    const snapshot = await getDocs(resultsCol(user.uid));
    const remoteIds = new Set();
    let pulled = 0;

    snapshot.forEach((docSnap) => {
      remoteIds.add(docSnap.id);
      const m = docSnap.id.match(/^(\d{4}-\d{2}-\d{2})_g(\d+)$/);
      if (!m || local[docSnap.id]) return;
      const data = docSnap.data();
      delete data.syncedAt;
      localStorage.setItem(`resortle_result_${m[1]}_g${m[2]}`, JSON.stringify(data));
      pulled++;
    });

    const pushes = Object.entries(local)
      .filter(([id]) => !remoteIds.has(id))
      .map(([id, data]) =>
        setDoc(doc(resultsCol(user.uid), id), { ...data, syncedAt: serverTimestamp() }));
    await Promise.all(pushes);

    await setDoc(doc(db, 'users', user.uid), {
      displayName: user.displayName || '',
      email: user.email || '',
      lastSeen: serverTimestamp(),
    }, { merge: true });

    return pulled;
  }

  // Called from script.js the moment a game finishes.
  window.resortleCloud = {
    saveResult(dateStr, gameNum, result) {
      const user = auth.currentUser;
      if (!user) return;
      setDoc(doc(resultsCol(user.uid), `${dateStr}_g${gameNum}`),
        { ...result, syncedAt: serverTimestamp() })
        .catch((e) => console.error('[resortle] cloud save failed:', e));
    },
  };

  // ---------- navbar UI ----------

  const wrap = document.getElementById('navbar-auth');
  const signinWrap = document.getElementById('signin-wrap');
  const signinBtn = document.getElementById('auth-signin');
  const signinMenu = document.getElementById('signin-menu');
  const googleBtn = document.getElementById('auth-google');
  const userBox = document.getElementById('auth-user');
  const avatar = document.getElementById('auth-avatar');
  const menu = document.getElementById('auth-menu');
  if (!wrap) return;
  wrap.style.display = 'flex';

  function localStats() {
    const all = localResults();
    const results = Object.values(all);
    const won = results.filter((r) => r.won).length;
    const utcToday = new Date().toISOString().slice(0, 10);
    const today = Object.keys(all).filter((id) => id.startsWith(utcToday)).length;
    return { played: results.length, won, today };
  }

  function renderUser(user) {
    // stats.html shows a "sign in to sync" hint while signed out
    const statsHint = document.getElementById('stats-signin-hint');
    if (statsHint) statsHint.style.display = user ? 'none' : 'block';
    if (user) {
      signinWrap.style.display = 'none';
      userBox.style.display = 'flex';
      avatar.src = user.photoURL || 'images/snowflake.svg';
      avatar.referrerPolicy = 'no-referrer';
      const stats = localStats();
      menu.innerHTML = `
        <div class="auth-menu-name">${user.displayName || user.email || ''}</div>
        <div class="auth-menu-stats">Today ${stats.today} · All-time ${stats.played} played, ${stats.won} won</div>
        <a href="stats.html" class="auth-menu-link">My stats</a>
        <button id="auth-signout" class="auth-menu-signout">Sign out</button>`;
      menu.querySelector('#auth-signout').addEventListener('click', async () => {
        menu.classList.remove('open');
        await signOut(auth);
      });
    } else {
      signinWrap.style.display = 'block';
      userBox.style.display = 'none';
      menu.classList.remove('open');
    }
  }

  // Desktop reveals the provider menu on hover (CSS); this click toggle is
  // for touch devices, where hover doesn't exist.
  signinBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    signinMenu.classList.toggle('open');
  });

  googleBtn.addEventListener('click', async () => {
    signinMenu.classList.remove('open');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      if (typeof gtag === 'function') {
        gtag('event', 'login', { method: 'google' });
      }
    } catch (e) {
      if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
        console.error('[resortle] sign-in failed:', e);
      }
    }
  });

  avatar.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.classList.toggle('open');
  });
  document.addEventListener('click', () => {
    menu.classList.remove('open');
    signinMenu.classList.remove('open');
  });

  onAuthStateChanged(auth, async (user) => {
    // Lets GA4 segment every event by signed-in status (register `signed_in`
    // as a user-scoped custom dimension in GA4 admin to use it in reports)
    if (typeof gtag === 'function') {
      gtag('set', 'user_properties', { signed_in: user ? 'yes' : 'no' });
    }
    renderUser(user);
    if (!user) return;
    try {
      const pulled = await syncResults(user);
      renderUser(user); // stats may have changed
      // Pulled results can affect the page being shown (today or archive) —
      // reload once so the normal localStorage-driven render picks them up.
      // Next load pulls nothing, so this can't loop.
      if (pulled > 0) window.location.reload();
    } catch (e) {
      console.error('[resortle] sync failed:', e);
    }
  });
})();
