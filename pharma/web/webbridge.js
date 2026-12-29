/* The browser bridge for the pharma web version.
   The app was written for the phone, where a native layer supplies storage, the
   phone copies, the file dialogs and the update download. In a browser the same
   jobs are done with localStorage and the browser's own download. Nothing here
   holds data of its own: every row still comes from Firestore under the signed-in
   account, and the page carries no records. */
(function () {
  var STATE = 'pharma.web.state';
  var PREV = 'pharma.web.prev';
  var COPIES = 'pharma.web.copies';
  var VERSION = '1.46.1 (50) web';

  function read(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); return true; }
    catch (e) { return false; }
  }
  function copies() {
    try { return JSON.parse(read(COPIES, '{}')) || {}; } catch (e) { return {}; }
  }
  function saveCopies(map) { write(COPIES, JSON.stringify(map)); }

  function download(text, name, mime) {
    var blob = new Blob([text], { type: mime || 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name || 'pharma-invitations.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    if (window.onBackupSaved) setTimeout(function () { window.onBackupSaved(name); }, 50);
  }

  window.AppBridge = {
    version: function () { return VERSION; },
    packageName: function () { return 'com.myidea.pharma.web'; },

    /* Google Drive needs the phone's Google account: not offered in a browser.
       The save card then shows the phone copy and the account copy only. */
    authAvailable: function () { return false; },
    signedIn: function () { return false; },
    accountEmail: function () { return null; },
    googleAccounts: function () { return '[]'; },

    load: function () { return read(STATE, ''); },
    loadPrev: function () { return read(PREV, ''); },
    save: function (json) {
      var prev = read(STATE, '');
      if (prev && prev !== json) write(PREV, prev);
      return write(STATE, json);
    },

    /* the copy on this device */
    saveLocal: function (json, name) {
      var map = copies();
      map[name] = json;
      var names = Object.keys(map).sort();
      /* keep the newest 20 dated copies plus the rolling one */
      var dated = names.filter(function (n) { return /^phone-\d{8}-\d{6}\.json$/.test(n); });
      dated.slice(0, Math.max(0, dated.length - 20)).forEach(function (n) { delete map[n]; });
      saveCopies(map);
      return JSON.stringify({ ok: true, name: name, size: json.length });
    },
    listLocal: function () {
      var map = copies();
      var files = Object.keys(map).map(function (n) {
        return { name: n, size: (map[n] || '').length, modified: Date.now() };
      });
      return JSON.stringify({ ok: true, files: files });
    },
    readLocal: function (name) { return copies()[name] || ''; },
    deleteLocal: function (name) {
      var map = copies();
      delete map[name];
      saveCopies(map);
      return JSON.stringify({ ok: true });
    },

    /* the browser's own save dialog */
    saveBackup: function (text, name, mime) { download(text, name, mime); },
    openBackup: function () {
      var input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = function () {
        var f = input.files && input.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () { if (window.onImportData) window.onImportData(String(reader.result)); };
        reader.readAsText(f);
      };
      input.click();
    },

    /* the web page is always the newest version: it reloads from the site */
    checkUpdate: function () {
      setTimeout(function () {
        if (window.onUpdateInfo) window.onUpdateInfo(JSON.stringify({ ok: true, versionCode: 50, versionName: '1.46.1' }));
      }, 50);
    },
    downloadUpdate: function () { }
  };
})();
