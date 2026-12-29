/* The sign-in gate for the pharma web version.
   The page carries no records: nothing is rendered until an account is signed in,
   and every row then comes from Firestore under that account. The session is the
   app's own Firebase email-and-password account, the same one the phone uses, so
   a row added on the phone is on the laptop. */
(function () {
  var CFG = window.FB_CONFIG || {};
  var STATE = 'pharma.web.state';
  var SESSION = 'pharma.web.session';
  var app = document.getElementById('app');
  var gate = document.getElementById('web-gate');

  function readSession() {
    try {
      var raw = localStorage.getItem(SESSION);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.accessToken || !s.expiresAt) return null;
      if (Date.now() > Number(s.expiresAt) - 60000) return s;   /* let the app refresh it */
      return s;
    } catch (e) { return null; }
  }

  function ensureState() {
    /* the app writes its state on the first change; the session has to live in
       that same file, so make sure the file exists before writing to it */
    try {
      if (localStorage.getItem(STATE)) return true;
      if (window.App && window.App.saveNow) { window.App.saveNow(); return !!localStorage.getItem(STATE); }
    } catch (e) { }
    return false;
  }

  function saveSession(s) {
    try { localStorage.setItem(SESSION, JSON.stringify(s)); } catch (e) { }
    ensureState();
    /* the app keeps its own session in the state file; write the same one there so
       the app opens already signed in and pulls the account down by itself */
    try {
      var raw = localStorage.getItem(STATE);
      var st = raw ? JSON.parse(raw) : null;
      if (!st) return false;
      st.sync = st.sync || {};
      st.sync.engine = 'firebase';
      st.sync.email = s.email || '';
      st.sync.userId = s.userId || '';
      st.sync.accessToken = s.accessToken;
      st.sync.refreshToken = s.refreshToken || '';
      st.sync.expiresAt = s.expiresAt;
      localStorage.setItem(STATE, JSON.stringify(st));
      return true;
    } catch (e) { return false; }
  }

  function showApp() {
    if (gate) gate.style.display = 'none';
    if (app) app.style.display = '';
    document.body.classList.remove('gated');
  }

  function showGate(message) {
    if (app) app.style.display = 'none';
    if (gate) gate.style.display = 'flex';
    document.body.classList.add('gated');
    var err = document.getElementById('gate-error');
    if (err && message) { err.textContent = message; err.style.display = 'block'; }
  }

  function signIn(email, password) {
    var url = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(CFG.apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { }
        if (!res.ok || !data || !data.idToken) {
          var code = (data && data.error && data.error.message) || ('http_' + res.status);
          throw new Error(code);
        }
        return {
          email: data.email || email,
          userId: data.localId,
          accessToken: data.idToken,
          refreshToken: data.refreshToken,
          expiresAt: Date.now() + (Number(data.expiresIn || 3600) * 1000)
        };
      });
    });
  }

  function arabicFor(code) {
    var c = String(code || '');
    if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(c)) return 'الإيميل أو الباسورد غلط.';
    if (/TOO_MANY_ATTEMPTS/.test(c)) return 'محاولات كتير. استنى شوية وجرّب تاني.';
    if (/USER_DISABLED/.test(c)) return 'الحساب ده مقفول.';
    if (/NETWORK|Failed to fetch|http_/.test(c)) return 'مش قادر أوصل للسيرفر. اتأكد من النت وجرّب تاني.';
    return 'مش قادر أدخّلك: ' + c;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var form = document.getElementById('gate-form');
    var session = readSession();
    if (session) {
      if (saveSession(session)) { showApp(); return; }
      /* the state file was not there yet: give the app a moment to create it */
      setTimeout(function () {
        if (saveSession(session)) { showApp(); return; }
        showGate('');
      }, 400);
      return;
    }
    showGate('');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (document.getElementById('gate-email') || {}).value || '';
      var password = (document.getElementById('gate-password') || {}).value || '';
      var btn = document.getElementById('gate-submit');
      var err = document.getElementById('gate-error');
      if (err) { err.style.display = 'none'; err.textContent = ''; }
      if (!email || !password) {
        if (err) { err.textContent = 'اكتب الإيميل والباسورد.'; err.style.display = 'block'; }
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = 'بيدخل…'; }
      signIn(email.trim(), password).then(function (s) {
        localStorage.setItem(SESSION, JSON.stringify(s));
        ensureState();
        saveSession(s);
        location.reload();
      }).catch(function (e2) {
        if (btn) { btn.disabled = false; btn.textContent = 'دخول'; }
        if (err) { err.textContent = arabicFor(e2 && e2.message); err.style.display = 'block'; }
      });
    });
  });

  window.WebGate = {
    signedIn: function () { return !!readSession(); },
    signOut: function () {
      try { localStorage.removeItem(SESSION); } catch (e) { }
      try {
        var raw = localStorage.getItem(STATE);
        var st = raw ? JSON.parse(raw) : null;
        if (st && st.sync) {
          st.sync.accessToken = '';
          st.sync.refreshToken = '';
          st.sync.expiresAt = 0;
          localStorage.setItem(STATE, JSON.stringify(st));
        }
      } catch (e) { }
      location.reload();
    }
  };
})();
