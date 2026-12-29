/* My Black List - browser viewer.
   Reads the same Firestore tree the phone app writes:
   apps/blacklist/users/{uid}/entries, /notes, /meta/state
   Nothing is stored in this page and nothing renders before sign-in. */
(function () {
  'use strict';

  var FB_CONFIG = {
    apiKey: 'AIzaSyBjfeqkgb7t9FXn_cgtFgCFB9Q9szwpCys',
    authDomain: 'assem-apps.firebaseapp.com',
    projectId: 'assem-apps',
    storageBucket: 'assem-apps.firebasestorage.app',
    messagingSenderId: '632577444392',
    appId: '1:632577444392:web:31d2a612de8085d157c31d'
  };
  var APP_ID = 'blacklist';

  var $ = function (id) { return document.getElementById(id); };
  var state = { entries: [], notes: [], meta: null, q: '', cat: '', user: null };

  function normAr(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\u064B-\u0652\u0670\u0640\u06D6-\u06ED]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064A')
      .replace(/[\u0660-\u0669]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0x0660 + 48); })
      .replace(/\s+/g, ' ').trim();
  }

  function fmtWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- auth ---------- */
  var auth = null, db = null;

  function init() {
    if (typeof firebase === 'undefined' || !firebase.initializeApp) {
      gateMsg('مش قادر أحمّل مكتبة جوجل. جرّب تحديث الصفحة.', true);
      return false;
    }
    if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FB_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    return true;
  }

  function gateMsg(t, err) {
    var el = $('gateMsg');
    el.textContent = t || '';
    el.className = 'msg' + (err ? ' err' : '');
  }

  function signIn() {
    var btn = $('signInBtn');
    btn.disabled = true;
    gateMsg('جارٍ فتح شاشة جوجل…');
    var provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    auth.signInWithPopup(provider).catch(function (e) {
      var code = (e && e.code) || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        auth.signInWithRedirect(provider).catch(function (e2) { failSignIn(e2); });
        return;
      }
      failSignIn(e);
    });
  }

  function failSignIn(e) {
    var btn = $('signInBtn');
    btn.disabled = false;
    var code = (e && (e.code || e.message)) || '';
    gateMsg(code === 'auth/unauthorized-domain'
      ? 'الدخول بجوجل مش مسموح من العنوان ده. افتح الصفحة من رابط الموقع الرسمي.'
      : 'تعذّر الدخول بجوجل. جرّب تاني، ولو المشكلة فضلت قول لي الكود: ' + code, true);
  }

  function signedOut() {
    state.user = null; state.entries = []; state.notes = []; state.meta = null;
    $('who').classList.remove('on');
    $('view').classList.add('hidden');
    $('gate').classList.remove('hidden');
    $('signInBtn').disabled = false;
    gateMsg('');
    $('lists').innerHTML = ''; $('notes').innerHTML = ''; $('chips').innerHTML = '';
  }

  /* ---------- data ---------- */
  function root() {
    return db.collection('apps').doc(APP_ID).collection('users').doc(state.user.uid);
  }

  function status(t, err) {
    var el = $('status');
    el.textContent = t;
    el.className = 'status' + (err ? ' err' : '');
  }

  function load() {
    status('جارٍ تحميل قائمتك…');
    var r = root();
    return Promise.all([
      r.collection('entries').get(),
      r.collection('notes').get(),
      r.collection('meta').doc('state').get()
    ]).then(function (res) {
      var entries = [];
      res[0].forEach(function (d) { var o = d.data() || {}; o.id = o.id || d.id; entries.push(o); });
      var notes = [];
      res[1].forEach(function (d) { var o = d.data() || {}; o.id = o.id || d.id; notes.push(o); });
      state.entries = entries;
      state.notes = notes;
      state.meta = res[2].exists ? res[2].data() : null;
      render();
      var when = state.meta && state.meta.updatedAt ? fmtWhen(state.meta.updatedAt) : '';
      status(entries.length || notes.length
        ? 'آخر تحديث من الموبايل: ' + (when || 'غير معروف') + ' — ' + entries.length + ' عنصر و' + notes.length + ' ملاحظة.'
        : 'لسه مفيش حاجة في حسابك. أضف من التطبيق على الموبايل وهتلاقيها هنا.');
    }).catch(function (e) {
      var code = (e && (e.code || e.message)) || '';
      status(code === 'permission-denied'
        ? 'الحساب ده مش مسموح له يقرأ القائمة. سجّل خروج وادخل بالحساب اللي على الموبايل.'
        : 'تعذّر تحميل القائمة. جرّب «تحديث»، ولو المشكلة فضلت قول لي الكود: ' + code, true);
    });
  }

  /* ---------- render ---------- */
  function matches(x, q) {
    if (!q) return true;
    var hay = [x.name, x.reason, x.location, x.category].map(normAr).join(' ');
    return hay.indexOf(q) >= 0;
  }

  function listOf(name) { return state.entries.filter(function (e) { return (e.list || 'black') === name; }); }

  function byCat(items) {
    var out = [], idx = {};
    items.forEach(function (e) {
      var c = e.category || 'أخرى';
      if (!(c in idx)) { idx[c] = out.length; out.push({ cat: c, items: [] }); }
      out[idx[c]].items.push(e);
    });
    out.forEach(function (g) {
      g.items.sort(function (a, b) {
        var ao = a.ord == null ? 1e9 : a.ord, bo = b.ord == null ? 1e9 : b.ord;
        if (ao !== bo) return ao - bo;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
      });
    });
    return out;
  }

  function ratingOf(x) {
    if (!x) return null;
    var v = x.rating;
    if (v === undefined || v === null || v === '') return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= 10 ? Math.round(n) : null;
  }
  function arNum(n) { return String(n).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[+d]; }); }

  function openEntry(id) {
    var e = null;
    for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) e = state.entries[i];
    if (!e) return;
    var rv = ratingOf(e);
    $('dName').textContent = e.name || '';
    var meta = '<span class="chip">' + esc(e.category || 'أخرى') + '</span>' +
      (rv === null ? '<span class="rchip unrated">بدون تقييم</span>' : '<span class="rchip">★ ' + arNum(rv) + '/١٠</span>') +
      '<span class="chip">' + ((e.list || 'black') === 'white' ? 'القائمة البيضاء' : 'القائمة السوداء') + '</span>' +
      (e.location ? '<span class="chip">📍 ' + esc(e.location) + '</span>' : '');
    $('dMeta').innerHTML = meta;
    $('dReason').textContent = e.reason || '';
    var w = $('dPhotoWrap');
    if (e.photo && /^data:image\//.test(e.photo)) { $('dPhoto').src = e.photo; w.classList.remove('hidden'); }
    else { w.classList.add('hidden'); $('dPhoto').removeAttribute('src'); }
    $('dWhen').textContent = e.updatedAt ? 'آخر تعديل: ' + fmtWhen(e.updatedAt) : '';
    $('entrySheet').classList.remove('hidden');
  }
  function closeEntry() { $('entrySheet').classList.add('hidden'); }

  function entryHtml(e) {
    var rv = ratingOf(e);
    var rchip = rv === null
      ? '<span class="rchip unrated">بدون تقييم</span>'
      : '<span class="rchip">★ ' + arNum(rv) + '/١٠</span>';
    var h = '<div class="entry" data-id="' + esc(e.id) + '"><div class="top"><span class="name">' + esc(e.name) + '</span>' + rchip;
    if (e.location) h += '<span class="loc">📍 ' + esc(e.location) + '</span>';
    h += '</div>';
    if (e.reason) h += '<div class="reason">' + esc(e.reason) + '</div>';
    if (e.photo && /^data:image\//.test(e.photo)) {
      h += '<img src="' + e.photo + '" alt="" loading="lazy" onclick="window.open(this.src,\'_blank\')">';
    }
    return h + '</div>';
  }

  function sectionHtml(key, title, items) {
    if (!items.length) return '';
    var groups = byCat(items);
    var h = '<section class="list"><h2>' + title + ' <span class="n">(' + items.length + ')</span></h2>';
    groups.forEach(function (g) {
      h += '<div class="cat"><h3>' + esc(g.cat) + '</h3>';
      g.items.forEach(function (e) { h += entryHtml(e); });
      h += '</div>';
    });
    return h + '</section>';
  }

  function renderChips() {
    var cats = [];
    state.entries.forEach(function (e) {
      var c = e.category || 'أخرى';
      if (cats.indexOf(c) < 0) cats.push(c);
    });
    var h = '<button class="chip' + (state.cat ? '' : ' on') + '" data-cat="">الكل <span class="n">' + state.entries.length + '</span></button>';
    cats.forEach(function (c) {
      var n = state.entries.filter(function (e) { return (e.category || 'أخرى') === c; }).length;
      h += '<button class="chip' + (state.cat === c ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + ' <span class="n">' + n + '</span></button>';
    });
    var box = $('chips');
    box.innerHTML = h;
    Array.prototype.forEach.call(box.querySelectorAll('.chip'), function (b) {
      b.addEventListener('click', function () { state.cat = b.getAttribute('data-cat'); render(); });
    });
  }

  function render() {
    var q = normAr(state.q);
    var items = state.entries.filter(function (e) {
      if (state.cat && (e.category || 'أخرى') !== state.cat) return false;
      return matches(e, q);
    });
    var black = items.filter(function (e) { return (e.list || 'black') === 'black'; });
    var white = items.filter(function (e) { return e.list === 'white'; });
    var html = '';
    if (black.length) html += sectionHtml('black', '✕ القائمة السوداء', black);
    if (white.length) html += sectionHtml('white', '✓ القائمة البيضاء', white);
    if (!html) {
      html = '<div class="card empty">' + (state.entries.length
        ? 'مفيش نتائج مطابقة للبحث.'
        : 'قائمتك فاضية. أضف عناصر من التطبيق على الموبايل.') + '</div>';
    }
    $('lists').innerHTML = html;
    Array.prototype.forEach.call($('lists').querySelectorAll('.entry'), function (el) {
      el.addEventListener('click', function () { openEntry(el.getAttribute('data-id')); });
    });
    renderChips();

    var notes = state.notes.slice().sort(function (a, b) {
      var ao = a.ord == null ? 1e9 : a.ord, bo = b.ord == null ? 1e9 : b.ord;
      return ao - bo;
    });
    $('notesCount').textContent = notes.length ? '(' + notes.length + ')' : '';
    $('notesSection').classList.toggle('hidden', !notes.length);
    $('notes').innerHTML = notes.map(function (n) {
      return '<div class="note">' + (n.title ? '<h3>' + esc(n.title) + '</h3>' : '') +
        '<div class="body">' + esc(n.body) + '</div></div>';
    }).join('');
  }

  /* ---------- boot ---------- */
  function start() {
    if (!init()) return;

    $('signInBtn').addEventListener('click', signIn);
    $('signOutBtn').addEventListener('click', function () {
      auth.signOut().then(signedOut).catch(function () { signedOut(); });
    });
    $('refreshBtn').addEventListener('click', function () { load(); });
    $('q').addEventListener('input', function () { state.q = this.value; render(); });
    $('dClose').addEventListener('click', closeEntry);
    $('entrySheet').addEventListener('click', function (e) { if (e.target === $('entrySheet')) closeEntry(); });

    auth.onAuthStateChanged(function (u) {
      if (!u) { signedOut(); return; }
      state.user = u;
      $('gate').classList.add('hidden');
      $('view').classList.remove('hidden');
      $('who').classList.add('on');
      $('whoMail').textContent = u.email || '';
      load();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
