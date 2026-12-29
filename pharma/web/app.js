/* Pharma Invitations - UI layer. */
(function () {
  'use strict';

  var Bridge = window.AppBridge || null;
  var S = null;
  var LOCATIONS = ['القاهرة', 'الجيزة', 'الإسكندرية', 'الغردقة', 'شرم الشيخ', 'أخرى'];
  var MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  var ui = {
    month: new Date().getFullYear() * 100 + (new Date().getMonth() + 1),
    search: '',
    productSearch: '',
    sText: '',
    sFrom: '',
    sTo: '',
    dashYears: 6,
    dashCompany: '',
    draft: null,
    futureDraft: null,
    pinTarget: null,
    err: null,
    driveBusy: false,
    restoring: false,
    backups: { loading: false, files: null, error: '' },
    migrating: false,
    migrationNote: ''
  };

  /* ---------------- storage ---------------- */
  var Store = {
    load: function () {
      try {
        var raw = null;
        if (Bridge && Bridge.load) raw = Bridge.load();
        else raw = localStorage.getItem('pharma.state');
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) { return null; }
    },
    save: function (opts) {
      var quiet = !!(opts && opts.quiet);
      var raw = JSON.stringify(S);
      try {
        if (Bridge && Bridge.save) {
          if (Bridge.save(raw) === false) {
            showError(bi('مش قادر أحفظ البيانات على الجهاز', "Couldn't save to this device"),
              'AppBridge.save() returned false');
          }
        } else {
          localStorage.setItem('pharma.state', raw);
        }
      } catch (e) {
        showError(bi('مش قادر أحفظ البيانات على الجهاز', "Couldn't save to this device"),
          String((e && e.message) || e));
      }
      if (!quiet) {
        markDirty();                 /* the server is behind until a flush lands */
        scheduleFlush(6000);
        scheduleAutoBackup();
        schedulePhoneCopy(2500);     /* the phone copy is automatic, never a button */
      }
    },
    /** Saves without marking the data dirty: the flush itself uses this. */
    saveQuiet: function () { Store.save({ quiet: true }); }
  };

  /* ---------------- automatic Drive backup ----------------
     A change queues one backup a little later; it only runs when Google is
     connected, the toggle is on and there is something to save. Every backup is a
     new dated file on Drive, so a bad copy can never replace the last good one. */
  var autoTimer = null;
  var autoInFlight = false;

  function lastBackupStamp() {
    try { return localStorage.getItem('pharma.lastDriveBackup') || ''; } catch (e) { return ''; }
  }
  function setLastBackupStamp() {
    try { localStorage.setItem('pharma.lastDriveBackup', new Date().toISOString()); } catch (e) {}
  }
  function autoBackupOn() {
    var d = data();
    return !(d && d.settings && d.settings.autoBackup === false);
  }
  function autoBackupReady() {
    if (!Bridge || !Bridge.driveBackup) return false;
    if (!googleEmail()) return false;
    if (!autoBackupOn()) return false;
    var d = data();
    var n = (d.invitations || []).length + (d.future || []).length + (d.companies || []).length;
    return n > 0;                       /* never push an empty file over a good copy */
  }
  function scheduleAutoBackup(delay) {
    if (!autoBackupReady()) return;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(function () { autoTimer = null; runAutoBackup(false); }, delay || 45000);
  }
  function runAutoBackup(force) {
    if (!autoBackupReady()) return false;
    var last = Date.parse(lastBackupStamp()) || 0;
    var gap = force ? 0 : 10 * 60 * 1000;      /* at most one automatic copy per ten minutes */
    if (Date.now() - last < gap) return false;
    autoInFlight = true;
    armDriveWatchdog();
    Bridge.driveBackup(JSON.stringify(Core.backupPayload(S)), JSON.stringify(pinnedBackups()));
    return true;
  }

  /* ---------------- watchdog ----------------
     A press must never end on a blank page or a spinner that never stops. If the
     phone side does not answer in 45 seconds the app says so in Arabic. */
  var driveWatchdog = null;
  function armDriveWatchdog() {
    disarmDriveWatchdog();
    driveWatchdog = setTimeout(function () {
      driveWatchdog = null;
      if (!ui.driveBusy && !autoInFlight) return;
      ui.driveBusy = false;
      autoInFlight = false;
      var text = bi('جوجل مردّش على الطلب في الوقت المتوقع. جرّب تاني بعد شوية، ولو ظهرت صفحة بيضا اقفلها وارجع للتطبيق واضغط تاني.',
        'Google did not answer in time. Try again in a moment; if a blank page opened, close it, come back to the app and press again.');
      lsSet('pharma.lastDriveError', text);
      showError(bi('فشل الحفظ على حسابك', 'Saving to your account failed'), text);
      render();
    }, window.__driveWatchdogMs || 45000);
  }
  function disarmDriveWatchdog() {
    if (driveWatchdog) { clearTimeout(driveWatchdog); driveWatchdog = null; }
  }

  /* ---------------- automatic phone copy ----------------
     Every change is written to the phone itself. One current copy is rewritten
     each time, and a dated one is kept every ten minutes so there is something
     to go back to. Restore is the only press in this area. */
  var phoneTimer = null;
  var lastDatedPhone = 0;

  function lastPhoneCopyStamp() { return lsGet('pharma.lastPhoneCopy'); }

  function schedulePhoneCopy(delay) {
    if (phoneTimer) clearTimeout(phoneTimer);
    phoneTimer = setTimeout(function () { phoneTimer = null; autoPhoneCopy(); }, delay || 2500);
  }

  function writePhoneCopy(name, json) {
    try {
      return parseBridge(Bridge.saveLocal(json, name), 'local_save');
    } catch (e) {
      return { ok: false, code: 'error', message: String((e && e.message) || e) };
    }
  }

  function autoPhoneCopy() {
    if (!Bridge || !Bridge.saveLocal) return null;
    var d = data();
    var json = JSON.stringify(Core.backupPayload(S));
    var latest = writePhoneCopy('phone-latest.json', json);
    if (!latest || !latest.ok) {
      /* automatic does not mean silent: a copy that did not land is shown */
      lsSet('pharma.lastPhoneCopyError', driveErrorText(latest || {}));
      if ((location.hash || '').indexOf('settings') >= 0 || (location.hash || '').indexOf('backups') >= 0) render();
      return null;
    }
    lsSet('pharma.lastPhoneCopyError', '');
    var now = Date.now();
    if (now - lastDatedPhone >= 10 * 60 * 1000) {
      var dated = writePhoneCopy('phone-' + stampFile() + '.json', json);
      if (dated && dated.ok) lastDatedPhone = now;
    }
    lsSet('pharma.lastPhoneCopy', new Date().toISOString());
    lsSet('pharma.lastPhoneCopyWhat', JSON.stringify({
      inv: (d.invitations || []).length,
      comp: (d.companies || []).length,
      pins: (d.pins || []).length
    }));
    if ((location.hash || '').indexOf('settings') >= 0 || (location.hash || '').indexOf('backups') >= 0) render();
    return latest;
  }

  /** When the last automatic phone copy was taken, and what is in it. */
  function phoneCopyLine() {
    var stamp = lastPhoneCopyStamp();
    var dt = stamp ? new Date(stamp) : null;
    if (!dt || isNaN(dt.getTime())) return bi('لسه مفيش نسخة — أول تعديل هيعملها لوحده.', 'No copy yet - the next change makes one.');
    var what = { inv: 0, comp: 0, pins: 0 };
    try { what = JSON.parse(lsGet('pharma.lastPhoneCopyWhat') || '{}') || what; } catch (e) { }
    var time = String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    return bi('آخر نسخة ' + Core.formatDMY(Core.isoDay(dt)) + ' - ' + time + '، وفيها ' + (what.inv || 0) + ' دعوة و' + (what.comp || 0) + ' شركة و' + (what.pins || 0) + ' منتج مثبّت.',
              'Last copy ' + Core.formatDMY(Core.isoDay(dt)) + ' at ' + time + ', holding ' + (what.inv || 0) + ' invitations, ' + (what.comp || 0) + ' companies and ' + (what.pins || 0) + ' pinned products.');
  }

  /* ---------------- helpers ---------------- */
  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function bi(ar, en) { return currentLang() === 'ar' ? ar : en; }

  /** Plural word for a counted noun, in the current language. */
  function plural(n, arOne, arMany, enOne, enMany) {
    if (currentLang() === 'ar') return n === 1 ? arOne : arMany;
    return n === 1 ? enOne : enMany;
  }

  function money(n) { return Core.formatMoney(n) + (currentLang() === 'ar' ? ' ج.م' : ' EGP'); }
  function compact(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'k';
    return String(Math.round(n));
  }
  function fmtDate(iso) {
    var s = String(iso || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return Core.formatDMY(s);
  }
  function monthLabel(key) {
    var y = Math.floor(key / 100), m = key % 100;
    return MONTHS_AR[m - 1] + ' ' + y;
  }
  function data() { return Core.userData(S); }
  function activeProfile() {
    var p = null;
    S.profiles.forEach(function (x) { if (x.id === S.activeProfileId) p = x; });
    return p;
  }
  function initial(name) { return (String(name || '').trim()[0] || 'م'); }

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  /* ---------------- visible failures ----------------
     Every failed save, backup, restore, delete or sync lands here: a banner that
     stays on screen until it is closed, carrying the server's own words. A button
     that did nothing is never the whole story. */
  function showBanner(kind, title, detail, hint) {
    ui.err = {
      kind: kind === 'ok' ? 'ok' : 'error',
      title: String(title || ''),
      raw: String(detail || ''),
      hint: String(hint || ''),
      action: null
    };
    renderBanner();
  }
  function showError(title, raw, hint) { showBanner('error', title, raw, hint); }
  /* a failure card that carries its own way out: the button under it is the retry */
  function showAuthFailure(title, raw, hint, action) {
    showBanner('error', title, raw, hint);
    if (action) { ui.err.action = action; renderBanner(); }
  }
  /* a success that stays on screen until he closes it: proof the copy exists, with
     the file name in it, not a toast that disappears after two seconds */
  function showOk(title, detail, hint) { showBanner('ok', title, detail, hint); }
  function clearError() {
    ui.err = null;
    renderBanner();
  }
  function renderBanner() {
    var el = document.getElementById('err-banner');
    if (!el) return;
    if (!ui.err) {
      el.innerHTML = '';
      el.classList.remove('show');
      return;
    }
    var ok = ui.err.kind === 'ok';
    el.innerHTML = '<div class="' + (ok ? 'ok-card' : 'err-card') + '">' +
      '<div class="' + (ok ? 'ok-head' : 'err-head') + '"><b>' + esc(ui.err.title) + '</b>' +
      '<button class="err-x" type="button" data-action="close-error" aria-label="' + bi('إغلاق', 'Close') + '">×</button></div>' +
      (ui.err.hint ? '<div class="' + (ok ? 'ok-hint' : 'err-hint') + '">' + esc(ui.err.hint) + '</div>' : '') +
      (ui.err.raw ? (ok
        ? '<div class="ok-file" dir="ltr">' + esc(ui.err.raw) + '</div>'
        : '<div class="sync-raw" dir="ltr">' + esc(ui.err.raw) + '</div>') : '') +
      (ui.err.action ? '<div class="err-act"><button class="btn btn-outline btn-block" type="button" data-action="' +
        esc(ui.err.action.action) + '">' + esc(ui.err.action.label) + '</button></div>' : '') +
      '</div>';
    el.classList.add('show');
  }


  /* ---------------- copies on Google Drive ----------------
     The phone side answers every call with {"ok":true,...} or
     {"ok":false,"code":...,"message":...}. Nothing here fails quietly. */
  function parseBridge(res, fallbackCode) {
    if (res && typeof res === 'object') return res;
    try { return JSON.parse(String(res || '')); } catch (e) { }
    return { ok: false, code: fallbackCode || 'bad_answer', message: String(res || '') };
  }

  function driveErrorText(res) {
    var code = (res && res.code) ? String(res.code) : '';
    var msg = (res && res.message) ? String(res.message) : '';
    if (code === 'signed_out' || /\b401\b|Invalid Credentials|invalid authentication credentials|authError/i.test(msg)) {
      /* the app renewed the token once by itself; if it still lands here the session
         really is gone and only he can restore it */
      return bi('جلسة جوجل انتهت. اضغط «تسجيل الدخول بجوجل» في الإعدادات، وبعدها احفظ النسخة تاني. بياناتك على الموبايل زي ما هي.',
        'The Google session ended. Press «Sign in with Google» in Settings, then save the copy again. What is on the phone is untouched.');
    }
    if (code === 'unavailable') return bi('تسجيل الدخول بجوجل مش متاح في النسخة دي.', 'Google sign-in is not available in this build.');
    return (code ? code + (msg ? ': ' : '') : '') + msg;
  }

  function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { } }

  function lastDriveName() { return lsGet('pharma.lastDriveName'); }
  function lastDriveError() { return lsGet('pharma.lastDriveError'); }

  function pinnedBackups() {
    var d = data();
    return (d && d.settings && Array.isArray(d.settings.pinnedBackups)) ? d.settings.pinnedBackups.slice() : [];
  }
  function setPinnedBackups(list) {
    var d = data();
    d.settings = d.settings || {};
    d.settings.pinnedBackups = list;
    Store.save();
  }

  function stampFile() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  /** Saves a copy on Drive right now, by hand. */
  function driveBackupNow() {
    if (!Bridge || !Bridge.driveBackup) {
      showError(bi('النسخ على Drive مش متاح', 'Drive backup is not available'), 'AppBridge.driveBackup is missing in this build');
      return;
    }
    if (!googleEmail()) {
      showError(bi('مش داخل بحساب جوجل', 'No Google account is connected'),
        bi('اضغط «تسجيل الدخول بجوجل» في الإعدادات الأول.', 'Press "Sign in with Google" in Settings first.'));
      return;
    }
    ui.driveBusy = true;
    render();
    armDriveWatchdog();
    Bridge.driveBackup(JSON.stringify(Core.backupPayload(S)), JSON.stringify(pinnedBackups()));
  }

  /** Reads the list of copies on Drive. */
  function refreshDriveBackups() {
    if (!Bridge || !Bridge.driveList) {
      ui.backups.loading = false;
      ui.backups.files = null;
      ui.backups.error = 'AppBridge.driveList is missing in this build';
      render();
      return;
    }
    if (!googleEmail()) {
      ui.backups.loading = false;
      ui.backups.files = null;
      ui.backups.error = bi('مش داخل بحساب جوجل — سجّل الدخول من الإعدادات الأول.', 'No Google account is connected - sign in from Settings first.');
      render();
      return;
    }
    ui.backups.loading = true;
    ui.backups.error = '';
    render();
    Bridge.driveList();
  }

  window.onDriveList = function (raw) {
    var res = parseBridge(raw, 'list_failed');
    ui.backups.loading = false;
    if (res.ok) {
      ui.backups.files = res.files || [];
      ui.backups.error = '';
    } else {
      ui.backups.files = null;
      ui.backups.error = driveErrorText(res);
      showError(bi('مش قادر أقرا النسخ من Drive', "Couldn't read the copies from Drive"), driveErrorText(res));
    }
    render();
  };

  /** Restores one copy. The current data is saved on the phone first. */
  function restoreDriveCopy(id, name) {
    closeModal();
    if (!Bridge || !Bridge.driveRestore) {
      showError(bi('الاستعادة مش متاحة', 'Restore is not available'), 'AppBridge.driveRestore is missing in this build');
      return;
    }
    ui.restoring = true;
    render();
    toast(bi('بجاري قراءة النسخة…', 'Reading the copy…'));
    Bridge.driveRestore(id);
  }

  window.onDriveRestore = function (raw) {
    ui.restoring = false;
    var res = parseBridge(raw, 'restore_failed');
    if (!res.ok) {
      showError(bi('فشل الاستعادة من Drive', 'Restoring from Drive failed'), driveErrorText(res));
      render();
      return;
    }
    applyBackupText(res.text || '', res.name || '');
  };

  function deleteDriveCopy(id) {
    closeModal();
    if (!Bridge || !Bridge.driveDelete) {
      showError(bi('الحذف مش متاح', 'Delete is not available'), 'AppBridge.driveDelete is missing in this build');
      return;
    }
    Bridge.driveDelete(id);
    toast(bi('بمسح النسخة…', 'Deleting the copy…'));
  }

  window.onDriveDelete = function (raw) {
    var res = parseBridge(raw, 'delete_failed');
    if (!res.ok) {
      showError(bi('مش قادر أمسح النسخة', "Couldn't delete that copy"), driveErrorText(res));
      render();
      return;
    }
    toast(bi('النسخة اتشالت من Drive', 'Copy deleted from Drive'));
    refreshDriveBackups();
  };

  /* ---------------- a JSON file in his own hands ----------------
     The automatic copy lives inside the app's private folder, which no file manager
     shows. This writes the same JSON to the phone's Downloads folder and offers the
     share sheet, so he can send it to himself or keep it anywhere. */
  var pendingExport = null;

  function exportBackupFile() {
    var json = JSON.stringify(Core.backupPayload(S));
    var name = 'pharma-invitations-backup-' + stampFile() + '.json';
    if (Bridge && Bridge.exportBackup) {
      toast(bi('بنكتب الملف…', 'Writing the file…'));
      try { Bridge.exportBackup(json, name); return; }
      catch (e) {
        showError(bi('مش قادر أكتب الملف على الموبايل', "Couldn't write the file on the phone"), String((e && e.message) || e));
        return;
      }
    }
    /* the web build: the browser's own download */
    try {
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
      showOk(bi('الملف اتنزل', 'The file downloaded'), name,
        bi('هتلاقيه في مجلد التنزيلات بتاع المتصفح.', 'You will find it in the browser downloads.'));
      render();
    } catch (e2) {
      showError(bi('مش قادر أعمل الملف', "Couldn't make the file"), String((e2 && e2.message) || e2));
    }
  }

  window.onExportResult = function (raw) {
    var res = parseBridge(raw, 'export_failed');
    if (!res.ok) {
      showError(bi('مش قادر أكتب الملف على الموبايل', "Couldn't write the file on the phone"),
        driveErrorText(res) || res.code || '');
      render();
      return;
    }
    pendingExport = { uri: res.uri || '', name: res.name || '', path: res.path || '' };
    showBanner('ok', bi('الملف اتحفظ على الموبايل', 'The file is saved on the phone'),
      res.path || res.name || '',
      bi('هتلاقيه في مجلد Downloads. تقدر تبعته لنفسك من «شارك الملف».',
        'You will find it in the Downloads folder. Send it to yourself with «Share the file».'));
    if (ui.err && res.uri) ui.err.action = { action: 'share-export', label: bi('شارك الملف', 'Share the file') };
    renderBanner();
    render();
  };

  /** Copies kept on the phone itself: no Google, no server. */
  function localCopies() {
    if (!Bridge || !Bridge.listLocal) return [];
    try {
      var res = parseBridge(Bridge.listLocal(), 'local_list');
      return res.ok ? (res.files || []) : [];
    } catch (e) { return []; }
  }

  function savePhoneCopy(namePrefix) {
    if (!Bridge || !Bridge.saveLocal) {
      showError(bi('نسخة الموبايل مش متاحة', 'The phone copy is not available'), 'AppBridge.saveLocal is missing in this build');
      return null;
    }
    var name = (namePrefix || 'phone-' + stampFile()) + '.json';
    var res;
    try {
      res = parseBridge(Bridge.saveLocal(JSON.stringify(Core.backupPayload(S)), name), 'local_save');
    } catch (e) {
      showError(bi('مش قادر أحفظ نسخة على الموبايل', "Couldn't save a copy on the phone"), String((e && e.message) || e));
      return null;
    }
    if (!res.ok) {
      showError(bi('مش قادر أحفظ نسخة على الموبايل', "Couldn't save a copy on the phone"), driveErrorText(res));
      return null;
    }
    return res.name || name;
  }

  function restoreLocalCopy(name) {
    closeModal();
    var text = '';
    try { text = (Bridge && Bridge.readLocal) ? String(Bridge.readLocal(name) || '') : ''; } catch (e) { text = ''; }
    if (!text) {
      showError(bi('مش قادر أقرا النسخة دي', "Couldn't read that copy"), 'empty or missing file: ' + name);
      return;
    }
    applyBackupText(text, name);
  }

  function deleteLocalCopy(name) {
    closeModal();
    var res;
    try {
      res = (Bridge && Bridge.deleteLocal) ? parseBridge(Bridge.deleteLocal(name), 'local_delete')
        : { ok: false, code: 'unavailable', message: 'AppBridge.deleteLocal is missing' };
    } catch (e) {
      res = { ok: false, code: 'error', message: String((e && e.message) || e) };
    }
    if (!res.ok) { showError(bi('مش قادر أمسح النسخة', "Couldn't delete that copy"), driveErrorText(res)); return; }
    toast(bi('النسخة اتشالت', 'Copy deleted'));
    render();
  }

  /** Puts a backup text into the app, keeping the current data recoverable first. */
  function applyBackupText(text, label) {
    var safety = savePhoneCopy('before-restore-' + stampFile());
    var payload;
    try {
      payload = JSON.parse(text);
    } catch (e) {
      showError(bi('الملف ده مش نسخة احتياطية صحيحة', 'That file is not a valid backup'), String((e && e.message) || e));
      render();
      return;
    }
    try {
      Core.restoreBackupInto(S, payload);
      Store.save();
      var d = data();
      clearError();
      ui.draft = null;
      ui.futureDraft = null;
      ui.pinTarget = null;
      if ((location.hash || '').indexOf('invitation') >= 0) location.hash = '#invitations';
      render();
      var msg = bi('اترجعت ' + d.invitations.length + ' دعوة', 'Restored ' + d.invitations.length + ' invitations');
      if (safety) msg += bi(' — ونسخة بياناتك القديمة محفوظة على الموبايل', ' - your previous data was saved on the phone');
      toast(msg);
    } catch (e) {
      showError(bi('الملف ده مش نسخة احتياطية صحيحة', 'That file is not a valid backup'), String((e && e.message) || e));
      render();
    }
  }

  /* ---------------- the copies screen ---------------- */
  function backupDateLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    function p(n) { return String(n).padStart(2, '0'); }
    return Core.formatDMY(Core.isoDay(d)) + ' — ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function sizeLabel(bytes) {
    var n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function confirmBackupRestore(id, name) {
    openModal('<h3>' + bi('استعادة النسخة دي؟', 'Restore this copy?') + '</h3>' +
      '<p class="modal-sub" dir="ltr">' + esc(name) + '</p>' +
      '<p class="modal-sub">' + bi(
        'البيانات اللي على الموبايل هتتبدل باللي في النسخة. قبلها التطبيق بيحفظ نسخة من بياناتك الحالية على الموبايل، وتقدر ترجّعها من نفس الشاشة.',
        'What is on the phone is replaced by this copy. Before that, the app saves your current data on the phone, and you can restore it from the same screen.') + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button>' +
      '<button class="btn btn-primary" data-action="do-backup-restore" data-id="' + esc(id) + '" data-name="' + esc(name) + '">' + bi('استعادة', 'Restore') + '</button>' +
      '</div>');
  }
  function confirmBackupDelete(id, name) {
    openModal('<h3>' + bi('مسح النسخة دي من Drive؟', 'Delete this copy from Drive?') + '</h3>' +
      '<p class="modal-sub" dir="ltr">' + esc(name) + '</p>' +
      '<p class="modal-sub">' + bi('الحذف نهائي — النسخة دي مش هتترجع تاني.', 'This cannot be undone.') + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button>' +
      '<button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="do-backup-delete" data-id="' + esc(id) + '" data-name="' + esc(name) + '">' + bi('امسح', 'Delete') + '</button>' +
      '</div>');
  }
  function confirmLocalRestore(name) {
    openModal('<h3>' + bi('استعادة النسخة دي؟', 'Restore this copy?') + '</h3>' +
      '<p class="modal-sub" dir="ltr">' + esc(name) + '</p>' +
      '<p class="modal-sub">' + bi('نسخة من بياناتك الحالية هتتحفظ على الموبايل الأول.', 'A copy of your current data is saved on the phone first.') + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button>' +
      '<button class="btn btn-primary" data-action="do-local-restore" data-name="' + esc(name) + '">' + bi('استعادة', 'Restore') + '</button>' +
      '</div>');
  }
  function confirmLocalDelete(name) {
    openModal('<h3>' + bi('مسح النسخة دي من الموبايل؟', 'Delete this copy from the phone?') + '</h3>' +
      '<p class="modal-sub" dir="ltr">' + esc(name) + '</p>' +
      '<p class="modal-sub">' + bi('الحذف نهائي.', 'This cannot be undone.') + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button>' +
      '<button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="do-local-delete" data-name="' + esc(name) + '">' + bi('امسح', 'Delete') + '</button>' +
      '</div>');
  }

  function viewBackups() {
    var files = ui.backups.files;
    var pinned = pinnedBackups();
    var head = '<section class="section">' +
      '<div class="section-title" style="margin:0 0 8px">' + bi('استرجاع من نسخة', 'Restore from a copy') + '</div>' +
      '<div class="hint" style="margin:0 0 10px">' + bi(
        'اختار النسخة اللي ترجّعها. قبل ما يرجّع، التطبيق بيحفظ نسخة من اللي على الموبايل دلوقتي، فتقدر ترجع ليه.',
        'Pick the copy to restore. Before restoring, the app saves what is on the phone now, so you can go back to it.') + '</div>' +
      '<button class="btn btn-outline btn-block" data-action="backups-refresh">' + bi('تحديث القائمة', 'Refresh the list') + '</button>' +
      '</section>';

    var list;
    if (ui.backups.loading) {
      list = '<div class="card"><div class="setting-sub">' + bi('بجيب قائمة النسخ…', 'Loading the copies…') + '</div></div>';
    } else if (ui.backups.error) {
      list = '<div class="card"><div class="sync-error">' + bi('مش قادر أجيب النسخ', "Couldn't read the copies") +
        '<div class="sync-raw" dir="ltr">' + esc(ui.backups.error) + '</div></div>' +
        '<button class="btn btn-outline btn-block" style="margin-top:10px" data-action="backups-refresh">' + bi('جرّب تاني', 'Try again') + '</button></div>';
    } else if (!files || !files.length) {
      list = '<div class="card"><div class="setting-sub">' + bi(
        'مفيش نسخ على حسابك لسه. تعملها من «احفظ نسخة على حسابك» في الإعدادات.',
        'No copies on your account yet. Make one with "Save a copy on your account" in Settings.') + '</div></div>';
    } else {
      list = '<div class="card card-tight">' + files.map(function (f) {
        var isPinned = pinned.indexOf(f.id) >= 0;
        return '<div class="backup-row">' +
          '<div class="backup-main">' +
          '<div class="backup-name" dir="ltr">' + esc(f.name) + '</div>' +
          '<div class="setting-sub">' + esc(backupDateLabel(f.createdTime)) +
          (f.size ? ' • <bdi dir="ltr">' + esc(sizeLabel(f.size)) + '</bdi>' : '') +
          (isPinned ? ' • <b style="color:var(--teal-dark)">' + bi('محفوظة', 'kept') + '</b>' : '') + '</div>' +
          '</div>' +
          '<div class="backup-actions">' +
          '<button class="btn btn-outline btn-sm" data-action="backup-restore" data-id="' + esc(f.id) + '" data-name="' + esc(f.name) + '">' + bi('استرجاع', 'Restore') + '</button>' +
          '<button class="btn btn-outline btn-sm" data-action="' + (isPinned ? 'backup-unpin' : 'backup-pin') + '" data-id="' + esc(f.id) + '">' + (isPinned ? bi('مش محفوظة', 'Unkeep') : bi('احتفظ بيها', 'Keep')) + '</button>' +
          '<button class="btn btn-outline btn-sm" style="color:var(--red)" data-action="backup-delete" data-id="' + esc(f.id) + '" data-name="' + esc(f.name) + '">' + bi('حذف', 'Delete') + '</button>' +
          '</div></div>';
      }).join('') + '</div>';
    }

    var accountBlock = '<section class="section">' +
      '<div class="section-title" style="margin:0 0 8px">' + bi('نسخ على حسابك', 'Copies on your account') + '</div>' +
      list +
      '<div class="hint" style="margin:8px 0 0">' + bi(
        'آخر ٧ نسخ بتفضل موجودة، وأي نسخة بتعلّمها «احتفظ بيها» مش بتتمسح أبداً.',
        'The last 7 copies are kept, and any copy you mark "Keep" is never deleted.') + '</div>' +
      '</section>';

    var locals = localCopies();
    var localBlock = '<section class="section">' +
      '<div class="section-title" style="margin:0 0 8px">' + bi('نسخ على الموبايل', 'Copies on the phone') + '</div>' +
      '<div class="hint" style="margin:0 0 10px">' + esc(phoneCopyLine()) + '</div>' +
      (locals.length ? '<div class="card card-tight">' + locals.map(function (f) {
        return '<div class="backup-row"><div class="backup-main">' +
          '<div class="backup-name" dir="ltr">' + esc(f.name) + '</div>' +
          '<div class="setting-sub">' + esc(backupDateLabel(f.modified ? new Date(f.modified).toISOString() : '')) +
          (f.size ? ' • <bdi dir="ltr">' + esc(sizeLabel(f.size)) + '</bdi>' : '') + '</div></div>' +
          '<div class="backup-actions">' +
          '<button class="btn btn-outline btn-sm" data-action="local-restore" data-name="' + esc(f.name) + '">' + bi('استرجاع', 'Restore') + '</button>' +
          '<button class="btn btn-outline btn-sm" style="color:var(--red)" data-action="local-delete" data-name="' + esc(f.name) + '">' + bi('حذف', 'Delete') + '</button>' +
          '</div></div>';
      }).join('') + '</div>'
        : '<div class="card"><div class="setting-sub">' + bi('مفيش نسخ على الموبايل لسه.', 'No copies on the phone yet.') + '</div></div>') +
      '</section>';

    var fileBlock = '<section class="section">' +
      '<div class="card">' +
      '<div class="setting-title">' + bi('نسخة في ملف', 'A copy in a file') + '</div>' +
      '<div class="setting-sub" style="margin:4px 0 10px">' + bi(
        'لو معاك نسخة محفوظة بره التطبيق، اختار الملف وترجّع منه.',
        'If you have a copy saved outside the app, pick the file and restore from it.') + '</div>' +
      '<button class="btn btn-outline btn-block" data-action="restore">' + bi('استرجاع من ملف', 'Restore from a file') + '</button>' +
      '</div></section>';

    return head + accountBlock + localBlock + fileBlock;
  }

  /* ---------------- CSV ---------------- */
  function csvCell(v) {
    var s = String(v === null || v === undefined ? '' : v);
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCsv() {
    var d = data();
    var rows = [[bi('الشركة', 'Company'), bi('المناديب', 'Reps'), bi('المنتج الأساسي', 'Main product'),
      bi('منتجات تانية', 'Other products'), bi('التاريخ', 'Date'), bi('المكان', 'Place'),
      bi('التكلفة', 'Cost'), bi('التقييم', 'Rating'), bi('ملاحظات', 'Notes')]];
    (d.invitations || []).slice().sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
    }).forEach(function (i) {
      rows.push([i.company, (i.reps || []).map(function (r) { return r.name || r.phone; }).join(' / '),
        i.mainProduct, i.otherProducts, fmtDate(i.date), i.location, i.cost, i.rating, i.notes]);
    });
    var csv = '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var name = 'pharma-invitations-' + Core.todayISO() + '.csv';
    if (Bridge && Bridge.saveBackup) { Bridge.saveBackup(csv, name, 'text/csv'); return; }
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(bi('اتصدّر CSV', 'CSV exported'));
  }

  /* ---------------- routing ---------------- */
  function route() {
    var h = (location.hash || '#home').replace(/^#/, '');
    var parts = h.split('/');
    return { name: parts[0] || 'home', arg: parts.slice(1).join('/') };
  }
  function nav(view) { var h = '#' + view; if (location.hash === h) render(); else location.hash = h; }
  function go(path) { var h = '#' + path; if (location.hash === h) render(); else location.hash = h; }

  /* ---------------- shell ---------------- */
  function setActiveTab(view) {
    var tabs = document.querySelectorAll('#tabs .tab');
    var map = { home: 'home', invitations: 'invitations', companies: 'companies', company: 'companies', products: 'products', search: 'search', dashboard: 'dashboard', reports: 'dashboard', settings: 'settings', upcoming: 'upcoming', future: 'upcoming', view: 'invitations', calendar: 'invitations' };
    var target = map[view] || '';
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-view') === target);
    }
    var fab = document.getElementById('fab');
    if (fab) fab.classList.toggle('hidden', !S.activeProfileId || view === 'onboarding' || view === 'invitation');
  }

  /* ---------------- language ---------------- */
  function currentLang() {
    var d = null;
    try { d = data(); } catch (e) { d = null; }
    return (d && d.settings && d.settings.lang) || 'ar';
  }

  /* The shell strings (header title, tab labels, button text) live in the HTML in
     Arabic. Translating them in place used to destroy the Arabic original, so
     switching back left English behind. Every translated node now keeps its
     original and the original is put back before translating again. */
  var LANG_ROOTS = ['view', 'tabs', 'topbar', 'modal-root'];

  function langRoots() {
    return LANG_ROOTS.map(function (id) { return document.getElementById(id); }).filter(Boolean);
  }

  function restoreOriginals(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      if (n.__orig !== undefined) { n.nodeValue = n.__orig; delete n.__orig; }
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-i18n-orig]'), function (el) {
      el.textContent = el.getAttribute('data-i18n-orig');
      el.removeAttribute('data-i18n-orig');
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-i18n-attrs]'), function (el) {
      var saved;
      try { saved = JSON.parse(el.getAttribute('data-i18n-attrs')); } catch (e) { saved = null; }
      if (saved) Object.keys(saved).forEach(function (k) { el.setAttribute(k, saved[k]); });
      el.removeAttribute('data-i18n-attrs');
    });
  }

  function applyLanguage() {
    var lang = currentLang();
    I18N.setLang(lang);
    var dir = I18N.dirFor(lang);
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', dir);
    document.body.setAttribute('data-lang', lang);
    /* Bilingual sub-labels ("اللغة Language", "شركة Companies") would repeat
       themselves in English mode, so the English half is hidden there and put
       back when the app is Arabic again. */
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n-hidden]'), function (el) {
      el.style.display = '';
      el.removeAttribute('data-i18n-hidden');
    });
    var brandSub = document.querySelector('.brand-sub');
    if (brandSub) brandSub.style.display = '';
    /* back to the Arabic source first, so a second switch is identical to the first */
    langRoots().forEach(restoreOriginals);
    /* He reads Arabic. The little English half of a bilingual label ("شركة
       Companies", "اللغة Language") is hidden in Arabic mode as well, so no screen
       carries English subtitles; his own names are never touched. */
    var hideIfEnglish = function (el) {
      if (/[\u0600-\u06FF]/.test(el.textContent)) return;
      el.style.display = 'none';
      el.setAttribute('data-i18n-hidden', '1');
    };
    Array.prototype.forEach.call(document.querySelectorAll('.setting-title span:not(.engine-name), .section-title small, .kpi-label small, .kpi-label span, .chart-title small'), hideIfEnglish);
    if (lang === 'ar') return;
    if (brandSub) brandSub.style.display = 'none';
    var roots = langRoots();
    var translate = function (s) { return I18N.translateChrome(s); };
    /* Everything he typed himself is marked dir="auto", so leave those subtrees
       alone: his company names, products and notes must never be rewritten. */
    var isUserData = function (node) {
      var el = node.parentNode;
      while (el && el !== document.body) {
        if (el.getAttribute && el.getAttribute('dir') === 'auto') return true;
        if (el.tagName === 'OPTION') return true;   /* select options carry his data */
        var tokens = ((el.className && String(el.className)) || '').split(/\s+/);
        var DATA_CLASSES = ['company-name', 'co-cost-name', 'rank-name', 'prod-name',
          'detail-value', 'ci-v', 'yb-name', 'sp-amount', 'sp-sub', 'lg-item', 'avatar',
          'company-products', 'company-count', 'company-cost', 'pin-product', 'pin-company',
          'inv-company', 'inv-main-product', 'inv-other-products', 'inv-promo-name', 'inv-notes',
          'prod-co', 'sp-total-v'];
        for (var d = 0; d < tokens.length; d++) if (DATA_CLASSES.indexOf(tokens[d]) >= 0) return true;
        el = el.parentNode;
      }
      return false;
    };
    roots.forEach(function (root) {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (n) {
        if (isUserData(n)) return;
        var done = translate(n.nodeValue);
        if (done === n.nodeValue) return;
        if (n.__orig === undefined) n.__orig = n.nodeValue;
        n.nodeValue = done;
      });
      /* Some labels are split across several text nodes; translate those whole. */
      Array.prototype.forEach.call(root.querySelectorAll('button, .result-count, .section-title, .chart-title, .kpi-label, .setting-sub, .hint, .h-sub, .empty p'), function (el) {
        if (el.children.length) return;
        var raw = el.textContent;
        if (!/[\u0600-\u06FF]/.test(raw)) return;
        if (el.closest('[dir="auto"]') && !el.matches('.h-sub')) return;
        var done = translate(raw);
        if (done === raw) return;
        if (!el.hasAttribute('data-i18n-orig')) el.setAttribute('data-i18n-orig', raw);
        el.textContent = done;
      });
      Array.prototype.forEach.call(root.querySelectorAll('[placeholder],[aria-label],[title]'), function (el) {
        var saved = null;
        ['placeholder', 'aria-label', 'title'].forEach(function (attr) {
          var v = el.getAttribute(attr);
          if (!v) return;
          var done = translate(v);
          if (done === v) return;
          if (!saved) saved = {};
          saved[attr] = v;
          el.setAttribute(attr, done);
        });
        if (saved) el.setAttribute('data-i18n-attrs', JSON.stringify(saved));
      });
    });
  }

  function render() {
    var r = route();
    var view = document.getElementById('view');
    var p = activeProfile();

    if (!p) {
      document.getElementById('topbar').style.display = 'none';
      document.getElementById('tabs').style.display = 'none';
      var slot0 = document.getElementById('sync-slot');
      if (slot0) { slot0.innerHTML = ''; slot0.style.display = 'none'; }
      var fabEl = document.getElementById('fab');
      if (fabEl) fabEl.classList.add('hidden');
      view.innerHTML = viewOnboarding();
      applyLanguage();
      return;
    }
    document.getElementById('topbar').style.display = '';
    document.getElementById('tabs').style.display = '';
    var slot = document.getElementById('sync-slot');
    if (slot) { slot.innerHTML = syncChip(); slot.style.display = ''; }
    var chip = document.getElementById('profile-chip');
    if (chip) chip.setAttribute('aria-label', bi('الإعدادات', 'Settings') + ' - ' + p.name);
    var langChip = document.getElementById('lang-chip');
    if (langChip) langChip.setAttribute('aria-label', bi('التبديل للإنجليزي', 'Switch to Arabic'));
    document.getElementById('profile-chip').title = p.name + ' - ' + p.email;

    switch (r.name) {
      case 'invitations': view.innerHTML = viewInvitations(); break;
      case 'invitation': view.innerHTML = viewForm(r.arg); break;
      case 'companies': view.innerHTML = viewCompanies(); break;
      case 'products': view.innerHTML = viewProducts(); break;
      case 'monthly': view.innerHTML = (window.Monthly ? window.Monthly.view() : ''); break;
      case 'search': view.innerHTML = viewSearch(); break;
      case 'company': view.innerHTML = viewCompany(decodeURIComponent(r.arg || '')); break;
      case 'dashboard': view.innerHTML = viewReports(); drawCharts(); break;
      case 'reports': view.innerHTML = viewReports(); drawCharts(); break;
      case 'upcoming': view.innerHTML = viewUpcoming(); break;
      case 'calendar': view.innerHTML = viewCalendar(); break;
      case 'future': view.innerHTML = viewFutureForm(r.arg); break;
      case 'view': view.innerHTML = viewInvitation(r.arg); break;
      case 'settings': view.innerHTML = viewSettings(); break;
      case 'backups': view.innerHTML = viewBackups(); break;
      default: view.innerHTML = viewHome();
    }
    setActiveTab(r.name);
    applyLanguage();
    wirePhotoInput();
    wireProductNameInputs();
    window.scrollTo(0, 0);
    renderBanner();
    if (r.name === 'backups') maybeLoadBackups();
  }

  /** Opening the copies screen reads the list once; a failure stays until it is retried. */
  function maybeLoadBackups() {
    if (ui.backups.loading) return;
    if (ui.backups.files || ui.backups.error) return;
    refreshDriveBackups();
  }

  /* ---------------- onboarding ---------------- */
  function viewOnboarding() {
    return '' +
      '<div class="onboarding">' +
      '  <div class="ob-hero">' +
      '    <div class="ob-badge"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 11h18M8.5 15.5l2.2 2.2 4.3-4.3"/></svg></div>' +
      '    <h1 class="ob-title">دعوات شركات الأدوية</h1>' +
      '    <p class="ob-sub">سجّل كل دعوة، قيّمها من ١ لـ١٠، وتابع التكاليف والشركات في مكان واحد.</p>' +
      '  </div>' +
      '  <div class="ob-points">' +
      '    <div class="ob-point"><span class="dot">١</span><div><b>سجّل ببريد Google بتاعك</b>التطبيق يفتح بعدها على دعواتك انت لوحدك.</div></div>' +
      '    <div class="ob-point"><span class="dot">٢</span><div><b>بياناتك على جهازك</b>النسخة الاحتياطية انت اللي بتختار مكانها، ولو ربطت السيرفر بتتحفظ عليه كمان.</div></div>' +
      '    <div class="ob-point"><span class="dot">٣</span><div><b>نسخة احتياطية على Drive</b>ملف واحد تقدر ترجّعه في أي وقت أو على أي جهاز.</div></div>' +
      '  </div>' +
      '  <div class="form-card">' +
      '    <div class="field"><label>بريدك</label><input type="email" id="ob-email" placeholder="name@gmail.com" inputmode="email" autocomplete="email"></div>' +
      '    <button class="btn btn-primary btn-block" data-action="create-profile">ابدأ الآن</button>' +
      '  </div>' +
      '</div>';
  }

  /* ---------------- home ---------------- */
  /* The home screen is a set of doors, in the order he gave. Every number that
     used to live here still exists - it moved to التقارير والإحصائيات, which is
     one of the doors. Nothing was removed, only moved. */
  var HOME_CARDS = [
    { view: 'monthly', ar: 'قائمة الشهر', en: 'Monthly List',
      svg: '<path d="M4 7h16"/><path d="M4 12h10"/><path d="M4 17h13"/><path d="m17 15 3 3-3 3"/>' },
    { view: 'upcoming', ar: 'الدعوات القادمة', en: 'Upcoming Invitations',
      svg: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 11h18"/><path d="m9 16 2 2 4-4"/>' },
    { view: 'products', ar: 'المنتجات', en: 'Products',
      svg: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>' },
    { view: 'companies', ar: 'الشركات', en: 'Companies',
      svg: '<path d="M3 21h18"/><path d="M5 21V6l7-3 7 3v15"/><path d="M9 10h2M13 10h2M9 14h2M13 14h2"/>' },
    { view: 'invitations', ar: 'الدعوات', en: 'Invitations',
      svg: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 11h18"/>' },
    { view: 'reports', ar: 'التقارير والإحصائيات', en: 'Reports & Analytics',
      svg: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>' },
    { view: 'settings', ar: 'الإعدادات', en: 'Settings',
      svg: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>' }
  ];

  function viewHome() {
    var cards = HOME_CARDS.map(function (c) {
      return '<button class="home-card" type="button" data-action="nav" data-view="' + c.view + '">' +
        '<span class="home-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + c.svg + '</svg></span>' +
        '<span class="home-name" dir="auto">' + c.ar + '</span>' +
        '<span class="home-en">' + c.en + '</span>' +
        '</button>';
    }).join('');
    return '<section class="section">' +
      '<div class="home-grid">' + cards + '</div>' +
      '<div style="margin-top:14px">' +
      '<button class="btn btn-primary btn-block" data-action="new-invitation">+ تسجيل دعوة</button>' +
      '</div>' +
      '</section>';
  }

  /* ---------------- التقارير والإحصائيات ---------------- */
  /* Everything the home screen used to show: the counts, the month's review, the
     latest invitations, the company and product statistics, and the monthly cost
     reports with the charts. */
  function kpiGrid(dash) {
    return '<section class="section"><div class="kpi-grid">' +
      '<div class="kpi"><div class="kpi-value">' + dash.companyCount + '</div><div class="kpi-label">' +
      bi('شركة', plural(dash.companyCount, '', '', 'company', 'companies')) + '<span>Companies</span></div></div>' +
      '<div class="kpi"><div class="kpi-value">' + dash.invitationCount + '</div><div class="kpi-label">' +
      bi('دعوة', plural(dash.invitationCount, '', '', 'invitation', 'invitations')) + '<span>Invitations</span></div></div>' +
      '<div class="kpi"><div class="kpi-value" style="font-size:15px">' + money(dash.totalCost) +
      '</div><div class="kpi-label">إجمالي التكلفة<span>Est. cost</span></div></div>' +
      '</div></section>';
  }

  /** The month's review, moved off the home screen with its arrows and its note. */
  function monthReviewCard() {
    var d = data();
    var pins = Core.pinsForMonth(d, Math.floor(ui.month / 100), ui.month % 100);
    var pinsHtml = pins.length ? pins.map(function (p) {
      var runOf = (p.months || 1) > 1
        ? '<span class="pin-run">' + bi('شهر ' + Core.pinMonthNumber(p, Math.floor(ui.month / 100), ui.month % 100) + ' من ' + p.months,
            'month ' + Core.pinMonthNumber(p, Math.floor(ui.month / 100), ui.month % 100) + ' of ' + p.months) + '</span>'
        : '';
      return '<div class="pin-row"><div style="min-width:0"><div class="pin-product" dir="auto">' + esc(p.product) + '</div>' + runOf +
        (p.company ? '<div class="pin-company" dir="auto">' + esc(p.company) + '</div>' : '') + '</div>' +
        '<button class="pin-del" data-action="unpin" data-id="' + esc(p.id) + '">إزالة</button></div>';
    }).join('') : '<div class="empty" style="padding:14px 6px"><p>مفيش منتجات مثبتة للشهر ده</p>' +
      '<p class="sub">روح تاب «المنتجات» ودوس «ثبّت» جنب أي منتج</p>' +
      '<button class="btn btn-outline" style="margin-top:8px" data-action="nav" data-view="products">افتح المنتجات</button></div>';
    return '<section class="section">' +
      '<div class="card month-card">' +
      '<div class="month-head">' +
      '<div class="title-stack"><div class="section-title">قائمة مراجعة الشهر</div>' +
      '<div class="sub-line">منتجات مثبتة من كل الشركات</div></div>' +
      '<div class="month-nav">' +
      '<button class="icon-btn" data-action="month-prev" aria-label="الشهر السابق">›</button>' +
      '<div class="month-label">' + monthLabel(ui.month) + '</div>' +
      '<button class="icon-btn" data-action="month-next" aria-label="الشهر التالي">‹</button>' +
      '</div></div>' +
      '<div class="pin-list">' + pinsHtml + '</div>' +
      '<div class="month-note">قائمة تذكير للمراجعة فقط، منفصلة عن الدعوات وتكاليفها. قرار وصف الدوا بيفضل حسب حالة المريض.</div>' +
      '</div></section>';
  }

  function recentInvitationsCard() {
    var d = data();
    var recent = Core.sortByDateDesc(d.invitations).slice(0, 4);
    var html = recent.length ? recent.map(invCard).join('') :
      '<div class="empty"><div class="big">+</div><p>لسه مفيش دعوات مسجّلة</p><p class="sub">ابدأ بتسجيل أول دعوة</p></div>';
    return '<section class="section">' +
      '<div class="section-head"><div class="section-title">أحدث الدعوات</div>' +
      '<a class="section-link" href="#invitations">الكل</a></div>' + html + '</section>';
  }

  /** How often each product name appears in his invitations, most used first. */
  function productStatsCard() {
    var d = data();
    var counts = {}, order = [];
    (d.invitations || []).forEach(function (inv) {
      var names = [];
      if (inv.mainProduct) names.push(inv.mainProduct);
      String(inv.otherProducts || '').split(/[،,]/).forEach(function (n) { n = n.trim(); if (n) names.push(n); });
      (inv.promoProducts || []).forEach(function (x) {
        var n = typeof x === 'string' ? x : (x && x.name) || '';
        if (n) names.push(n);
      });
      names.forEach(function (n) {
        var k = String(n).trim().toLowerCase();
        if (!k) return;
        if (!counts[k]) { counts[k] = { name: String(n).trim(), n: 0 }; order.push(k); }
        counts[k].n++;
      });
    });
    order.sort(function (a, b) { return counts[b].n - counts[a].n; });
    var max = order.length ? counts[order[0]].n : 1;
    var rows = order.slice(0, 12).map(function (k) {
      var r = counts[k];
      return '<div class="bar-row"><div class="bar-top"><span dir="auto">' + esc(r.name) + '</span><span>' + r.n + '</span></div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + Math.round((r.n / max) * 100) + '%"></div></div></div>';
    }).join('');
    var all = Core.allProducts(d).length;
    return '<section class="section"><div class="card card-tight">' +
      '<div class="chart-title">إحصائيات المنتجات</div>' +
      '<div class="hint" style="margin:-2px 0 8px">' + all + ' منتج في دعواتك. الأكثر ذكرًا فوق.</div>' +
      (rows || '<div class="empty" style="padding:12px"><p>مفيش منتجات مسجّلة</p></div>') +
      '</div></section>';
  }

  function viewReports() {
    var d = data();
    var nowYear = new Date().getFullYear();
    var dash = Core.dashboard(d.invitations, { years: ui.dashYears, nowYear: nowYear, company: ui.dashCompany });
    return '<section class="section"><div class="card card-tight" style="text-align:center">' +
      '<div class="section-title">التقارير والإحصائيات</div>' +
      '<div class="sub-line">Reports &amp; Analytics</div>' +
      '</div></section>' +
      kpiGrid(dash) +
      monthReviewCard() +
      recentInvitationsCard() +
      productStatsCard() +
      viewDashboard(true);
  }

  function upcomingStrip(d) {
    var today = Core.todayISO();
    var list = (d.future || []).filter(function (f) { return f.date >= today; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!list.length) return '';
    var next = list[0];
    return '<section class="section">' +
      '<div class="card card-tight next-up" data-action="nav" data-view="upcoming">' +
      '<div class="section-title" style="font-size:12.5px">أقرب دعوة قادمة</div>' +
      '<div class="next-up-line"><span dir="auto">' + esc(next.packaging || next.location || 'بدون تفاصيل') + '</span>' +
      '<span class="pill pill-date">' + esc(fmtDate(next.date)) + '</span></div>' +
      (list.length > 1 ? '<div class="pin-company">' + (currentLang() === 'ar' ? 'و' + (list.length - 1) + ' دعوة قادمة كمان' : '+' + (list.length - 1) + ' more upcoming') + '</div>' : '') +
      '</div></section>';
  }

  /* ---------------- products ---------------- */
  function viewProducts() {
    var d = data();
    var all = Core.allProducts(d);
    var q = (ui.productSearch || '').toLowerCase();
    var list = q ? all.filter(function (x) {
      return (x.product + ' ' + x.company).toLowerCase().indexOf(q) >= 0;
    }) : all;

    var month = Math.floor(ui.month / 100) + '/' + (ui.month % 100);
    var pinned = {};
    Core.pinsForMonth(d, Math.floor(ui.month / 100), ui.month % 100).forEach(function (p) {
      pinned[p.product.toLowerCase()] = true;
    });

    var rows = list.map(function (x) {
      var isPinned = !!pinned[x.product.toLowerCase()];
      return '<div class="prod-row">' +
        '<div class="prod-main">' +
        '<div class="prod-name" dir="auto">' + esc(x.product) + '</div>' +
        '<div class="prod-co" dir="auto">' + (x.company ? esc(x.company) : 'بدون شركة') + '</div>' +
        '</div>' +
        (isPinned ? '<span class="prod-pinned">مثبّت ✓</span>' : '') +
        (isPinned
          ? '<button class="prod-pin prod-unpin" data-action="unpin-product" data-company="' + esc(x.company) + '" data-product="' + esc(x.product) + '">شيل التثبيت</button>'
          : '<button class="prod-pin" data-action="pin-product" data-company="' + esc(x.company) + '" data-product="' + esc(x.product) + '">ثبّت</button>') +
        '</div>';
    }).join('');

    return '' +
      '<section class="section">' +
      '  <div class="search-wrap">' +
      '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
      '    <input type="text" id="prod-search" placeholder="ابحث باسم المنتج أو الشركة" value="' + esc(ui.productSearch || '') + '">' +
      '  </div>' +
      '  <div class="result-count">' + (q ? list.length + ' منتج مطابق' : 'كل المنتجات: ' + list.length) + '</div>' +
      '  <div class="hint" style="margin-bottom:10px">دوس «ثبّت» جنب المنتج عشان يظهر في قائمة مراجعة الشهر على الرئيسية</div>' +
      (list.length ? rows :
        '<div class="empty"><div class="big">📦</div><p>مفيش منتجات لسه</p>' +
        '<p class="sub">المنتجات بتيجي من الدعوات اللي بتسجّلها ومن بيانات الشركات</p></div>') +
      '</section>';
  }

  /* ---------------- search ---------------- */
  function viewSearch() {
    var d = data();
    var res = Core.searchAll(d, { text: ui.sText, from: ui.sFrom, to: ui.sTo });
    var invHtml = res.invitations.slice(0, 40).map(invCard).join('');
    var spHtml = res.sponsorships.map(function (s) {
      var sub = s.kind === 'cash'
        ? (Core.SPONSOR_FREQ[s.frequency] || 'مرة واحدة') + ' • فلوس'
        : (s.category || '') + ' • حاجة';
      return '<div class="sp-row"><div class="sp-main"><div class="sp-amount" dir="auto">' + esc(s.company || 'بدون شركة') + '</div>' +
        '<div class="sp-sub" dir="auto">' + esc(s.label) + ' — ' + esc(sub) + '</div></div>' +
        '<div class="sp-amount">' + money(s.amount) + '</div></div>';
    }).join('');
    var fromISO = Core.parseDateInput(ui.sFrom), toISO = Core.parseDateInput(ui.sTo);
    var rangeText = (ui.sFrom || ui.sTo)
      ? 'من ' + (fromISO ? fmtDate(fromISO) : 'البداية') + ' لـ ' + (toISO ? fmtDate(toISO) : 'النهاية')
      : 'كل التواريخ';
    return '' +
      '<section class="section">' +
      '  <div class="search-wrap">' +
      '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
      '    <input type="text" id="s-text" placeholder="شركة، منتج، مكان، أو حاجة أخدتها" value="' + esc(ui.sText) + '">' +
      '  </div>' +
      '  <div class="s-range">' +
      '    <div class="field"><label>من تاريخ</label>' +
      '      <input type="text" id="s-from" inputmode="numeric" placeholder="01/01/2026" value="' + esc(ui.sFrom) + '"></div>' +
      '    <div class="field"><label>لتاريخ</label>' +
      '      <input type="text" id="s-to" inputmode="numeric" placeholder="31/12/2026" value="' + esc(ui.sTo) + '"></div>' +
      '  </div>' +
      '  <div class="hint" style="margin:-4px 0 10px">التواريخ يوم/شهر/سنة، وتقدر تكتبها بأرقام عربية. سيب الخانات فاضية لكل التواريخ.</div>' +
      '  <div class="result-count">' + res.invitations.length + ' ' + plural(res.invitations.length, 'دعوة', 'دعوات', 'invitation', 'invitations') + ' • ' + res.sponsorships.length + ' ' + plural(res.sponsorships.length, 'رعاية', 'رعايات', 'sponsorship', 'sponsorships') + ' • ' + rangeText + '</div>' +
      '  <div class="section-title" style="margin:6px 0 8px">الدعوات</div>' +
      (invHtml || '<div class="empty" style="padding:14px"><p>مفيش دعوات مطابقة</p></div>') +
      '  <div class="section-title" style="margin:16px 0 8px">الرعاية</div>' +
      '  <div class="card card-tight">' + (spHtml || '<div class="hint">مفيش رعاية مطابقة</div>') + '</div>' +
      '</section>';
  }

  /* ---------------- invitation card ---------------- */
  function repRows(list) {
    var vals = Array.isArray(list) ? list.slice() : [];
    if (!vals.length) vals = [{ name: '', phone: '' }];
    return vals.map(function (r, i) {
      r = r || {};
      return '<div class="rep-row">' +
        '<input type="text" class="rep-name" value="' + esc(r.name || '') + '" placeholder="اسم المندوب ' + (i + 1) + '">' +
        '<input type="tel" class="rep-phone" inputmode="tel" value="' + esc(r.phone || '') + '" placeholder="01xxxxxxxxx">' +
        (i > 0 ? '<button type="button" class="promo-del" data-action="remove-rep-row" aria-label="حذف">✕</button>' : '') +
        '</div>';
    }).join('');
  }

  function promoRows(list) {
    var vals = Array.isArray(list) ? list.slice() : [];
    if (!vals.length) vals = [''];
    return vals.map(function (v, i) {
      return '<div class="promo-row">' +
        '<input type="text" class="promo-input" list="dl-products" value="' + esc(v || '') + '" placeholder="اسم المنتج ' + (i + 1) + '">' +
        (i > 0 ? '<button type="button" class="promo-del" data-action="remove-promo-row" aria-label="حذف">✕</button>' : '') +
        '</div>';
    }).join('');
  }

  function repDetailRows(inv) {
    var reps = Core.repList(inv);
    if (!reps.length) return '';
    return reps.map(function (r, i) {
      var label = reps.length === 1 ? 'اسم المندوب الطبي' : 'المندوب ' + (i + 1);
      var html = '<div class="detail-row"><div class="detail-label">' + label +
        (i === 0 ? ' <span style="opacity:.7">Medical rep</span>' : '') + '</div>';
      html += '<div class="detail-value" dir="auto">' + esc(r.name || '—');
      if (r.phone) {
        var tel = String(r.phone).replace(/[^0-9+]/g, '');
        html += ' <a class="rep-phone-link" href="tel:' + esc(tel) + '" dir="ltr">' + esc(r.phone) + '</a>';
      }
      return html + '</div></div>';
    }).join('');
  }

  function promoDetailRows(inv) {
    var promo = Core.promoList(inv);
    if (!promo.length) return '';
    if (promo.length === 1) return detailRow('المنتج المطلوب ترويجه', 'Product to promote', promo[0]);
    return promo.map(function (p, i) {
      return detailRow('منتج مطلوب ترويجه ' + (i + 1), i === 0 ? 'Product to promote' : '', p);
    }).join('');
  }

  function invTags(inv) {
    var promo = Core.promoList(inv);
    var promoHtml = promo.length
      ? '<div class="inv-promo">' +
        '<span class="inv-promo-label">ترويج</span>' +
        '<span class="inv-promo-name" dir="auto">' + esc(promo.join('، ')) + '</span>' +
        '</div>'
      : '';
    var topHtml = inv.topProduct
      ? '<div class="inv-tags"><span class="inv-tag">أشهر منتج: <b dir="auto">' + esc(inv.topProduct) + '</b></span></div>'
      : '';
    return promoHtml + topHtml;
  }

  function invCard(inv) {
    var rating = inv.rating
      ? '<div class="rating">' + inv.rating + '/10<small>رضاك</small></div>'
      : '<div class="rating none">بدون تقييم</div>';
    var main = inv.mainProduct ? '<div class="inv-main-product" dir="auto">' + esc(inv.mainProduct) + '</div>' : '';
    var others = inv.otherProducts
      ? '<div class="inv-other-products" dir="auto">' + esc(inv.otherProducts) + '</div>'
      : '';
    return '' +
      '<div class="inv" data-action="open-invitation" data-id="' + esc(inv.id) + '">' +
      '  <div class="inv-top">' +
      '    <div class="inv-products">' +
      (main || '<div class="inv-main-product" dir="auto">' + esc(Core.promoList(inv)[0] || inv.company || inv.otherProducts || 'دعوة') + '</div>') +
      others +
      (inv.company ? '      <div class="inv-company" dir="auto">' + esc(inv.company) + '</div>' : '') +
      invTags(inv) +
      '    </div>' + rating +
      '  </div>' +
      productPhotoStrip(inv) +
      '  <div class="inv-meta">' +
      '    <span class="pill pill-date">' + esc(fmtDate(inv.date)) + '</span>' +
      (inv.location ? '<span class="pill pill-loc" dir="auto">' + esc(inv.location) + '</span>' : '') +
      '    <span class="pill pill-cost">' + money(inv.cost) + '</span>' +
      (inv.rep ? '<span class="pill" dir="auto">' + esc(inv.rep) + '</span>' : '') +
      '  </div>' +
      (inv.notes ? '<div class="inv-notes" dir="auto">' + esc(inv.notes) + '</div>' : '') +
      '  <div class="inv-actions">' +
      '    <button data-action="edit-invitation" data-id="' + esc(inv.id) + '">تعديل</button>' +
      '    <button class="del" data-action="delete-invitation" data-id="' + esc(inv.id) + '">حذف</button>' +
      '    <button class="add" data-action="add-invitation-for" data-name="' + esc(inv.company || Core.groupLabel(inv) || '') + '">' + bi('إضافة دعوة', 'Add an invitation') + '</button>' +
      '  </div>' +
      '</div>';
  }

  /* ---------------- invitations list ---------------- */
  /* ---------------- duplicates ----------------
     The same visit can end up on the server under two ids (a different id seed, or
     a batch that was refused and retried). Pulling that back used to add a second
     card. Merging now recognises the twin and skips it, and this finds the copies
     that were already made so he can clear them - after seeing exactly what goes. */
  function invContentKey(inv) {
    var f = function (v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); };
    return [f(inv.company), f(inv.date), f(inv.mainProduct), f(inv.otherProducts),
      String(Number(inv.cost) || 0), f(inv.location)].join('|');
  }

  /** Groups of two or more invitations that say exactly the same thing. */
  function dupeGroups() {
    var d = data();
    var by = {}, order = [];
    (d.invitations || []).forEach(function (inv) {
      if (!inv || !inv.id) return;
      var k = invContentKey(inv);
      if (!by[k]) { by[k] = []; order.push(k); }
      by[k].push(inv);
    });
    return order.map(function (k) { return by[k]; }).filter(function (g) { return g.length > 1; });
  }

  /** The one that stays: the oldest record, so the copy he made first is the one kept. */
  function keeperOf(group) {
    return group.slice().sort(function (a, b) {
      var aw = Date.parse(a.createdAt || a.updatedAt || '') || 0;
      var bw = Date.parse(b.createdAt || b.updatedAt || '') || 0;
      if (aw !== bw) return aw - bw;
      return String(a.id) < String(b.id) ? -1 : 1;
    })[0];
  }

  function openDupePreview() {
    var groups = dupeGroups();
    if (!groups.length) { toast(bi('مفيش دعوات مكررة', 'No duplicates')); return; }
    var extra = 0;
    var rows = groups.map(function (g) {
      var keep = keeperOf(g);
      var gone = g.filter(function (x) { return x.id !== keep.id; });
      extra += gone.length;
      return '<div class="ml-preview-row"><b dir="auto">' + esc(keep.company || 'بدون شركة') + '</b>' +
        '<div class="ml-preview-brands">' + esc(fmtDate(keep.date)) + ' • ' + money(keep.cost) +
        (keep.mainProduct ? ' • ' + esc(keep.mainProduct) : '') + '</div>' +
        '<div class="hint">' + g.length + ' ' + bi('نسخة — هيفضل واحدة ويتشال', 'copies - one stays,') + ' ' + gone.length + '</div></div>';
    }).join('');
    openModal('<h3>' + bi('دعوات مكررة', 'Duplicate invitations') + '</h3>' +
      '<p class="modal-sub">' + bi('النسخ دي نفس الدعوة بالظبط (نفس الشركة والتاريخ والمنتج والتكلفة والمكان). هيفضل أقدم واحد من كل مجموعة، والباقي يروح سلة المحذوفات — مش بيتمسح خالص.',
        'These copies are the same invitation (same company, date, product, cost and place). The oldest of each group stays; the rest go to the deleted list - nothing is destroyed.') + '</p>' +
      '<div class="ml-preview">' + rows + '</div>' +
      '<p class="modal-sub">' + bi('هيتشال ' + extra + ' نسخة.', extra + ' copies will be removed.') + '</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="dupes-clean">' +
      bi('شيل المكرر', 'Remove the duplicates') + '</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function cleanDupes() {
    var groups = dupeGroups();
    var removed = 0;
    groups.forEach(function (g) {
      var keep = keeperOf(g);
      g.forEach(function (inv) {
        if (inv.id === keep.id) return;
        /* the copy that came from the server keeps its server id, so its row on the
           server is tombstoned with it instead of coming back on the next pull */
        if (Array.isArray(inv.serverIds) && inv.serverIds.length) {
          var d0 = data();
          (d0.invitations || []).forEach(function (x) { if (x.id === keep.id) x.serverIds = inv.serverIds; });
        }
        if (Core.deleteInvitation(data(), inv.id)) removed++;
      });
    });
    Store.save();
    markDirty();
    scheduleFlush(1200);
    closeModal();
    clearError();
    render();
    toast(bi('اتشال ' + removed + ' نسخة مكررة، والباقي زي ما هو', removed + ' duplicates removed'));
  }

  function viewInvitations() {
    var d = data();
    var results = Core.sortByDateDesc(Core.searchInvitations(d.invitations, ui.search));
    var total = 0;
    results.forEach(function (i) { total += i.cost; });
    return '' +
      '<section class="section">' +
      '  <div class="search-wrap">' +
      '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
      '    <input type="text" id="search-input" placeholder="ابحث بالشركة أو المنتج" value="' + esc(ui.search) + '">' +
      '  </div>' +
      '  <div class="result-count">' + (ui.search ? results.length + ' دعوة مطابقة' : 'كل الدعوات: ' + results.length) +
      (results.length ? ' • ' + money(total) : '') + '</div>' +
      '  <button class="btn btn-primary btn-block" style="margin-bottom:12px" data-action="new-invitation">+ تسجيل دعوة جديدة</button>' +
      (dupeGroups().length ? '  <button class="btn btn-outline btn-block" style="margin-bottom:12px" data-action="dupes-preview">' +
        bi('في دعوات مكررة — شوفها قبل ما تتمسح', 'There are duplicates - review them first') + ' (' + dupeGroups().length + ')</button>' : '') +
      (results.length ? results.map(invCard).join('') :
        '<div class="empty"><div class="big">🔍</div><p>' + (ui.search ? 'مفيش دعوات مطابقة للبحث' : 'لسه مفيش دعوات') + '</p>' +
        '<p class="sub">' + (ui.search ? 'جرّب اسم شركة أو منتج تاني' : 'اضغط + لتسجيل أول دعوة') + '</p></div>') +
      fulfilledSection(d) +
      '</section>';
  }

  /* ---------------- invitation detail ---------------- */
  function detailRow(label, labelEn, value) {
    if (value === null || value === undefined || value === '') return '';
    return '<div class="detail-row"><div class="detail-label">' + label +
      (labelEn ? ' <span style="opacity:.7">' + labelEn + '</span>' : '') + '</div>' +
      '<div class="detail-value" dir="auto">' + esc(value) + '</div></div>';
  }

  function viewInvitation(id) {
    var d = data();
    var inv = null;
    d.invitations.forEach(function (i) { if (i.id === id) inv = i; });
    if (!inv) {
      return '<section class="section"><div class="empty"><p>مش لاقي الدعوة دي</p>' +
        '<p class="sub">يمكن اتحذفت</p></div></section>';
    }
    var rating = inv.rating ? inv.rating + '/10' : 'بدون تقييم';
    return '' +
      '<section class="section">' +
      '  <button class="section-link" data-action="nav" data-view="invitations" style="margin-bottom:8px;display:inline-block">‹ كل الدعوات</button>' +
      '  <div class="detail-card">' +
      '    <div class="detail-head">' +
      '      <div style="min-width:0">' +
      '        <div class="detail-title" dir="auto">' + esc(inv.mainProduct || inv.company) + '</div>' +
      (inv.mainProduct ? '        <div class="detail-sub" dir="auto">' + esc(inv.company) + '</div>' : '') +
      '      </div>' +
      '      <div class="rating' + (inv.rating ? '' : ' none') + '">' + esc(rating) + (inv.rating ? '<small>رضاك</small>' : '') + '</div>' +
      '    </div>' +
      detailRow('اسم الشركة', 'Company', inv.company) +
      detailRow('المنتج الرئيسي', 'Main product', inv.mainProduct) +
      detailRow('المنتجات الأخرى', 'Other products', inv.otherProducts) +
      promoDetailRows(inv) +
      detailRow('المنتج الأشهر', 'Best-known product', inv.topProduct) +
      repDetailRows(inv) +
      productPhotoRows(inv) +
      detailRow('تاريخ الدعوة', 'Date', fmtDate(inv.date)) +
      detailRow('مكان الدعوة', 'Location', inv.location) +
      detailRow('التكلفة المتوقعة', 'Cost', money(inv.cost)) +
      detailRow('رضاك عن الدعوة', 'Rating', inv.rating ? inv.rating + ' / 10' : '') +
      (inv.notes ? '<div class="detail-row" style="display:block"><div class="detail-label">ملاحظاتك <span style="opacity:.7">Notes</span></div>' +
        '<div class="detail-notes" dir="auto">' + esc(inv.notes) + '</div></div>' : '') +
      '  </div>' +
      '  <div class="btn-row" style="margin-top:12px">' +
      '    <button class="btn btn-primary" data-action="edit-invitation" data-id="' + esc(inv.id) + '">تعديل الدعوة</button>' +
      '    <button class="btn btn-outline" data-action="same-company-invitation" data-id="' + esc(inv.id) + '">+ دعوة لنفس الشركة</button>' +
      '    <button class="btn btn-outline" data-action="nav" data-view="invitations">رجوع</button>' +
      '  </div>' +
      '  <button class="btn btn-danger btn-block" style="margin-top:10px" data-action="delete-invitation" data-id="' + esc(inv.id) + '">حذف الدعوة</button>' +
      '</section>';
  }

  /* ---------------- form ---------------- */
  /** Start a new invitation that carries the company (and its products/reps) over. */
  function seedSameCompany(id) {
    var d = data();
    var inv = null;
    d.invitations.forEach(function (i) { if (i.id === id) inv = i; });
    if (!inv) { toast('مش لاقي الدعوة دي'); return; }
    var c = Core.findCompany(d, inv.company);
    var draft = newDraft();
    draft.company = inv.company || '';
    draft.mainProduct = (c && c.mainProduct) || inv.mainProduct || '';
    draft.otherProducts = (c && c.otherProducts) || inv.otherProducts || '';
    draft.topProduct = inv.topProduct || '';
    draft.promoProducts = Core.promoList(inv).length ? Core.promoList(inv).slice() : [''];
    draft.reps = Core.repList(inv).length
      ? Core.repList(inv).map(function (r) { return { name: r.name, phone: r.phone }; })
      : [{ name: '', phone: '' }];
    draft.date = Core.todayISO();
    draft.location = '';
    draft.cost = '';
    draft.notes = '';
    draft.rating = null;
    ui.draft = draft;
    go('invitation/new');
  }

  function newDraft() {
    return { id: null, company: '', reps: [{ name: '', phone: '' }], mainProduct: '', otherProducts: '', promoProducts: [''], topProduct: '', date: Core.todayISO(), location: '', cost: '', notes: '', rating: null };
  }

  function viewForm(arg) {
    var d = data();
    var editing = arg && arg !== 'new';
    if (!ui.draft || (editing && ui.draft.id !== arg) || (!editing && ui.draft.id)) {
      if (editing) {
        var found = null;
        d.invitations.forEach(function (i) { if (i.id === arg) found = i; });
        ui.draft = found ? JSON.parse(JSON.stringify(found)) : newDraft();
      } else {
        ui.draft = newDraft();
      }
    }
    var f = ui.draft;
    if (!Array.isArray(f.promoProducts) || !f.promoProducts.length) f.promoProducts = [''];
    if (!Array.isArray(f.reps) || !f.reps.length) f.reps = [{ name: f.rep || '', phone: '' }];
    var companyNames = d.companies.map(function (c) { return c.name; });
    var allProducts = [];
    d.companies.forEach(function (c) {
      Core.companyProducts(d, c.name).forEach(function (p) { if (allProducts.indexOf(p) < 0) allProducts.push(p); });
    });
    var locs = LOCATIONS.slice();
    d.invitations.forEach(function (i) { if (i.location && locs.indexOf(i.location) < 0) locs.push(i.location); });

    function dl(id, arr) {
      return '<datalist id="' + id + '">' + arr.map(function (x) { return '<option value="' + esc(x) + '"></option>'; }).join('') + '</datalist>';
    }

    var ratingChips = '';
    for (var i = 1; i <= 10; i++) {
      ratingChips += '<button type="button" class="rating-opt' + (f.rating === i ? ' on' : '') + '" data-action="set-rating" data-value="' + i + '">' + i + '</button>';
    }
    ratingChips += '<button type="button" class="rating-opt clear' + (f.rating === null || f.rating === '' ? ' on' : '') + '" data-action="set-rating" data-value="">بدون تقييم</button>';

    return '' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">' + (editing ? 'تعديل الدعوة' : 'دعوة جديدة') +
      '</div></div>' +
      '  <div class="form-card">' +
      '    <div class="field" id="f-company"><label>اسم الشركة <span class="opt-tag">اختياري</span></label>' +
      '      <input type="text" id="in-company" list="dl-companies" value="' + esc(f.company) + '" placeholder="مثال: شركة النيل للأدوية">' +
      '      <div class="hint">مش لازم — تقدر تسجّل بالمنتج وتضيف اسم الشركة بعدين</div></div>' +
      '    <div class="field"><label>المندوبين الطبيين</label>' +
      '      <div id="rep-rows">' + repRows(f.reps) + '</div>' +
      '      <button type="button" class="btn btn-outline btn-block" style="margin-top:8px" data-action="add-rep-row">+ أضف مندوب تاني</button>' +
      '      <div class="hint">لحد تلاتة — كل واحد باسمه ورقم تليفونه</div></div>' +
      '    <div class="field"><label>المنتج الرئيسي</label>' +
      '      <input type="text" id="in-mainProduct" list="dl-products" value="' + esc(f.mainProduct) + '"></div>' +
      '    <div class="field"><label>' + bi('صور المنتجات', 'Product photos') + '</label>' +
      '      <div id="product-photos" data-names="">' + productPhotoListHtml() + '</div>' +
      '      <input type="file" id="photo-input" accept="image/*" style="display:none">' +
      '    </div>' +
      '    <div class="field"><label>المنتجات الأخرى</label>' +
      '      <input type="text" id="in-otherProducts" value="' + esc(f.otherProducts) + '" placeholder="منتج، منتج">' +
      '      <div class="hint">افصل بين المنتجات بفاصلة</div></div>' +
      '    <div class="field"><label>المنتجات المطلوب ترويجها</label>' +
      '      <div id="promo-rows">' + promoRows(f.promoProducts) + '</div>' +
      '      <button type="button" class="btn btn-outline btn-block" style="margin-top:8px" data-action="add-promo-row">+ أضف منتج تاني</button>' +
      '      <div class="hint">منتج أو اتنين أو تلاتة — كل واحد في خانة</div></div>' +
      '    <div class="field"><label>المنتج الأشهر للشركة</label>' +
      '      <input type="text" id="in-topProduct" list="dl-products" value="' + esc(f.topProduct || '') + '" placeholder="المنتج المشهور بتاع الشركة"></div>' +
      '    <div class="field" id="f-identity"><div class="field-error">اكتب اسم الشركة أو اسم منتج واحد على الأقل</div></div>' +
      '    <div class="field" id="f-date"><label>تاريخ الدعوة</label>' +
      '      <input type="text" id="in-date" inputmode="numeric" placeholder="25/12/2026" value="' + esc(f.date ? Core.formatDMY(f.date) : '') + '">' +
      '      <div class="hint">يوم/شهر/سنة — مثال 25/12/2026</div>' +
      '      <div class="field-error">اكتب التاريخ بصيغة يوم/شهر/سنة</div></div>' +
      '    <div class="field"><label>مكان الدعوة</label>' +
      '      <input type="text" id="in-location" list="dl-locations" value="' + esc(f.location) + '" placeholder="مثال: فندق في القاهرة"></div>' +
      '    <div class="field"><label>التكلفة المتوقعة</label>' +
      '      <input type="number" id="in-cost" inputmode="decimal" min="0" step="any" value="' + esc(f.cost) + '" placeholder="0">' +
      '      <div class="hint">بالجنيه المصري</div></div>' +
      '    <div class="field"><label>رضاك عن الدعوة</label>' +
      '      <div class="rating-grid">' + ratingChips + '</div></div>' +
      '    <div class="field"><label>ملاحظاتك</label>' +
      '      <textarea id="in-notes" placeholder="أي تفاصيل تحب تفتكرها">' + esc(f.notes) + '</textarea></div>' +
      '    <div class="btn-row">' +
      '      <button class="btn btn-primary" data-action="save-invitation">حفظ</button>' +
      '      <button class="btn btn-outline" data-action="cancel-form">إلغاء</button>' +
      '    </div>' +
      (editing ? '<button class="btn btn-danger btn-block" style="margin-top:10px" data-action="delete-invitation" data-id="' + esc(f.id) + '">حذف الدعوة</button>' : '') +
      '  </div>' +
      dl('dl-companies', companyNames) + dl('dl-products', allProducts) + dl('dl-locations', locs) +
      '</section>';
  }

  function readForm() {
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    /* a second press of save lands after the first one already left the form;
       there is no draft then, and nothing to read or write */
    if (!ui.draft) ui.draft = newDraft();
    ui.draft.company = v('in-company');
    ui.draft.reps = Array.prototype.map.call(document.querySelectorAll('.rep-row'), function (row) {
      return {
        name: (row.querySelector('.rep-name') || {}).value || '',
        phone: (row.querySelector('.rep-phone') || {}).value || ''
      };
    });
    ui.draft.mainProduct = v('in-mainProduct');
    ui.draft.otherProducts = v('in-otherProducts');
    ui.draft.promoProducts = Array.prototype.map.call(
      document.querySelectorAll('.promo-input'), function (el) { return el.value; });
    ui.draft.topProduct = v('in-topProduct');
    ui.draft.date = v('in-date');
    ui.draft.location = v('in-location');
    ui.draft.cost = v('in-cost');
    ui.draft.notes = v('in-notes');
    return ui.draft;
  }

  function saveForm() {
    /* one press, one row: a second tap on the same button a moment later is the
       same save, not a new one (it used to add a duplicate row) */
    var nowMs = Date.now();
    if (ui.lastFormSave && nowMs - ui.lastFormSave < 1500) return;
    if (!document.getElementById('in-mainProduct') && !document.getElementById('in-company')) return;
    var draft = readForm();
    var editing = !!draft.id;
    var iso = Core.parseDateInput(draft.date);
    var payload = {
      id: draft.id || undefined,
      company: draft.company, reps: draft.reps, mainProduct: draft.mainProduct,
      otherProducts: draft.otherProducts, promoProducts: draft.promoProducts, topProduct: draft.topProduct,
      date: iso || draft.date, location: draft.location,
      cost: draft.cost, notes: draft.notes, rating: draft.rating,
      photo: draft.photo || '', productPhotos: draft.productPhotos || {}
    };
    var res = editing ? Core.updateInvitation(data(), draft.id, payload) : Core.addInvitation(data(), payload);
    if (res.ok) ui.lastFormSave = Date.now();
    if (!res.ok) {
      var idf = document.getElementById('f-identity');
      var dt = document.getElementById('f-date');
      var noIdentity = res.errors.indexOf('identity') >= 0;
      if (idf) idf.classList.toggle('error', noIdentity);
      if (dt) dt.classList.toggle('error', res.errors.indexOf('date') >= 0);
      toast(noIdentity ? 'اكتب اسم الشركة أو اسم منتج واحد على الأقل' : 'اكتب التاريخ بصيغة يوم/شهر/سنة');
      return;
    }
    Store.save();
    ui.draft = null;
    toast(editing ? 'تم تعديل الدعوة' : 'تم تسجيل الدعوة');
    nav('invitations');
  }

  /* ---------------- companies ---------------- */
  function viewCompanies() {
    var d = data();
    var names = Core.companiesInOrder(d);

    if (!names.length) {
      return '<section class="section"><div class="empty"><div class="big">🏢</div><p>لسه مفيش شركات</p>' +
        '<p class="sub">أول ما تسجّل دعوة، الشركة تظهر هنا</p></div></section>';
    }
    var summary = Core.companiesSummary(d.invitations);
    var byName = {};
    summary.forEach(function (s) { byName[s.name] = s; });

    var cards = names.map(function (n, idx) {
      var c = Core.findCompany(d, n) || { name: n, mainProduct: '', otherProducts: '' };
      var s = byName[n] || { count: 0, totalCost: 0 };
      var products = Core.companyProducts(d, n).join('، ');
      var mine = Core.sortByDateDesc(d.invitations.filter(function (i) { return Core.groupLabel(i) === n; }));
      var blocks = mine.map(function (inv) { return companyInvBlock(inv); }).join('');
      var upOff = idx === 0, downOff = idx === names.length - 1;
      return '<div class="card card-tight company-card">' +
        '<div class="company-card-head" role="button" tabindex="0" data-action="open-company" data-name="' + esc(n) + '">' +
        '<div class="company-move">' +
        '<button class="move-btn" type="button"' + (upOff ? ' disabled aria-disabled="true"' : ' data-action="company-up"') +
        ' data-name="' + esc(n) + '" aria-label="' + bi('طلّع الشركة فوق', 'Move this company up') + '" title="' + bi('فوق', 'Up') + '">' +
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg></button>' +
        '<button class="move-btn" type="button"' + (downOff ? ' disabled aria-disabled="true"' : ' data-action="company-down"') +
        ' data-name="' + esc(n) + '" aria-label="' + bi('نزّل الشركة تحت', 'Move this company down') + '" title="' + bi('تحت', 'Down') + '">' +
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>' +
        '</div>' +
        /* the name is its own tap target as well as the header, so a tap on the name
           opens the company page on a phone even if the header's own hit area is
           covered by the move arrows */
        '<div class="company-left"><div class="company-name" role="button" tabindex="0" data-action="open-company" data-name="' + esc(n) + '" dir="auto">' + esc(n) + '</div>' +
        '<div class="company-products" dir="auto">' + esc(products || 'بدون منتجات مسجّلة') + '</div></div>' +
        '<div class="company-nums"><div class="company-count">' + s.count + '</div>' +
        '<div class="company-cost">' + money(s.totalCost) + '</div></div></div>' +
        (blocks || '<div class="pin-company" style="margin-top:8px">لسه مفيش دعوات مسجّلة للشركة دي</div>') +
        '</div>';
    }).join('');

    return '<section class="section">' +
      '<div class="section-head"><div class="section-title">الشركات</div>' +
      '<span class="result-count">' + names.length + ' شركة</span></div>' +
      cards + '</section>';
  }

  /** One invitation inside a company card: everything he recorded, plus its own actions. */
  function companyInvBlock(inv) {
    var reps = Core.repList(inv).map(function (r) { return r.name || r.phone; }).filter(Boolean).join('، ');
    var promo = Core.promoList(inv).join('، ');
    var rows = [
      ['التاريخ', fmtDate(inv.date)],
      ['المكان', inv.location],
      ['التكلفة', inv.cost ? money(inv.cost) : ''],
      ['المندوب', reps],
      ['ترويج', promo],
      ['التقييم', inv.rating ? inv.rating + '/10' : '']
    ].filter(function (r) { return r[1]; }).map(function (r) {
      return '<div class="ci-row"><span class="ci-k">' + r[0] + '</span><span class="ci-v" dir="auto">' + esc(r[1]) + '</span></div>';
    }).join('');
    return '<div class="ci-block">' +
      '<div class="ci-head" data-action="open-invitation" data-id="' + esc(inv.id) + '">' +
      '<div class="ci-title" dir="auto">' + esc(inv.mainProduct || inv.otherProducts || 'دعوة') + '</div>' +
      (inv.rating ? '<span class="ci-rating">' + inv.rating + '/10</span>' : '') +
      '</div>' + rows +
      '<div class="inv-actions" style="margin-top:8px">' +
      '<button data-action="edit-invitation" data-id="' + esc(inv.id) + '">تعديل</button>' +
      '<button class="del" data-action="delete-invitation" data-id="' + esc(inv.id) + '">حذف</button>' +
      '</div></div>';
  }

  function viewCompany(name) {
    var d = data();
    var c = Core.findCompany(d, name) || { name: name, mainProduct: '', otherProducts: '', notes: '' };
    var invs = Core.sortByDateDesc(d.invitations.filter(function (i) { return i.company === name; }));
    var total = 0;
    invs.forEach(function (i) { total += i.cost; });
    var products = Core.companyProducts(d, name);
    var avg = invs.length ? total / invs.length : 0;

    var sp = Core.sponsorshipTotals(c);
    var spCash = sp.cash.map(function (x) {
      return '<div class="sp-row"><div class="sp-main"><div class="sp-amount">' + money(x.amount) + '</div>' +
        '<div class="sp-sub">' + (Core.SPONSOR_FREQ[x.frequency] || 'مرة واحدة') + '</div></div>' +
        '<div class="sp-actions"><button data-action="edit-sponsor-cash" data-name="' + esc(name) + '" data-id="' + esc(x.id) + '">تعديل</button>' +
        '<button class="del" data-action="delete-sponsor-cash" data-name="' + esc(name) + '" data-id="' + esc(x.id) + '">حذف</button></div></div>';
    }).join('');
    var spItems = sp.items.map(function (x) {
      return '<div class="sp-row"><div class="sp-main"><div class="sp-amount" dir="auto">' + esc(x.name) + '</div>' +
        '<div class="sp-sub">' + esc(x.category) + ' • ' + money(x.price) + '</div></div>' +
        '<div class="sp-actions"><button data-action="edit-sponsor-item" data-name="' + esc(name) + '" data-id="' + esc(x.id) + '">تعديل</button>' +
        '<button class="del" data-action="delete-sponsor-item" data-name="' + esc(name) + '" data-id="' + esc(x.id) + '">حذف</button></div></div>';
    }).join('');
    var sponsorshipCard = '<div class="card card-tight" style="margin-top:12px">' +
      '<div class="chart-title">الرعاية</div>' +
      '<div class="hint" style="margin:-2px 0 8px">فلوس وحاجات بتاخدها من الشركة، محسوبة لوحدها ومنفصلة تمامًا عن تكلفة الدعوات.</div>' +
      '<div class="sp-totals">' +
      '<div class="sp-total"><div class="sp-total-v">' + money(sp.cashTotal) + '</div><div class="sp-total-k">فلوس</div></div>' +
      '<div class="sp-total"><div class="sp-total-v">' + money(sp.itemTotal) + '</div><div class="sp-total-k">قيمة حاجات</div></div>' +
      '<div class="sp-total"><div class="sp-total-v">' + money(sp.total) + '</div><div class="sp-total-k">إجمالي الرعاية</div></div>' +
      '</div>' +
      (spCash || '<div class="hint">مفيش فلوس مسجّلة</div>') +
      '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="add-sponsor-cash" data-name="' + esc(name) + '">+ فلوس من الشركة</button>' +
      '<div class="sp-sep"></div>' +
      (spItems || '<div class="hint">مفيش حاجات مسجّلة للعيادة</div>') +
      '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="add-sponsor-item" data-name="' + esc(name) + '">+ حاجة للعيادة</button>' +
      '</div>';

    var productChips = products.length ? products.map(function (p) {
      return '<span class="prod-chip" dir="auto">' + esc(p) + '<button data-action="pin-product" data-company="' + esc(name) + '" data-product="' + esc(p) + '">ثبّت في قائمة الشهر</button></span>';
    }).join('') : '<div class="hint">ضيف منتجات للشركة من دعوة أو من تعديل بيانات الشركة</div>';

    return '' +
      '<section class="section">' +
      '  <button class="section-link" data-action="nav" data-view="companies" style="margin-bottom:8px;display:inline-block">‹ كل الشركات</button>' +
      '  <div class="card">' +
      '    <div class="company-name" dir="auto" style="font-size:17px">' + esc(c.name) + '</div>' +
      '    <div class="company-products" dir="auto" style="margin-top:2px">' + esc(c.mainProduct ? 'المنتج الرئيسي: ' + c.mainProduct : 'المنتج الرئيسي غير محدد') + '</div>' +
      (c.notes ? '<div class="inv-notes" dir="auto">' + esc(c.notes) + '</div>' : '') +
      '    <div class="kpi-grid" style="margin-top:12px">' +
      '      <div class="kpi"><div class="kpi-value">' + invs.length + '</div><div class="kpi-label">' + bi('دعوة', plural(invs.length, '', '', 'invitation', 'invitations')) + '<span>Invitations</span></div></div>' +
      '      <div class="kpi"><div class="kpi-value" style="font-size:14px">' + money(total) + '</div><div class="kpi-label">إجمالي<span>Total</span></div></div>' +
      '      <div class="kpi"><div class="kpi-value" style="font-size:14px">' + money(avg) + '</div><div class="kpi-label">متوسط<span>Average</span></div></div>' +
      '    </div>' +
      '    <button class="btn btn-outline btn-block" style="margin-top:12px" data-action="edit-company" data-name="' + esc(name) + '">تعديل بيانات الشركة</button>' +
      '  </div>' +
      sponsorshipCard +
      '</section>' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">منتجات الشركة</div></div>' +
      '  <div class="card card-tight"><div class="chips">' + productChips + '</div>' +
      '  <div class="month-note">التثبيت بيدخل المنتج في قائمة مراجعة الشهر اللي تختاره في الصفحة الرئيسية.</div></div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">دعوات الشركة</div>' +
      '<span class="result-count">' + invs.length + ' ' + bi('دعوة', plural(invs.length, '', '', 'invitation', 'invitations')) + '</span></div>' +
      '<button class="btn btn-primary btn-block" style="margin-bottom:10px" data-action="add-invitation-for" data-name="' + esc(name) + '">' +
      bi('+ إضافة دعوة من ' + name, '+ Add an invitation from ' + name) + '</button>' +
      (invs.length ? invs.map(invCard).join('') : '<div class="empty"><p>مفيش دعوات لهذه الشركة</p></div>') +
      '</section>';
  }

  /* ---------------- upcoming (future invitations) ---------------- */
  function topTabs(active) {
    return '<div class="top-tabs">' +
      '<button class="top-tab' + (active === 'invitations' ? ' on' : '') + '" data-action="nav" data-view="invitations">الدعوات</button>' +
      '<button class="top-tab' + (active === 'upcoming' ? ' on' : '') + '" data-action="nav" data-view="upcoming">القادمة</button>' +
      '</div>';
  }

  var FUTURE_LABELS = {
    pending: { ar: 'لسه مستنية', en: 'Waiting', cls: 'st-pending' },
    delivered: { ar: 'وفّت بوعدها', en: 'Delivered', cls: 'st-delivered' },
    missed: { ar: 'ماجتش / خذلتني', en: 'Did not deliver', cls: 'st-missed' }
  };

  function fulfilledSection(d) {
    var done = (d.future || []).filter(function (f) { return f.status === 'delivered'; })
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    if (!done.length) return '';
    var cards = done.map(function (f) {
      return '<div class="inv">' +
        '  <div class="inv-top">' +
        '    <div class="inv-products">' +
        '      <div class="inv-main-product" dir="auto">' + esc(f.packaging || 'بدون تغليف مسجّل') + '</div>' +
        (f.location ? '<div class="inv-other-products" dir="auto">' + esc(f.location) + '</div>' : '') +
        (f.company ? '<div class="inv-company" dir="auto">' + esc(f.company) + '</div>' : '') +
        '    </div>' +
        '    <span class="fulfilled-badge">تمت ✓</span>' +
        '  </div>' +
        '  <div class="inv-meta"><span class="pill pill-date">' + esc(fmtDate(f.date)) + '</span>' +
        '  <span class="pill pill-cost">وفّت بوعدها</span></div>' +
        '  <div class="inv-actions">' +
        '    <button data-action="convert-future" data-id="' + esc(f.id) + '">سجّلها كدعوة كاملة</button>' +
        '    <button data-action="reopen-future" data-id="' + esc(f.id) + '">رجّعها للقادمة</button>' +
        '  </div>' +
        '</div>';
    }).join('');
    return '<div class="section-head" style="margin-top:16px"><div class="section-title">تمت</div>' +
      '<span class="result-count">' + done.length + '</span></div>' + cards;
  }

  function futureCard(f, today) {
    var st = FUTURE_LABELS[f.status] || FUTURE_LABELS.pending;
    var past = f.date && f.date < today;
    var chips = ['pending', 'delivered', 'missed'].map(function (k) {
      var l = FUTURE_LABELS[k];
      return '<button class="status-chip ' + l.cls + (f.status === k ? ' on' : '') + '" data-action="set-future-status" data-id="' + esc(f.id) + '" data-status="' + k + '">' + l.ar + '</button>';
    }).join('');
    return '' +
      '<div class="inv fut-card">' +
      '  <div class="inv-top">' +
      '    <div class="inv-products">' +
      '      <div class="inv-main-product" dir="auto">' + esc(f.packaging || 'بدون تغليف مسجّل') + '</div>' +
      (f.location ? '<div class="inv-other-products" dir="auto">' + esc(f.location) + '</div>' : '') +
      (f.company ? '<div class="inv-company" dir="auto">' + esc(f.company) + '</div>' : '') +
      '    </div>' +
      '    <div class="rating ' + (past ? 'none' : '') + '" style="min-width:auto">' + (past ? 'فات موعده' : 'قادمة') + '</div>' +
      '  </div>' +
      '  <div class="inv-meta">' +
      '    <span class="pill pill-date">' + esc(fmtDate(f.date)) + '</span>' +
      '    <span class="pill ' + (f.status === 'delivered' ? 'pill-cost' : f.status === 'missed' ? 'pill-missed' : '') + '">' + st.ar + '</span>' +
      '  </div>' +
      (f.notes ? '<div class="inv-notes" dir="auto">' + esc(f.notes) + '</div>' : '') +
      '  <div class="status-row">' + chips + '</div>' +
      '  <div class="inv-actions">' +
      '    <button data-action="edit-future" data-id="' + esc(f.id) + '">تعديل</button>' +
      '    <button class="del" data-action="delete-future" data-id="' + esc(f.id) + '">حذف</button>' +
      '  </div>' +
      '</div>';
  }


  /* ---------------- product photos (one per product) ---------------- */
  /** Every product name typed in the form, in the order they appear. */
  function productNamesFromForm() {
    var names = [];
    var add = function (v) {
      String(v || '').split(/[،,]/).forEach(function (part) {
        var name = part.trim();
        if (name && names.indexOf(name) < 0) names.push(name);
      });
    };
    var draft = ui.draft || {};
    var main = document.getElementById('in-mainProduct');
    var others = document.getElementById('in-otherProducts');
    var promos = document.querySelectorAll('.promo-input');
    /* On the first render the inputs do not exist yet, so fall back to the draft:
       every product already on the invitation must get its slot immediately. */
    add(main ? main.value : draft.mainProduct);
    add(others ? others.value : draft.otherProducts);
    if (promos.length) Array.prototype.forEach.call(promos, function (el) { add(el.value); });
    else (draft.promoProducts || []).forEach(add);
    return names;
  }

  function draftPhotos() {
    if (!ui.draft) ui.draft = {};
    if (!ui.draft.productPhotos) ui.draft.productPhotos = {};
    return ui.draft.productPhotos;
  }

  function productPhotoListHtml() {
    var photos = (ui.draft && ui.draft.productPhotos) || {};
    var names = productNamesFromForm();
    if (!names.length) {
      return '<div class="hint">' + bi('اكتب اسم المنتج الأول، وبعدها تظهر خانة صورة لكل منتج.',
        'Type a product name first, then each product gets its own photo slot.') + '</div>';
    }
    return names.map(function (name) {
      var photo = photos[name];
      return '<div class="pp-row">' +
        (photo
          ? '<img class="pp-thumb" src="' + esc(photo) + '" alt="">'
          : '<span class="pp-empty">' + bi('بدون صورة', 'No photo') + '</span>') +
        '<div class="pp-name" dir="auto">' + esc(name) + '</div>' +
        '<div class="pp-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-action="pick-photo" data-product="' + esc(name) + '">' +
          (photo ? bi('تغيير', 'Change') : bi('صورة', 'Photo')) + '</button>' +
        (photo ? '<button type="button" class="btn btn-outline btn-sm" data-action="clear-photo" data-product="' + esc(name) + '">' + bi('حذف', 'Remove') + '</button>' : '') +
        '</div></div>';
    }).join('');
  }

  /** Re-renders just the photo list when the product names change while typing. */
  function refreshProductPhotos() {
    var box = document.getElementById('product-photos');
    if (!box) return;
    var names = productNamesFromForm().join('|');
    if (box.getAttribute('data-names') === names) return;
    if (ui.draft && document.getElementById('in-company')) readForm();
    box.innerHTML = productPhotoListHtml();
    box.setAttribute('data-names', names);
  }

  function wireProductNameInputs() {
    ['in-mainProduct', 'in-otherProducts'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el || el.getAttribute('data-pp-wired')) return;
      el.setAttribute('data-pp-wired', '1');
      el.addEventListener('input', refreshProductPhotos);
      el.addEventListener('change', refreshProductPhotos);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.promo-input'), function (el) {
      if (el.getAttribute('data-pp-wired')) return;
      el.setAttribute('data-pp-wired', '1');
      el.addEventListener('input', refreshProductPhotos);
    });
  }

  /** Thumbnails on the card: one small picture per product that has one. */
  function productPhotoStrip(inv) {
    var photos = inv.productPhotos || {};
    var names = Object.keys(photos);
    if (!names.length) {
      return inv.photo ? '  <img class="inv-photo" src="' + esc(inv.photo) + '" alt="">' : '';
    }
    var figs = names.slice(0, 4).map(function (name) {
      return '<figure class="pp-mini"><img src="' + esc(photos[name]) + '" alt=""><figcaption dir="auto">' + esc(name) + '</figcaption></figure>';
    }).join('');
    if (names.length > 4) figs += '<span class="pp-more">+' + (names.length - 4) + '</span>';
    return '  <div class="pp-strip">' + figs + '</div>';
  }

  /** Larger photo rows on the invitation detail page. */
  function productPhotoRows(inv) {
    var photos = inv.productPhotos || {};
    var names = Object.keys(photos);
    if (!names.length) {
      return inv.photo ? '<img class="detail-photo" src="' + esc(inv.photo) + '" alt="">' : '';
    }
    return '<div class="pp-detail"><div class="pp-detail-title">' + bi('صور المنتجات', 'Product photos') + '</div>' +
      names.map(function (name) {
        return '<div class="pp-detail-row"><img src="' + esc(photos[name]) + '" alt="">' +
          '<div class="pp-detail-name" dir="auto">' + esc(name) + '</div></div>';
      }).join('') + '</div>';
  }

  /** Shrinks a picked image so a few photos stay small enough for one backup. */
  function shrinkPhoto(file, done) {
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 1100;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        var w = Math.max(1, Math.round(img.width * scale));
        var h = Math.max(1, Math.round(img.height * scale));
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        done(canvas.toDataURL('image/jpeg', 0.7));
      };
      img.onerror = function () { done(''); };
      img.src = reader.result;
    };
    reader.onerror = function () { done(''); };
    reader.readAsDataURL(file);
  }

  function wirePhotoInput() {
    var input = document.getElementById('photo-input');
    if (!input || input.getAttribute('data-wired')) return;
    input.setAttribute('data-wired', '1');
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var target = ui.photoTarget || '';
      shrinkPhoto(file, function (dataUrl) {
        input.value = '';
        if (!dataUrl) { toast(bi('مش قادر أقرأ الصورة دي', "Couldn't read that photo")); return; }
        if (document.getElementById('in-company')) readForm();
        if (!target) { toast(bi('اختر المنتج الأول', 'Pick the product first')); return; }
        draftPhotos()[target] = dataUrl;
        render();
        toast(bi('تمت إضافة صورة ' + target, 'Photo added'));
      });
    });
  }

  /* ---------------- calendar ---------------- */
  var CAL_DOW_AR = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  var CAL_DOW_EN = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

  function calState() {
    if (!ui.cal) {
      var n = new Date();
      ui.cal = { y: n.getFullYear(), m: n.getMonth() + 1, day: '' };
    }
    return ui.cal;
  }
  function isoOf(y, m, d) {
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function viewCalendar() {
    var d = data();
    var c = calState();
    var today = Core.todayISO();
    var lang = currentLang();
    var byDate = {};
    var bucket = function (iso) {
      if (!byDate[iso]) byDate[iso] = { invs: [], futs: [] };
      return byDate[iso];
    };
    /* the day a record belongs to is normalised first: a restored backup can carry
       a timestamp or a dd/mm/yyyy string, and it still has to land on its day */
    (d.invitations || []).forEach(function (inv) {
      var day = Core.isoDay(inv.date);
      if (!day) return;
      bucket(day).invs.push(inv);
    });
    (d.future || []).forEach(function (f) {
      var day = Core.isoDay(f.date);
      if (!day) return;
      if (f.status === 'delivered') return;
      bucket(day).futs.push(f);
    });

    var lead = (new Date(c.y, c.m - 1, 1).getDay() + 1) % 7;   /* days since Saturday */
    var daysInMonth = new Date(c.y, c.m, 0).getDate();
    var prevY = c.m === 1 ? c.y - 1 : c.y, prevM = c.m === 1 ? 12 : c.m - 1;
    var nextY = c.m === 12 ? c.y + 1 : c.y, nextM = c.m === 12 ? 1 : c.m + 1;
    var prevDays = new Date(prevY, prevM, 0).getDate();

    var cells = [];
    for (var i = lead - 1; i >= 0; i--) cells.push({ d: prevDays - i, m: prevM, y: prevY, out: true });
    for (var day = 1; day <= daysInMonth; day++) cells.push({ d: day, m: c.m, y: c.y, out: false });
    var tail = 1;
    while (cells.length % 7 !== 0) cells.push({ d: tail++, m: nextM, y: nextY, out: true });

    var grid = cells.map(function (cell) {
      var iso = isoOf(cell.y, cell.m, cell.d);
      var rec = byDate[iso];
      var dots = '';
      if (rec) {
        var marks = [];
        rec.invs.forEach(function () { marks.push('is-inv'); });
        rec.futs.forEach(function () { marks.push('is-fut'); });
        var shown = marks.slice(0, 3).map(function (k) { return '<i class="cal-dot ' + k + '"></i>'; }).join('');
        if (marks.length > 3) shown += '<span class="cal-more">+' + (marks.length - 3) + '</span>';
        dots = '<span class="cal-dots">' + shown + '</span>';
      }
      /* the whole cell is tinted: teal for a day that has passed, amber for one still to come */
      var hasAny = !!(rec && (rec.invs.length || rec.futs.length));
      var tint = hasAny ? (iso < today ? ' past' : ' up') : '';
      return '<button type="button" class="cal-day' + (cell.out ? ' out' : '') + tint +
        (iso === today ? ' today' : '') + (iso === c.day ? ' sel' : '') +
        '" data-action="cal-day" data-date="' + iso + '">' +
        '<span class="cal-num">' + cell.d + '</span>' + dots + '</button>';
    }).join('');

    var dow = (lang === 'ar' ? CAL_DOW_AR : CAL_DOW_EN).map(function (w) {
      return '<div class="cal-dow">' + w + '</div>';
    }).join('');

    /* how much is actually in this month, and where the nearest record sits */
    var ymKey = c.y + '-' + String(c.m).padStart(2, '0');
    var monthCount = 0;
    var unreadable = 0;
    var latestDay = '';
    Object.keys(byDate).forEach(function (k) {
      var rec2 = byDate[k];
      if (rec2.invs.length + rec2.futs.length === 0) return;
      if (k.slice(0, 7) === ymKey) monthCount += rec2.invs.length + rec2.futs.length;
      if (k > latestDay) latestDay = k;
    });
    (d.invitations || []).forEach(function (inv) { if (!Core.isoDay(inv.date)) unreadable++; });
    (d.future || []).forEach(function (f) { if (!Core.isoDay(f.date)) unreadable++; });

    var monthNote = '';
    if (monthCount === 0) {
      if (latestDay) {
        var parts = latestDay.split('-');
        var jumpMonth = (lang === 'ar' ? MONTHS_AR : MONTHS_EN)[parseInt(parts[1], 10) - 1] + ' ' + parts[0];
        monthNote = '<div class="cal-empty-note">' +
          '<div>' + bi('مفيش حاجة مسجّلة في الشهر ده. أقرب تسجيل عندك في ' + jumpMonth + '.',
            'Nothing recorded in this month. Your nearest record is in ' + jumpMonth + '.') + '</div>' +
          '<button type="button" class="btn btn-outline btn-block" style="margin-top:8px" data-action="cal-goto" data-date="' +
          esc(latestDay) + '">' + bi('روح للشهر ده', 'Go to that month') + '</button></div>';
      } else {
        monthNote = '<div class="cal-empty-note"><div>' +
          bi('لسه مفيش دعوات مسجّلة خالص. سجّل أول دعوة وهتظهر هنا.',
             'No invitations recorded yet. Add one and it shows up here.') + '</div>' +
          '<button type="button" class="btn btn-primary btn-block" style="margin-top:8px" data-action="new-invitation">' +
          bi('+ تسجيل دعوة', '+ Add invitation') + '</button></div>';
      }
    }
    if (unreadable > 0) {
      monthNote += '<div class="cal-empty-note cal-warn">' +
        '<div>' + bi(unreadable + ' دعوة تاريخها مش مقروء، فمش بتظهر في التقويم. افتحها وعدّل التاريخ.',
          unreadable + ' record(s) have a date the calendar cannot read, so they are not shown here. Open them and set the date again.') +
        '</div><button type="button" class="btn btn-outline btn-block" style="margin-top:8px" data-action="nav" data-view="invitations">' +
        bi('افتح الدعوات', 'Open invitations') + '</button></div>';
    }

    var monthName = (lang === 'ar' ? MONTHS_AR : MONTHS_EN)[c.m - 1];
    var rec = c.day ? byDate[c.day] : null;
    var dayList = '';
    if (c.day) {
      var invHtml = (rec ? rec.invs : []).map(invCard).join('');
      var futHtml = (rec ? rec.futs : []).map(function (f) { return futureCard(f, today); }).join('');
      dayList = invHtml + futHtml;
      if (!dayList) {
        dayList = '<div class="empty" style="padding:14px"><p>' +
          bi('مفيش حاجة مسجّلة في اليوم ده', 'Nothing recorded on this day') + '</p></div>';
      }
    }

    return '' +
      '<section class="section">' +
      '  <div class="cal-head">' +
      '    <button type="button" class="cal-nav" data-action="cal-move" data-delta="-1" aria-label="' + bi('الشهر السابق', 'Previous month') + '">‹</button>' +
      '    <div class="cal-title">' + esc(monthName + ' ' + c.y) + '</div>' +
      '    <button type="button" class="cal-nav" data-action="cal-move" data-delta="1" aria-label="' + bi('الشهر الجاي', 'Next month') + '">›</button>' +
      '  </div>' +
      '  <div class="cal-today-row"><button type="button" class="cal-today-btn" data-action="cal-today">' +
        bi('اليوم', 'Today') + ' · ' + esc(Core.formatDMY(today)) + '</button></div>' +
      '  <div class="cal-grid">' + dow + grid + '</div>' +
      '  <div class="cal-legend">' +
      '    <span><i class="sw sw-past"></i>' + bi('يوم عدّى فيه دعوات', 'Past day with invitations') + '</span>' +
      '    <span><i class="sw sw-up"></i>' + bi('يوم جاي فيه دعوات', 'Upcoming day with invitations') + '</span>' +
      '  </div>' +
      '  <div class="cal-legend cal-legend-2">' +
      '    <span><i class="cal-dot is-inv"></i>' + bi('دعوة مسجّلة', 'Recorded invitation') + '</span>' +
      '    <span><i class="cal-dot is-fut"></i>' + bi('دعوة قادمة', 'Upcoming invitation') + '</span>' +
      '  </div>' +
      monthNote +
      '</section>' +
      '<section class="section" id="day-details">' +
      '  <div class="section-head"><div class="section-title">' +
        (c.day ? esc(Core.formatDMY(c.day)) + ' ' : '') +
        bi('تفاصيل اليوم', 'That day') + '</div></div>' +
      (c.day ? dayList
        : '<div class="hint">' + bi('دوس على أي يوم في التقويم تشوف دعواته وتفاصيلها.', 'Tap any day to see its invitations and details.') + '</div>') +
      '</section>';
  }

  function viewUpcoming() {
    var d = data();
    var today = Core.todayISO();
    var active = (d.future || []).filter(function (f) { return f.status !== 'delivered'; });
    var list = Core.futureSorted(active, today);
    var sum = Core.futureSummary(d.future || [], today);
    var cards = list.map(function (f) { return futureCard(f, today); }).join('');
    return '' +
      '<section class="section">' +
      '  <div class="kpi-grid">' +
      '    <div class="kpi"><div class="kpi-value">' + sum.upcoming + '</div><div class="kpi-label">قادمة<span>Upcoming</span></div></div>' +
      '    <div class="kpi"><div class="kpi-value" style="color:#15803d">' + sum.delivered + '</div><div class="kpi-label">وفّت بوعدها<span>Delivered</span></div></div>' +
      '    <div class="kpi"><div class="kpi-value" style="color:var(--red)">' + sum.missed + '</div><div class="kpi-label">خذلتني<span>Missed</span></div></div>' +
      '  </div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">الدعوات القادمة</div></div>' +
      '  <div class="pin-company" style="margin:0 2px 8px">' + bi('لما تحط «وفّت بوعدها» الدعوة بتتنقل لوحدها لتاب الدعوات تحت «تمت».', 'Marking Delivered moves the invitation to the Invitations tab under Fulfilled.') + '</div>' +
      '  <button class="btn btn-primary btn-block" style="margin-bottom:12px" data-action="new-future">+ دعوة قادمة جديدة</button>' +
      (cards || '<div class="empty"><div class="big">📅</div><p>مفيش دعوات قادمة مسجّلة</p><p class="sub">سجّل الدعوة بتاريخها ومكانها والتغليف المتوقع، وبعدها علّم إذا وفّت بوعدها أو خذلتك</p></div>') +
      '</section>';
  }

  function viewFutureForm(arg) {
    var d = data();
    var editing = arg && arg !== 'new';
    if (!ui.futureDraft || (editing && ui.futureDraft.id !== arg) || (!editing && ui.futureDraft.id)) {
      if (editing) {
        var found = null;
        (d.future || []).forEach(function (f) { if (f.id === arg) found = f; });
        ui.futureDraft = found ? JSON.parse(JSON.stringify(found)) : { id: null, company: '', date: Core.todayISO(), location: '', packaging: '', notes: '', status: 'pending' };
      } else {
        ui.futureDraft = { id: null, company: '', date: Core.todayISO(), location: '', packaging: '', notes: '', status: 'pending' };
      }
    }
    var f = ui.futureDraft;
    var statusChips = ['pending', 'delivered', 'missed'].map(function (k) {
      var l = FUTURE_LABELS[k];
      return '<button type="button" class="status-chip ' + l.cls + (f.status === k ? ' on' : '') + '" data-action="draft-future-status" data-status="' + k + '">' + l.ar + '</button>';
    }).join('');

    return '' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">' + (editing ? 'تعديل دعوة قادمة' : 'دعوة قادمة جديدة') +
      '</div></div>' +
      '  <div class="form-card">' +
      '    <div class="field"><label>اسم الشركة</label>' +
      '      <input type="text" id="fu-company" list="dl-companies" value="' + esc(f.company) + '" placeholder="اسم الشركة اللي عزمتك"></div>' +
      '    <div class="field" id="f-fu-date"><label>تاريخ الدعوة</label>' +
      '      <input type="text" id="fu-date" inputmode="numeric" placeholder="25/12/2026" value="' + esc(f.date ? Core.formatDMY(f.date) : '') + '">' +
      '      <div class="hint">يوم/شهر/سنة — مثال 25/12/2026</div>' +
      '      <div class="field-error">اكتب التاريخ بصيغة يوم/شهر/سنة</div></div>' +
      '    <div class="field"><label>مكان الدعوة</label>' +
      '      <input type="text" id="fu-location" list="dl-locations" value="' + esc(f.location) + '" placeholder="مثال: فندق في القاهرة"></div>' +
      '    <div class="field"><label>التغليف المتوقع</label>' +
      '      <input type="text" id="fu-packaging" value="' + esc(f.packaging) + '" placeholder="مثال: شنطة هدايا + بروشور"></div>' +
      '    <div class="field"><label>الحالة</label>' +
      '      <div class="status-row">' + statusChips + '</div></div>' +
      '    <div class="field"><label>ملاحظات</label>' +
      '      <textarea id="fu-notes" placeholder="أي تفاصيل تحب تفتكرها">' + esc(f.notes) + '</textarea></div>' +
      '    <div class="btn-row">' +
      '      <button class="btn btn-primary" data-action="save-future">حفظ</button>' +
      '      <button class="btn btn-outline" data-action="cancel-future">إلغاء</button>' +
      '    </div>' +
      (editing ? '<button class="btn btn-danger btn-block" style="margin-top:10px" data-action="delete-future" data-id="' + esc(f.id) + '">حذف الدعوة</button>' : '') +
      '  </div>' +
      '</section>';
  }

  /* ---------------- dashboard ---------------- */
  function viewDashboard(skipKpi) {
    var d = data();
    var nowYear = new Date().getFullYear();
    var names = [];
    d.companies.forEach(function (c) { names.push(c.name); });
    d.invitations.forEach(function (i) {
      var label = Core.groupLabel(i);
      if (label && names.indexOf(label) < 0) names.push(label);
    });

    var dash = Core.dashboard(d.invitations, { years: ui.dashYears, nowYear: nowYear, company: ui.dashCompany });

    var companyOptions = '<option value="">' + bi('كل الشركات', 'All companies') + '</option>' + names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (ui.dashCompany === n ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');

    var yearsOptions = '';
    for (var y = 1; y <= 6; y++) {
      yearsOptions += '<option value="' + y + '"' + (ui.dashYears === y ? ' selected' : '') + '>' +
        (currentLang() === 'ar'
          ? (y === 1 ? bi('سنة واحدة', '1 year') : y === 2 ? bi('سنتين', '2 years') : bi(y + ' سنوات', y + ' years'))
          : (y === 1 ? '1 year' : y + ' years')) + '</option>';
    }

    var hl = dash.highlights;
    /* Each card is built whole: the old string left the label div and the card
       itself unclosed, so the browser nested the three cards inside one another
       and squeezed them into slivers - one letter per line on his phone. */
    function highlightCard(iconClass, iconChar, label, value, sub) {
      return '<div class="highlight">' +
        '<div class="ico ' + iconClass + '">' + iconChar + '</div>' +
        '<div class="hl-body">' +
        '<div class="h-label">' + label + '</div>' +
        '<div class="h-value" dir="auto">' + value + '</div>' +
        '<div class="h-sub">' + sub + '</div>' +
        '</div></div>';
    }
    var hlHtml = '' +
      highlightCard('teal', '★', 'أكثر الشركات دعوةً',
        hl.mostInvitations ? esc(hl.mostInvitations.name) : '—',
        hl.mostInvitations ? hl.mostInvitations.count + ' ' + plural(hl.mostInvitations.count, 'دعوة', 'دعوات', 'invitation', 'invitations') : bi('مفيش بيانات', 'No data')) +
      highlightCard('gold', '£', 'أعلى إجمالي تكلفة',
        hl.highestTotalCost ? esc(hl.highestTotalCost.name) : '—',
        hl.highestTotalCost ? money(hl.highestTotalCost.totalCost) + bi(' في ', ' in ') + hl.highestTotalCost.count + ' ' + plural(hl.highestTotalCost.count, 'دعوة', 'دعوات', 'invitation', 'invitations') : bi('مفيش بيانات', 'No data')) +
      highlightCard('blue', '↑', 'أغلى دعوة واحدة',
        hl.highestSingleInvitation ? esc(hl.highestSingleInvitation.label || Core.groupLabel(hl.highestSingleInvitation)) : '—',
        hl.highestSingleInvitation ? money(hl.highestSingleInvitation.cost) + '<span class="dot-sep">•</span>' + fmtDate(hl.highestSingleInvitation.date) : 'مفيش بيانات');

    var perCompanyRows = dash.perCompany.map(function (c) {
      var chips = c.costs.map(function (x) { return '<span class="cost-chip">' + compact(x.cost) + '</span>'; }).join('');
      return '<div class="co-cost">' +
        '<div class="co-cost-head"><div class="co-cost-name" dir="auto">' + esc(c.name) + '</div>' +
        '<div class="co-cost-total">' + money(c.totalCost) + '</div></div>' +
        '<div class="co-cost-sub">' + c.count + ' ' + plural(c.count, 'دعوة', 'دعوات', 'invitation', 'invitations') + bi(' • إجمالي الشركة دي لوحدها', ' • this company only') +
        (c.placeholder ? ' • الاسم من المنتج (مفيش اسم شركة)' : '') + '</div>' +
        '<div class="cost-chips">' + chips + '</div></div>';
    }).join('');

    var totals = Core.companyTotals(d);
    var rankRows = totals.filter(function (r) { return r.totalValue > 0 || r.invitations > 0; }).map(function (r, i) {
      return '<div class="rank-row">' +
        '<div class="rank-head"><span class="rank-num">' + (i + 1) + '</span>' +
        '<div class="rank-name" dir="auto">' + esc(r.name) + '</div>' +
        '<div class="rank-total">' + money(r.totalValue) + '</div></div>' +
        '<div class="rank-cols">' +
        '<div class="rank-col"><span class="rank-k">فلوس</span><span class="rank-v">' + money(r.cash) + '</span></div>' +
        '<div class="rank-col"><span class="rank-k">منتجات</span><span class="rank-v">' + money(r.productValue) + '</span></div>' +
        '<div class="rank-col"><span class="rank-k">رحلات</span><span class="rank-v">' + money(r.tripValue) + '</span></div>' +
        '</div></div>';
    }).join('');

    var maxLoc = dash.byLocation.length ? dash.byLocation[0].count : 1;
    var locBars = dash.byLocation.slice(0, 6).map(function (l) {
      var pct = Math.round((l.count / maxLoc) * 100);
      return '<div class="bar-row"><div class="bar-top"><span dir="auto">' + esc(l.location) + '</span><span>' + l.count + ' • ' + money(l.cost) + '</span></div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div></div>';
    }).join('') || '<div class="empty" style="padding:12px"><p>مفيش أماكن مسجّلة</p></div>';

    var logRows = dash.byYearMonth.slice(0, 8).map(function (m) {
      return '<tr><td>' + MONTHS_AR[m.month - 1] + ' ' + m.year + '</td>' +
        '<td style="text-align:center">' + m.count + '</td>' +
        '<td style="text-align:left">' + money(m.cost) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" style="color:var(--muted);font-size:11.5px">مفيش سجل بعد</td></tr>';

    return '' +
      '<section class="section">' +
      '  <div class="filters">' +
      '    <select id="dash-company" data-action="dash-company">' + companyOptions + '</select>' +
      '    <select id="dash-years" data-action="dash-years">' + yearsOptions + '</select>' +
      '  </div>' +
      '  ' + (skipKpi ? '' : '<div class="kpi-grid">' +
        '<div class="kpi"><div class="kpi-value">' + dash.companyCount + '</div><div class="kpi-label">' + bi('شركة', plural(dash.companyCount, '', '', 'company', 'companies')) + '<span>Companies</span></div></div>' +
        '<div class="kpi"><div class="kpi-value">' + dash.invitationCount + '</div><div class="kpi-label">' + bi('دعوة', plural(dash.invitationCount, '', '', 'invitation', 'invitations')) + '<span>Invitations</span></div></div>' +
        '<div class="kpi"><div class="kpi-value" style="font-size:15px">' + money(dash.totalCost) + '</div><div class="kpi-label">إجمالي التكلفة<span>Est. cost</span></div></div>' +
        '</div>') +
      '</section>' +
      '<section class="section">' +
      '  <div class="section-head"><div class="section-title">أبرز الأرقام</div></div>' +
      '  <div class="highlight-grid">' + hlHtml + '</div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="chart-card">' +
      '    <div class="chart-title">عدد الدعوات حسب السنة</div>' +
      '    <canvas id="chart-count"></canvas>' +
      '    <div id="legend-count"></div>' +
      '  </div>' +
      '  <div class="chart-card" style="margin-top:10px">' +
      '    <div class="chart-title">إجمالي التكلفة حسب السنة</div>' +
      '    <canvas id="chart-cost"></canvas>' +
      '    <div id="legend-cost"></div>' +
      '  </div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="card card-tight">' +
      '    <div class="chart-title">إجمالي كل شركة لوحدها</div>' +
      '    <div class="hint" style="margin:-2px 0 8px">كل شركة وعدد دعواتها وإجمالي تكلفتها لوحدها، منفصل عن إجمالي الكل فوق.</div>' +
      '    ' + (perCompanyRows || '<div class="empty" style="padding:12px"><p>مفيش بيانات</p></div>') +
      (dash.undatedCount ? '    <div class="undated-note">' + dash.undatedCount + ' دعوة تاريخها مش مقروء — محسوبة في العدد والإجمالي، بس مش في الرسوم. صلّح تاريخها من تاب الدعوات.</div>' : '') +
      '  </div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="card card-tight">' +
      '    <div class="chart-title">ترتيب الشركات حسب اللي خدته منها</div>' +
      '    <div class="hint" style="margin:-2px 0 8px">الأعلى أولًا: فلوس + قيمة حاجات + قيمة الرحلات. ده اللي جالك من الشركة، ومش نفس تكلفة الدعوات اللي فوق.</div>' +
      '    ' + (rankRows || '<div class="empty" style="padding:12px"><p>مفيش بيانات</p></div>') +
      '  </div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="card card-tight">' +
      '    <div class="chart-title">توزيع الدعوات حسب الأماكن</div>' + locBars +
      '  </div>' +
      '</section>' +
      '<section class="section">' +
      '  <div class="card card-tight">' +
      '    <div class="chart-title">سجل الدعوات حسب السنة والشهر</div>' +
      '    <table class="mini"><thead><tr><th>الشهر</th><th style="text-align:center">دعوات</th><th style="text-align:left">التكلفة</th></tr></thead><tbody>' + logRows + '</tbody></table>' +
      '  </div>' +
      '</section>';
  }

  /* ---------------- charts ---------------- */
  var CHART_COLORS = ['#0f766e', '#b45309', '#7c3aed', '#be123c', '#0369a1', '#4d7c0f', '#a16207', '#0e7490', '#c2410c', '#15803d'];
  function otherLabel() { return currentLang() === 'ar' ? 'شركات تانية' : 'Other companies'; }

  /** Colours are assigned per company once, so both charts agree with each other. */
  /** How many columns fit inside one year on this canvas without hairline bars. */
  function groupCapacity(canvas, n) {
    var cssW = (canvas && (canvas.clientWidth || (canvas.parentNode && canvas.parentNode.clientWidth))) || 320;
    var gap = 10, padX = 6, innerGap = 2, minCol = 5;
    var groupW = Math.max(10, (cssW - padX * 2 - gap * (Math.max(1, n) - 1)) / Math.max(1, n));
    return Math.max(2, Math.min(6, Math.floor((groupW + innerGap) / (minCol + innerGap))));
  }

  function chartSeries(years, metric, maxShown) {
    var totals = {};
    years.forEach(function (y) {
      (y.parts || []).forEach(function (p) { totals[p.label] = (totals[p.label] || 0) + (metric === 'cost' ? p.cost : p.count); });
    });
    var labels = Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; });
    var cap = Math.max(1, (parseInt(maxShown, 10) || 6) - 1);
    var shown = labels.slice(0, cap);
    var rest = labels.slice(cap);
    var colors = {};
    shown.forEach(function (l, i) { colors[l] = CHART_COLORS[i % CHART_COLORS.length]; });
    return { shown: shown, rest: rest, colors: colors, totals: totals };
  }

  /** One column per company inside each year, side by side. When a year has more
      companies than fit, the smallest are folded into the grey «شركات تانية» column
      instead of being drawn as hairline bars. */
  function groupColumns(parts, shown, metric, maxCols) {
    var val = function (p) { return metric === 'cost' ? p.cost : p.count; };
    var kept = [], others = { label: otherLabel(), count: 0, cost: 0, isOthers: true, members: [] };
    (parts || []).forEach(function (p) {
      if (shown.indexOf(p.label) >= 0) kept.push(p);
      else { others.count += p.count; others.cost += p.cost; others.members.push(p.label); }
    });
    kept.sort(function (a, b) { return val(b) - val(a); });
    var room = Math.max(1, maxCols) - 1;
    if (kept.length > room) {
      kept.splice(room).forEach(function (p) {
        others.count += p.count;
        others.cost += p.cost;
        others.members.push(p.label);
      });
    }
    if (others.count || others.cost) kept.push(others);
    return kept;
  }

  /** Compact value for the label above a bar: 20k, 1.5k, 320. */
  function shortValue(v, metric) {
    var n = Math.round(Number(v) || 0);
    if (metric !== 'cost') return String(n);
    if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k';
    return String(n);
  }

  function drawYearGroups(canvas, years, metric, series) {
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var cssW = canvas.clientWidth || canvas.parentNode.clientWidth || 320;
    var cssH = 170;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    var padTop = 22, padBottom = 22, padX = 6;
    var plotH = cssH - padTop - padBottom;
    var n = years.length || 1;
    var gap = 10;
    var groupW = Math.max(10, (cssW - padX * 2 - gap * (n - 1)) / n);
    var innerGap = 2;
    var minCol = 5;

    /* how many columns fit inside one year without going hairline */
    var maxCols = Math.floor((groupW + innerGap) / (minCol + innerGap));
    maxCols = Math.max(2, Math.min(6, maxCols));

    var value = function (p) { return metric === 'cost' ? p.cost : p.count; };
    var columnsFor = {};
    var max = 0;
    years.forEach(function (y, idx) {
      var cols = groupColumns(y.parts, series.shown, metric, maxCols);
      columnsFor[idx] = cols;
      cols.forEach(function (p) { if (value(p) > max) max = value(p); });
    });
    if (max <= 0) max = 1;

    ctx.strokeStyle = '#eef2f6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, padTop + plotH + 0.5);
    ctx.lineTo(cssW, padTop + plotH + 0.5);
    ctx.stroke();

    years.forEach(function (y, idx) {
      var groupX = padX + (n - 1 - idx) * (groupW + gap);
      var cols = columnsFor[idx];
      var k = cols.length || 1;
      var colW = Math.max(2, (groupW - innerGap * (k - 1)) / k);
      var used = colW * k + innerGap * (k - 1);
      var startX = groupX + (groupW - used) / 2;
      cols.forEach(function (p, ci) {
        var v = value(p);
        if (!v) return;
        var h = Math.max(2, Math.round((v / max) * plotH));
        var x = startX + ci * (colW + innerGap);
        var col = series.colors[p.label] || '#94a3b8';
        if (p.isOthers && p.members && p.members.length === 1 && series.colors[p.members[0]]) {
          col = series.colors[p.members[0]];
        }
        ctx.fillStyle = col;
        ctx.fillRect(x, padTop + plotH - h, colW, h);
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.fillRect(x, padTop + plotH - h, colW, 0.6);

        /* the value above the column, skipped when there is no room to read it */
        var label = shortValue(v, metric);
        ctx.font = '600 8.5px system-ui, sans-serif';
        var labelW = ctx.measureText(label).width;
        if (colW + innerGap >= labelW + 2) {
          ctx.textAlign = 'center';
          var barTop = padTop + plotH - h;
          if (barTop - 4 >= padTop + 8) {
            ctx.fillStyle = '#475569';          /* above the column */
            ctx.fillText(label, x + colW / 2, barTop - 4);
          } else {
            ctx.fillStyle = 'rgba(255,255,255,.92)';   /* inside a tall column */
            ctx.fillText(label, x + colW / 2, barTop + 11);
          }
        }
      });
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(y.year), groupX + groupW / 2, cssH - 6);
    });

    canvas.setAttribute('data-years', years.map(function (y) { return y.year; }).join(','));
    canvas.setAttribute('data-geom', padX + ':' + groupW + ':' + gap + ':' + n);
    window.__groupCols = maxCols;
    window.__groupColumns = groupColumns;
    window.__shortValue = shortValue;
  }

  function drawCharts() {
    var d = data();
    var nowYear = new Date().getFullYear();
    var dash = Core.dashboard(d.invitations, { years: ui.dashYears, nowYear: nowYear, company: ui.dashCompany });
    var years = dash.byYearCompany || [];
    var single = !!ui.dashCompany;
    var singleSeries = function (color) {
      var o = {}; o[ui.dashCompany] = color;
      return { shown: [ui.dashCompany], rest: [], colors: o, totals: {} };
    };
    var countCanvas = document.getElementById('chart-count');
    var costCanvas = document.getElementById('chart-cost');
    var cap = groupCapacity(countCanvas, years.length);
    var countSeries = single ? singleSeries('#0f766e') : chartSeries(years, 'count', cap);
    var costSeries = single ? singleSeries('#b45309') : chartSeries(years, 'cost', cap);
    drawYearGroups(countCanvas, years, 'count', countSeries);
    drawYearGroups(costCanvas, years, 'cost', costSeries);

    var legendFor = function (series) {
      var items = series.shown.map(function (l) {
        return '<span class="lg-item"><span class="lg-dot" style="background:' + (series.colors[l] || '#94a3b8') + '"></span>' + esc(l) + '</span>';
      }).join('');
      if (series.rest && series.rest.length) items += '<span class="lg-item"><span class="lg-dot" style="background:#94a3b8"></span>' + otherLabel() + ' (' + series.rest.length + ')</span>';
      return '<div class="lg">' + (items || '<span class="lg-item">' + bi('مفيش بيانات', 'No data') + '</span>') + '</div>' +
        '<div class="hint">دوس على أي عمود تشوف كل شركات السنة دي بأرقامها.</div>';
    };
    var cl = document.getElementById('legend-count');
    var kl = document.getElementById('legend-cost');
    if (cl) cl.innerHTML = legendFor(countSeries);
    if (kl) kl.innerHTML = legendFor(costSeries);

    var bind = function (canvas) {
      if (!canvas) return;
      canvas.onclick = function (ev) {
        var geom = (canvas.getAttribute('data-geom') || '').split(':');
        var yearsAttr = (canvas.getAttribute('data-years') || '').split(',');
        if (!yearsAttr.length || !yearsAttr[0]) return;
        var rect = canvas.getBoundingClientRect();
        var x = ev.clientX - rect.left;
        var padX = parseFloat(geom[0]), barW = parseFloat(geom[1]), gap = parseFloat(geom[2]), n = parseInt(geom[3], 10);
        var idx = Math.floor((x - padX) / (barW + gap));
        idx = Math.max(0, Math.min(n - 1, idx));
        var year = parseInt(yearsAttr[n - 1 - idx], 10);
        if (year) openYearBreakdown(year);
      };
    };
    bind(countCanvas);
    bind(costCanvas);
  }

  function openYearBreakdown(year) {
    var d = data();
    var nowYear = new Date().getFullYear();
    var dash = Core.dashboard(d.invitations, { years: ui.dashYears, nowYear: nowYear, company: ui.dashCompany });
    var entry = (dash.byYearCompany || []).filter(function (y) { return y.year === year; })[0];
    var parts = (entry && entry.parts) || [];
    var rows = parts.map(function (p) {
      return '<div class="yb-row"><div class="yb-name" dir="auto">' + esc(p.label) + '</div>' +
        '<div class="yb-nums">' + p.count + (p.count === 1 ? ' دعوة' : ' دعوات') + ' • ' + money(p.cost) + '</div></div>';
    }).join('');
    openModal('<h3>سنة ' + year + '</h3>' +
      '<p class="modal-sub">كل شركة وعدد دعواتها وتكلفتها في السنة دي</p>' +
      (rows || '<div class="hint">مفيش دعوات في السنة دي</div>') +
      '<div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">تمام</button></div>');
  }

  function drawBars(canvas, items, opts) {
    if (!canvas) return;
    opts = opts || {};
    var dpr = window.devicePixelRatio || 1;
    var cssW = canvas.clientWidth || canvas.parentNode.clientWidth || 320;
    var cssH = opts.height || 150;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    var padTop = 18, padBottom = 22, padX = 6;
    var plotH = cssH - padTop - padBottom;
    var n = items.length || 1;
    var gap = 8;
    var barW = Math.max(8, (cssW - padX * 2 - gap * (n - 1)) / n);
    var max = 0;
    items.forEach(function (i) { if (i.value > max) max = i.value; });
    if (max <= 0) max = 1;

    ctx.strokeStyle = '#eef2f6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, padTop + plotH + 0.5);
    ctx.lineTo(cssW, padTop + plotH + 0.5);
    ctx.stroke();

    items.forEach(function (item, idx) {
      var x = padX + (n - 1 - idx) * (barW + gap);
      var h = Math.max(item.value > 0 ? 3 : 0, Math.round((item.value / max) * plotH));
      var y = padTop + plotH - h;
      var grad = ctx.createLinearGradient(0, y, 0, padTop + plotH);
      grad.addColorStop(0, opts.color);
      grad.addColorStop(1, opts.color + '99');
      ctx.fillStyle = grad;
      var r = Math.min(6, barW / 2);
      ctx.beginPath();
      if (h > 0) {
        ctx.moveTo(x, padTop + plotH);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.lineTo(x + barW - r, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
        ctx.lineTo(x + barW, padTop + plotH);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#475569';
      ctx.font = '600 9.5px "Noto Sans Arabic", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(item.value > 0 ? (opts.money ? compact(item.value) : String(item.value)) : '', x + barW / 2, y - 5);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 9.5px "Noto Sans Arabic", system-ui, sans-serif';
      ctx.fillText(item.label, x + barW / 2, cssH - 6);
    });
  }

  /* ---------------- settings ---------------- */
  function languageCard(d) {
    var active = (d.settings && d.settings.lang) || 'ar';
    var options = I18N.completeLanguages().map(function (code) {
      var l = I18N.LANGS.filter(function (x) { return x.code === code; })[0];
      return '<button class="lang-opt' + (active === code ? ' on' : '') + '" data-action="set-lang" data-lang="' + code + '">' + esc(l.name) + '</button>';
    }).join('');
    return '<section class="section"><div class="card">' +
      '<div class="setting-title" style="margin-bottom:4px">اللغة <span style="font-weight:500;color:var(--muted);font-size:11px">Language</span></div>' +
      '<div class="setting-sub" style="margin-bottom:10px">لغة التطبيق كلها، والعربي بيفضل من اليمين للشمال.</div>' +
      '<div class="lang-row">' + options + '</div>' +
      '</div></section>';
  }

  /** Deleted invitations can be brought back instead of retyped. */
  function trashCard(d) {
    var items = (d.trash || []).slice(0, 20);
    if (!items.length) return '';
    var rows = items.map(function (inv) {
      var when = inv.deletedAt ? Core.formatDMY(String(inv.deletedAt).slice(0, 10)) : '';
      return '<div class="trash-row">' +
        '<div class="trash-main"><div class="trash-title" dir="auto">' +
          esc(inv.company || inv.mainProduct || bi('دعوة بدون اسم', 'Unnamed invitation')) + '</div>' +
        '<div class="trash-sub" dir="auto">' + esc(fmtDate(inv.date)) + (when ? ' • ' + bi('اتشالت ', 'deleted ') + when : '') + '</div></div>' +
        '<button type="button" class="btn btn-outline btn-sm" data-action="restore-trash" data-id="' + esc(inv.id) + '">' +
          bi('استعادة', 'Restore') + '</button></div>';
    }).join('');
    return '<div class="card">' +
      '<div class="setting-title">' + bi('سلة المحذوفات', 'Recently deleted') + ' <span>Restore</span></div>' +
      '<div class="setting-sub">' + bi('آخر ٢٠ دعوة اتشالت. اضغط استعادة ترجع زي ما كانت.',
        'The last 20 deleted invitations. Restore puts one back exactly as it was.') + '</div>' +
      rows + '</div>';
  }

  /* ---------------- server sync (Supabase) ---------------- */
  function syncState() {
    if (!S.sync) S.sync = { email: '', userId: '', accessToken: '', refreshToken: '', expiresAt: 0, lastSyncAt: '', lastResult: null };
    if (!S.sync.engine) S.sync.engine = 'supabase';   /* every install before 1.36 */
    return S.sync;
  }


  /* ---------------- offline first ----------------
     Every change is written to the device first, always. A change the server has
     not got yet leaves the data dirty, and the flush runs by itself the moment the
     connection is back - no button. Nothing is ever removed locally because the
     server said so: the newer change wins and the older one is kept in
     data.conflicts so he can see it. Rows carry stable ids, so a retried flush
     overwrites the same document instead of making a second one. */
  var flushTimer = null, flushing = false, flushAgain = false, flushTries = 0;

  function onlineNow() {
    return !(typeof navigator !== 'undefined' && navigator.onLine === false);
  }
  function isDirty() {
    var sy = syncState();
    return !!(sy.dirtyAt && sy.accessToken);
  }
  function markDirty() {
    var sy = syncState();
    if (!sy.accessToken) return;                 /* nowhere to upload to yet */
    if (!sy.dirtyAt) sy.dirtyAt = new Date().toISOString();
  }
  function pendingCount() {
    var d = data();
    if (!d) return 0;
    var n = (d.invitations || []).length + (d.future || []).length + (d.companies || []).length;
    return n;
  }

  function syncChip() {
    var sy = syncState();
    var connected = !!sy.accessToken;
    var label, cls, sub = '';
    if (!connected) {
      label = bi('محفوظ على الموبايل', 'Saved on this phone');
      cls = 'chip-local';
      sub = bi('اربط السيرفر من الإعدادات عشان يترفع', 'Connect the server in Settings to upload');
    } else if (!onlineNow()) {
      label = bi('أوف لاين', 'Offline');
      cls = 'chip-offline';
      sub = bi('بتتحفظ على الموبايل، وهتترفع لما النت يرجع', 'Saved on the phone, uploads when the connection is back');
    } else if (lastDriveError()) {
      /* the last real outcome wins, and it is said once: a failed copy to his account
         must not sit next to a «متزامن» badge as if both were true */
      label = bi('آخر نسخة على حسابك فشلت', 'The last copy to your account failed');
      cls = 'chip-pending';
      sub = isDirty()
        ? bi('وفي تعديلات مستنية كمان — بياناتك على الموبايل زي ما هي', 'Changes are waiting too - what is on the phone is untouched')
        : bi('بياناتك على الموبايل زي ما هي', 'What is on the phone is untouched');
    } else if (isDirty()) {
      label = bi('فيه تعديلات مستنية', 'Changes waiting');
      cls = 'chip-pending';
      sub = bi('هتترفع لوحدها', 'Uploading by itself');
    } else {
      label = bi('متزامن', 'Synced');
      cls = 'chip-synced';
      sub = sy.lastSyncAt ? esc(sy.lastSyncAt.slice(0, 16).replace('T', ' ')) : '';
    }
    return '<div class="sync-chip ' + cls + '">' +
      '<span class="sync-dot"></span><b>' + label + '</b>' +
      (sub ? '<span class="sync-sub">' + sub + '</span>' : '') + '</div>';
  }

  /** Only the chip is repainted after a background sync: a full re-render would
      throw away a tap that lands while it runs. */
  function refreshChip() {
    var slot = document.getElementById('sync-slot');
    if (slot) slot.innerHTML = syncChip();
  }

  /** The server said the token is no good: this is a sign-in problem, not a bug. */
  function isAuthError(raw) {
    return /\b401\b|UNAUTHENTICATED|INVALID_ID_TOKEN|Missing or invalid authentication|auth\/invalid-id-token|CREDENTIALS_MISMATCH|INVALID_LOGIN_CREDENTIALS|jwt expired|invalid_grant/i.test(String(raw || ''));
  }

  /** Drops the server session but keeps every row on the phone. */
  function forgetSession() {
    var sy = syncState();
    sy.accessToken = '';
    sy.refreshToken = '';
    sy.expiresAt = 0;
    sy.needsSignIn = true;
    sy.lastError = null;
    Store.saveQuiet();
    render();
    toast(bi('الحساب محتاج تسجيل دخول تاني من الإعدادات', 'The account needs signing in again from Settings'));
  }

  function scheduleFlush(delay) {
    if (!isDirty()) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { flushTimer = null; flushNow(); }, delay || 6000);
  }

  /** One flush at a time. A second ask while one is running is remembered and run
      right after, so a change made during a flush is never left behind. */
  function flushNow() {
    var sy = syncState();
    if (!sy.accessToken) return Promise.resolve(false);
    if (!onlineNow()) { render(); return Promise.resolve(false); }
    if (flushing) { flushAgain = true; return Promise.resolve(false); }
    flushing = true;
    return sbToken().then(function (token) {
      if (!token) throw new Error('signed_out');
      var lib = authLib();
      if (!lib || !lib.sync) throw new Error('no_engine');
      return lib.sync(S, token);
    }).then(function (out) {
      var sy2 = syncState();
      var total = 0;
      Object.keys(out.pushed || {}).forEach(function (k) { total += (out.pushed[k] || 0); });
      sy2.dirtyAt = null;
      sy2.lastError = null;
      sy2.lastSyncAt = new Date().toISOString();
      sy2.lastResult = { pushedTotal: total, added: out.added, updated: out.updated, auto: true };
      flushTries = 0;
      Store.saveQuiet();
      flushing = false;
      refreshChip();
      if (flushAgain) { flushAgain = false; return flushNow(); }
      return true;
    }).catch(function (e) {
      flushing = false;
      flushTries++;
      var raw = (e && e.message) ? e.message : String(e);
      var sy3 = syncState();
      /* whatever did not go up is still waiting, so the chip must not say متزامن */
      if (!sy3.dirtyAt) sy3.dirtyAt = new Date().toISOString();
      if (isAuthError(raw)) {
        /* the session is gone (a new install, an expired or revoked token): drop it
           and ask him to sign in, instead of a red Firestore error he cannot act on */
        forgetSession();
        return false;
      }
      sy3.lastError = { hint: sbFriendlyError(raw), raw: raw };
      Store.saveQuiet();
      refreshChip();
      if (!/failed to fetch|networkerror|network request failed|offline/i.test(raw)) {
        showError(bi('فشل رفع التعديلات', "Couldn't upload the changes"), raw, sbFriendlyError(raw));
      }
      return false;
    });
  }

  /** Runs once at boot: the connection coming back is the trigger, not the user. */
  function wireOffline() {
    window.addEventListener('online', function () {
      if (isDirty()) {
        toast(bi('النت رجع، برفع التعديلات', 'Connection is back, uploading the changes'));
        flushNow();
      }
      scheduleAutoBackup(1500);
      render();
    });
    window.addEventListener('offline', function () { render(); });
    setInterval(function () {
      if (isDirty() && onlineNow() && !flushing) flushNow();
    }, 60000);
    if (isDirty()) scheduleFlush(3000);
  }

  /* ---------------- the engine: Supabase today, Firebase after the move ---------------- */
  function fbReady() {
    return !!(window.FB && window.FB.configured && window.FB.configured());
  }
  function engine() {
    return syncState().engine === 'firebase' ? 'firebase' : 'supabase';
  }
  function authLib() {
    return engine() === 'firebase' ? (window.FB || null) : (window.SB || null);
  }
  /** The Firebase account used for the move, kept apart from the live session. */
  function fbSession() {
    var sy = syncState();
    if (!sy.fbSession) sy.fbSession = { email: '', userId: '', accessToken: '', refreshToken: '', expiresAt: 0 };
    return sy.fbSession;
  }
  function fbToken() {
    var f = fbSession();
    if (!window.FB) return Promise.resolve('');
    if (!f.accessToken) return Promise.resolve('');
    if (Date.now() < (f.expiresAt || 0) || !f.refreshToken) return Promise.resolve(f.accessToken);
    return window.FB.refresh(f.refreshToken).then(function (res) {
      var sy = syncState();
      sy.fbSession = {
        email: f.email, userId: res.userId || f.userId,
        accessToken: res.accessToken, refreshToken: res.refreshToken, expiresAt: res.expiresAt
      };
      Store.save();
      return sy.fbSession.accessToken;
    }).catch(function () { return f.accessToken; });
  }

  /* ---------------- updating the app from a published file ----------------
     The page asks the phone to fetch a small JSON file only when he presses the
     button; nothing is downloaded until he presses a second time. The phone does
     the fetching and the download, the page only shows what came back. */
  var UPDATE_URL = 'https://mohassem-eg.github.io/black-list-site/pharma/version.json';

  function installedVersion() {
    var raw = '';
    try { raw = Bridge && Bridge.version ? String(Bridge.version()) : ''; } catch (e) { raw = ''; }
    var m = /\((\d+)\)/.exec(raw);
    return { text: raw, code: m ? parseInt(m[1], 10) : 0 };
  }

  function updateState() {
    if (!ui.update) ui.update = { state: 'idle', info: null, progress: 0, error: '', got: '' };
    return ui.update;
  }

  function updateCard() {
    var u = updateState();
    var inst = installedVersion();
    var head = '<div class="card"><div class="setting-title">' + bi('تحديث التطبيق', 'App update') +
      ' <span class="engine-name">' + esc(inst.text || '') + '</span></div>';
    var body = '';
    if (u.state === 'idle') {
      body = '<div class="setting-sub">' + bi('بيجيب أحدث إصدار من موقعك ويقولك لو فيه جديد. مش بينزّل حاجة لوحده.',
        'Checks the published version and tells you if there is a newer one. It never downloads on its own.') + '</div>';
    } else if (u.state === 'checking') {
      body = '<div class="sync-note">' + bi('بشوف لو فيه إصدار جديد…', 'Checking for a new version…') + '</div>';
    } else if (u.state === 'latest') {
      body = '<div class="ok-hint" style="margin-bottom:8px">' + bi('انت على آخر إصدار (' + esc(u.info && u.info.versionName ? u.info.versionName : inst.text) + '). مفيش حاجة جديدة.',
        'You are on the latest version (' + esc(u.info && u.info.versionName ? u.info.versionName : inst.text) + '). Nothing newer.') + '</div>';
    } else if (u.state === 'new') {
      body = '<div class="sync-note" style="margin-bottom:8px">' + bi('فيه إصدار جديد: ' + esc(u.info.versionName) + ' (رقم ' + u.info.versionCode + ').',
        'A newer version is available: ' + esc(u.info.versionName) + ' (build ' + u.info.versionCode + ').') +

        (u.info.notes ? '<div class="setting-sub" dir="auto">' + esc(u.info.notes) + '</div>' : '') + '</div>' +
        '<button class="btn btn-primary btn-block" data-action="download-update">' + bi('نزّل وثبّت', 'Download and install') + '</button>';
    } else if (u.state === 'downloading') {
      body = '<div class="setting-sub" style="margin-bottom:6px">' + bi('بنزّل… ' + u.progress + '%', 'Downloading… ' + u.progress + '%') + '</div>' +
        '<div class="upd-bar"><div class="upd-fill" style="width:' + u.progress + '%"></div></div>';
    } else if (u.state === 'ready') {
      body = '<div class="ok-hint">' + bi('خلص التحميل (' + esc(u.got) + '). لو المثبّت مفتحش لوحده، افتحه من الإشعار.',
        'Downloaded (' + esc(u.got) + '). If the installer did not open, open it from the notification.') + '</div>';
    } else if (u.state === 'error') {
      body = '<div class="sync-note" style="margin-bottom:8px">' + bi('مش قادر أكمل التحديث دلوقتي.', "Couldn't finish the update just now.") +
        (u.blocked ? '<div class="setting-sub">' + esc(u.blocked) + '</div>' : '') +
        '<div class="sync-raw" dir="ltr">' + esc(u.error) + '</div></div>';
    }
    if (u.state !== 'downloading') {
      body += '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="check-update">' +
        bi(u.state === 'idle' ? 'شوف فيه تحديث' : 'جرّب تاني', u.state === 'idle' ? 'Check for an update' : 'Try again') + '</button>';
    }
    return head + body + '</div>';
  }

  /* ---------------- which build is this, and which update may it take ----------------
     The personal build takes its update from his own Google Drive; the public build
     takes it from the published feed. A manifest that names a different channel or a
     different package is refused outright, so the two can never cross over. */
  /* The feed carries one entry per build variant, keyed by package. The app takes
     only its own entry, so a personal install and a public install update from the
     same place and can never be handed each other's APK. */
  function pickVariant(info) {
    if (!info) return null;
    var pkg = (Bridge && Bridge.packageName) ? String(Bridge.packageName() || '') : '';
    var v = info.variants || null;
    if (v && pkg && v[pkg]) return v[pkg];
    if (v && pkg) return { wrong: 'no entry for ' + pkg };
    return info;                      /* an older feed: one build, as before */
  }

  function updateChannelProblem(info) {
    if (!info) return 'no version in the feed';
    var pkg = (Bridge && Bridge.packageName) ? String(Bridge.packageName() || '') : '';
    if (info.wrong) return info.wrong;
    if (info.package && pkg && String(info.package) !== pkg) return 'wrong_package: ' + info.package;
    if (!info.url) return 'no url';
    return '';
  }

  function checkUpdate() {
    var u = updateState();
    if (!Bridge || !Bridge.checkUpdate) {
      u.state = 'error'; u.error = 'AppBridge.checkUpdate is missing in this build'; render(); return;
    }
    if (!onlineNow()) {
      u.state = 'error'; u.error = bi('مفيش نت دلوقتي', 'No connection right now'); render(); return;
    }
    u.state = 'checking'; u.error = ''; render();
    u.source = 'site';
    try { Bridge.checkUpdate(UPDATE_URL); }
    catch (e) { u.state = 'error'; u.error = String(e && e.message || e); render(); }
  }

  function downloadUpdate() {
    var u = updateState();
    if (!u.info || !u.info.url) { u.state = 'error'; u.error = 'no url'; render(); return; }
    if (!Bridge || !Bridge.downloadUpdate) { u.state = 'error'; u.error = 'AppBridge.downloadUpdate is missing'; render(); return; }
    u.state = 'downloading'; u.progress = 0; render();
    try { Bridge.downloadUpdate(u.info.url, u.info.fileName || ('Pharma-Invitations-' + (u.info.versionName || 'update') + '.apk')); }
    catch (e) { u.state = 'error'; u.error = String(e && e.message || e); render(); }
  }

  /* the phone answers here */
  window.onUpdateInfo = function (raw) {
    var u = updateState();
    var info = null;
    try { info = JSON.parse(String(raw || '')); } catch (e) { info = null; }
    /* a feed may carry one build or one entry per variant: either is readable */
    if (!info || info.ok === false || (!info.versionCode && !info.variants)) {
      u.state = 'error';
      u.error = (info && (info.message || info.code)) ? String(info.message || info.code) : String(raw || '').slice(0, 200);
      render(); return;
    }
    var mine = pickVariant(info);
    var problem = updateChannelProblem(mine);
    if (problem) {
      /* the feed has no build for this app, or names another package: never offer it */
      u.state = 'error';
      u.error = problem;
      u.blocked = bi('الإصدار اللي على الموقع مش لنفس التطبيق — مش هينفع يتثبّت هنا.',
        'The build on the site is not for this app, so it will not be offered here.');
      render();
      return;
    }
    u.info = mine;
    u.blocked = '';
    var inst = installedVersion();
    u.state = (Number(info.versionCode) > Number(inst.code)) ? 'new' : 'latest';
    render();
  };
  window.onUpdateProgress = function (pct) {
    var u = updateState();
    u.state = 'downloading';
    u.progress = Math.max(0, Math.min(100, parseInt(pct, 10) || 0));
    render();
  };
  window.onUpdateReady = function (name) {
    var u = updateState();
    u.state = 'ready'; u.progress = 100; u.got = String(name || '');
    render();
  };
  window.onUpdateFailed = function (raw) {
    var u = updateState();
    var msg = '';
    try { var o = JSON.parse(String(raw || '')); msg = (o && (o.message || o.code)) || String(raw); } catch (e) { msg = String(raw || ''); }
    u.state = 'error'; u.error = msg; render();
  };

  function syncCard() {
    var sy = syncState();
    var connected = !!sy.accessToken;
    var d = data();
    var lines = '';
    if (sy.lastResult) {
      lines = '<div class="setting-sub" style="margin-top:6px">' +
        bi('آخر مزامنة: ', 'Last sync: ') + (sy.lastSyncAt ? esc(sy.lastSyncAt.slice(0, 16).replace('T', ' ')) : '—') +
        '<br>' + bi('اترفع ', 'Uploaded ') + sy.lastResult.pushedTotal +
        ' • ' + bi('اتضاف من السيرفر ', 'Added from the server ') + sy.lastResult.added +
        '</div>';
    }
    var err = '';
    if (sy.lastError) {
      /* The hint is worked out again from the raw text every time it is shown. A
         saved hint belongs to the engine that produced it, and a restored backup
         would otherwise carry a stale one across - that is how a Supabase sentence
         ended up under a Firebase error. */
      var hintNow = sbFriendlyError(sy.lastError.raw, sy.lastError.table);
      err = '<div class="sync-error">' +
        (hintNow ? '<div>' + esc(hintNow) + '</div>' : '') +
        '<div class="sync-raw" dir="ltr">' + esc(sy.lastError.raw || '') + '</div></div>';
    }
    var kept = ((data() && data().conflicts) || []);
    var keptBlock = kept.length ? '<div class="sync-note" style="margin-top:8px">' +
      bi('نسخة أقدم محفوظة (' + kept.length + ')', 'Older versions kept (' + kept.length + ')') +
      '<div class="conf-list">' + kept.slice(0, 5).map(function (c) {
        return '<div class="conf-row"><span dir="auto">' + esc(c.company || c.table || '') + '</span>' +
          '<span class="conf-when">' + esc(String(c.at || '').slice(0, 16).replace('T', ' ')) + '</span></div>';
      }).join('') + '</div></div>' : '';
    var fbBlock = firebaseBlock();
    var orderNote = (engine() === 'supabase' && window.SB && window.SB.orderUnsynced && window.SB.orderUnsynced())
      ? '<div class="sync-note" style="margin-top:8px">' + bi(
          'ترتيب الشركات اليدوي مش بيتبعت للسيرفر لحد ما تضيف عمود واحد. شغّل السطر ده مرة واحدة في SQL Editor:',
          'The hand-made company order is not synced until the database has one column. Run this once in the SQL editor:') +
        '<div class="sync-raw" dir="ltr">alter table public.companies add column if not exists sort_order int not null default 0;</div></div>'
      : '';
    var body;
    if (connected) {
      var pulling = ui.pulling
        ? '<div class="sync-note">' + bi('بجيب بياناتك من السيرفر…', 'Bringing your data down…') + '</div>' : '';
      var note = (!ui.pulling && ui.pullNote) ? '<div class="sync-note">' + esc(ui.pullNote) + '</div>' : '';
      body = '<div class="setting-row"><div><div class="setting-title" dir="auto">' + esc(sy.email || sy.userId) + '</div>' +
        '<div class="setting-sub">' + bi('متصل بالسيرفر', 'Connected to the server') + '</div></div>' +
        '<button class="btn btn-outline btn-sm" data-action="sb-signout">' + bi('خروج', 'Sign out') + '</button></div>' +
        pulling + note +
        orderNote +
        '<button class="btn btn-primary btn-block" style="margin-top:10px" data-action="sb-sync">' +
          bi('مزامنة الآن', 'Sync now') + '</button>' + lines + err;
    } else {
      body = (sy.needsSignIn
        ? '<div class="sync-note" style="margin-bottom:8px">' + bi(
            'الحساب محتاج تسجيل دخول تاني. بياناتك اللي على الموبايل زي ما هي، وأول ما تدخل هتنزل كل حاجة من السيرفر وتتضاف.',
            'The account needs signing in again. What is on the phone is untouched, and once you sign in everything on the server comes down and is added.') + '</div>'
        : '') + '<div class="setting-sub">' + bi(
          'اربط التطبيق بسيرفرك عشان بياناتك تتحفظ بره الموبايل. الإيميل والباسورد بتوعك انت.',
          'Connect the app to your own server so the data also lives off the phone. The email and password are yours.') + '</div>' +
        '<div class="field" style="margin-top:10px"><label>' + bi('الإيميل', 'Email') + '</label>' +
        '<input type="email" id="sb-email" inputmode="email" autocomplete="username" value="' + esc(sy.email || (activeProfile() && activeProfile().email) || '') + '"></div>' +
        '<div class="field"><label>' + bi('الباسورد', 'Password') + '</label>' +
        '<div class="pw-wrap">' +
        '<input class="pw-input" type="password" id="sb-password" autocomplete="current-password">' +
        '<button class="pw-eye" type="button" data-action="toggle-password" data-input="sb-password" aria-pressed="false" ' +
        'aria-label="' + bi('إظهار الباسورد', 'Show the password') + '" title="' + bi('إظهار الباسورد', 'Show the password') + '">' +
        eyeIcon() + '</button>' +
        '</div></div>' +
        '<div class="btn-row"><button class="btn btn-primary" data-action="sb-signup">' + bi('إنشاء حساب', 'Create account') + '</button>' +
        '<button class="btn btn-outline" data-action="sb-signin">' + bi('دخول', 'Sign in') + '</button></div>' +
        '<div class="hint" id="sb-msg">' + bi('الباسورد بيتحفظ على جهازك بس، مش بيتبعت لحد.',
          'The password stays on your device; it is not sent to anyone else.') + '</div>' + err;
    }
    return '<div class="card">' +
      '<div class="setting-title">' + bi('المزامنة مع السيرفر', 'Server sync') +
        ' <span class="engine-name">' + (engine() === 'firebase' ? 'Firebase' : 'Supabase') + '</span></div>' +
      syncChip() + keptBlock + fbBlock + body + '</div>';
  }

  /* The eye inside the password field: shows what he typed, hides it again. It is a
     plain button, so it never submits anything, and the value is never read, stored
     or logged by this code - it only flips the input's type. */
  function eyeIcon() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M2.2 12S5.6 5.8 12 5.8 21.8 12 21.8 12 18.4 18.2 12 18.2 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="3.1"/></svg>';
  }
  function eyeOffIcon() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M2.2 12S5.6 5.8 12 5.8c1.6 0 3 .5 4.2 1.2M21.8 12S18.4 18.2 12 18.2c-1.6 0-3-.5-4.2-1.2"/>' +
      '<path d="M9.6 9.6a3.1 3.1 0 0 0 4.3 4.3"/><path d="m4 4 16 16"/></svg>';
  }
  function togglePassword(btn) {
    var input = document.getElementById((btn && btn.getAttribute('data-input')) || 'sb-password');
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    if (btn) {
      btn.innerHTML = show ? eyeOffIcon() : eyeIcon();
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      var label = show ? bi('إخفاء الباسورد', 'Hide the password') : bi('إظهار الباسورد', 'Show the password');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
    /* what he typed stays exactly as it was, and the caret goes back to the end */
    try {
      input.focus();
      var n = input.value.length;
      input.setSelectionRange(n, n);
    } catch (e) { /* some keyboards refuse setSelectionRange; the value is untouched */ }
  }

  /* ---------------- the move from Supabase to Firebase ----------------
     His phone is the source. The move reads the old server if a session is still
     there (never removing anything), writes the whole thing to Firebase, reads it
     back, and only switches the app over when every table's count matches. */
  function firebaseBlock() {
    if (!fbReady()) return '';
    /* once the app is on Firebase the move card is gone, but the one-time reset of
       the invitations stays reachable here */
    if (engine() === 'firebase') {
      return '<div class="fb-block">' +
        '<div class="setting-title" style="margin-bottom:4px">' + bi('تنظيف دعوات الأدوية من السيرفر', 'Clear the Pharma invitations from the account') + '</div>' +
        '<div class="setting-sub" style="margin-bottom:10px">' + bi(
          'بيحفظ نسخة من اللي على حسابك في Downloads الأول، وبعدين يمسح قسم الدعوات بس ويرفع اللي على الموبايل.',
          'Saves a copy of what is on your account into Downloads first, then clears only the invitations and uploads what the phone holds.') + '</div>' +
        '<button class="btn btn-outline btn-block" data-action="reset-cloud"' + (ui.migrating ? ' disabled' : '') + '>' +
        bi('تنظيف دعوات الأدوية من السيرفر', 'Clear the Pharma invitations from the account') + '</button>' +
        (ui.migrating ? '<div class="sync-note">' + esc(ui.migrationNote || '') + '</div>' : '') +
        '</div>';
    }
    var f = fbSession();
    var head = '<div class="fb-block"><div class="setting-title" style="margin-bottom:4px">' +
      bi('النقل إلى Firebase', 'Move to Firebase') + '</div>' +
      '<div class="setting-sub" style="margin-bottom:10px">' + bi(
        'خطوة واحدة، مرة واحدة. بياناتك اللي على الموبايل هي الأصل، والسيرفر القديم يتقرأ للتأكيد بس.',
        'One step, once. What is on the phone is the source; the old server is only read to check.') + '</div>';
    if (!f.accessToken) {
      return head +
        '<div class="field"><label>' + bi('إيميل Firebase', 'Firebase email') + '</label>' +
        '<input type="email" id="fb-email" inputmode="email" autocomplete="username" value="' +
        esc(f.email || (activeProfile() && activeProfile().email) || '') + '"></div>' +
        '<div class="field"><label>' + bi('باسورد Firebase', 'Firebase password') + '</label>' +
        '<div class="pw-wrap"><input class="pw-input" type="password" id="fb-password" autocomplete="current-password">' +
        '<button class="pw-eye" type="button" data-action="toggle-password" data-input="fb-password" aria-pressed="false" ' +
        'aria-label="' + bi('إظهار الباسورد', 'Show the password') + '">' + eyeIcon() + '</button></div></div>' +
        '<div class="btn-row"><button class="btn btn-primary" data-action="fb-signup">' + bi('إنشاء حساب Firebase', 'Create the Firebase account') + '</button>' +
        '<button class="btn btn-outline" data-action="fb-signin">' + bi('دخول', 'Sign in') + '</button></div>' +
        '<div class="hint">' + bi('نفس الإيميل. لو ده أول مرة على Firebase اضغط «إنشاء حساب» واختار باسورد — يقدر يكون نفسه القديم.',
          'The same email. If this is the first time on Firebase press Create account and choose a password - it can be the old one.') + '</div>' +
        '</div>';
    }
    return head +
      '<div class="setting-row" style="padding-top:0"><div style="min-width:0">' +
      '<div class="setting-title" dir="auto">' + esc(f.email) + '</div>' +
      '<div class="setting-sub">' + bi('متصل بـ Firebase', 'Connected to Firebase') + '</div></div>' +
      '<button class="btn btn-outline btn-sm" data-action="fb-signout">' + bi('خروج', 'Sign out') + '</button></div>' +
      (ui.migrating ? '<div class="sync-note">' + esc(ui.migrationNote || '') + '</div>' : '') +
      '<button class="btn btn-primary btn-block" style="margin-top:10px" data-action="fb-migrate"' +
      (ui.migrating ? ' disabled' : '') + '>' + bi('زامن بياناتي مع Firebase', 'Sync my data with Firebase') + '</button>' +
      '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="reset-cloud"' +
      (ui.migrating ? ' disabled' : '') + '>' + bi('تنظيف دعوات الأدوية من السيرفر', 'Clear the Pharma invitations from the account') + '</button>' +
      '<div class="hint">' + bi('الأول بيقرا اللي على السيرفر: لو السيرفر فيه بياناتك هيقولك الأرقام وينزّلها على الموبايل، ولو الموبايل فيه أكتر بيرفع اللي عليه ويقراه تاني صف صف قبل ما يحوّل التطبيق — ومش بيحوّل لو فيه صف ما وصلش.',
        'It reads the account first: if the account holds your data it names the numbers and brings it down; if the phone holds more it writes it up, reads it back row by row and only then switches the app - and it will not switch if a row did not arrive.') + '</div>' +
      '</div>';
  }

  function countRows(rows) {
    var out = {};
    (window.FB ? window.FB.collections : []).forEach(function (c) {
      out[c] = (rows && rows[c] ? rows[c].length : 0);
    });
    return out;
  }

  var COLL_LABEL = {
    companies: 'شركات', invitations: 'دعوات', products: 'منتجات', reps: 'مندوبين',
    sponsorships: 'رعايات', upcoming: 'قادمة', photos: 'صور'
  };

  /** What the phone itself holds, counted with a throwaway seed so a missing
      session can never make the phone look empty. */
  function phoneCounts() {
    var rows = window.SB.planPush(S, { uid: 'probe' });
    var out = {};
    window.FB.collections.forEach(function (c) { out[c] = (rows[c] || []).length; });
    return out;
  }

  function serverCounts(remote) {
    var out = {};
    window.FB.collections.forEach(function (c) { out[c] = ((remote && remote[c]) || []).length; });
    return out;
  }

  /** «9 دعوات، 4 شركات» - only the collections that hold something. */
  function countsPhrase(counts) {
    var parts = [];
    window.FB.collections.forEach(function (c) {
      if (counts[c]) parts.push(counts[c] + ' ' + (COLL_LABEL[c] || c));
    });
    return parts.length ? parts.join('، ') : 'مفيش حاجة';
  }

  function fbTokenNow() {
    var f = fbSession();
    if (!window.FB || !f.accessToken) return Promise.resolve('');
    if (Date.now() < (f.expiresAt || 0) || !f.refreshToken) return Promise.resolve(f.accessToken);
    return fbToken();
  }

  /** The id seed the rows on the account were written with. Every row id is a
      deterministic hash of (seed | kind | local id), so the seed can be found by
      trying the candidates against rows that already exist on both sides. */
  function pickSeed(remote) {
    var ids = {};
    window.FB.collections.forEach(function (c) {
      ((remote && remote[c]) || []).forEach(function (r) { if (r && r.id) ids[String(r.id)] = 1; });
    });
    var f = fbSession();
    var sy = syncState();
    var cands = [];
    if (sy && sy.userId) cands.push(sy.userId);
    if (f && f.userId) cands.push(f.userId);
    cands.push('');
    var best = null;
    cands.forEach(function (cand) {
      var plan = window.SB.planPush(S, { uid: cand });
      var hit = 0;
      window.FB.collections.forEach(function (c) {
        (plan[c] || []).forEach(function (row) { if (ids[String(row.id)]) hit++; });
      });
      if (!best || hit > best.hit) best = { seed: cand, hit: hit };
    });
    if (best && best.hit > 0) return best.seed;
    return (f && f.userId) || '';
  }

  /* The account is read first, every time. Two directions, never a guess:
     the account holds more -> bring it down (nothing is written up there);
     the phone holds more -> write it up, wait for every write, read it back,
     and only switch the app over when every single row is there. */
  function fbCompare() {
    if (!fbReady()) { showError(bi('Firebase مش متظبط', 'Firebase is not configured'), 'FB_CONFIG is empty in this build'); return; }
    var f = fbSession();
    if (!f.accessToken || !f.userId) {
      showError(bi('سجّل الدخول لـ Firebase الأول', 'Sign in to Firebase first'), 'no Firebase session');
      return;
    }
    ui.migrating = true;
    ui.migrationNote = bi('بقرأ اللي على السيرفر…', 'Reading what is on the account…');
    render();
    fbTokenNow().then(function (t) {
      if (!t) throw new Error('signed_out');
      return window.FB.pullAll(f.userId, t);
    }).then(function (remote) {
      ui.migrating = false;
      ui.migrationNote = '';
      var phone = phoneCounts();
      var server = serverCounts(remote);
      var serverTotal = 0, serverAhead = false;
      window.FB.collections.forEach(function (c) {
        serverTotal += server[c];
        if (server[c] > phone[c]) serverAhead = true;
      });
      if (serverTotal > 0 && serverAhead) {
        /* his real data is on the account and this phone is the emptier one:
           overwriting would be the one unrecoverable mistake, so offer the way back */
        openModal('<h3>' + bi('السيرفر فيه بياناتك', 'Your data is on the account') + '</h3>' +
          '<p class="modal-sub">' + bi('على حسابك: ' + countsPhrase(server) + '. على الموبايل: ' + countsPhrase(phone) + '.',
            'On your account: ' + countsPhrase(server) + '. On the phone: ' + countsPhrase(phone) + '.') + '</p>' +
          '<div class="hint" style="margin-bottom:10px">' + bi('الخطوة دي مش بتكتب حاجة على حسابك. بتنزّل اللي عليه وتضيفه على اللي على الموبايل، ومش بتمسح أي حاجة.',
            'This step writes nothing to your account. It brings down what is there and adds it to the phone, and deletes nothing.') + '</div>' +
          '<div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button>' +
          '<button class="btn btn-primary" data-action="fb-download-confirm">' + bi('نزّل على الموبايل', 'Bring it down') + '</button></div>');
        render();
        return;
      }
      doMigrate(f, remote);
    }).catch(function (e) {
      ui.migrating = false;
      ui.migrationNote = '';
      var raw = (e && e.message) ? e.message : String(e);
      showError(bi('مش قادر أقرأ اللي على السيرفر', "Couldn't read the account"), raw,
        bi('بياناتك على الموبايل زي ما هي. جرّب تاني.', 'What is on the phone is untouched. Try again.'));
      render();
    });
  }

  /* ---------------- one-time reset of the Pharma invitations ----------------
     He asked for the invitations stored on the account to be cleared so the phone
     becomes the source of truth. It saves the account's rows to a file on the
     phone first, deletes only the invitations collection, then writes what the
     phone holds, and reads it back to prove the result. */
  function openResetPreview() {
    var sy = syncState();
    if (engine() !== 'firebase' || !sy.accessToken || !sy.userId) {
      showError(bi('التطبيق لسه على السيرفر القديم', 'The app is not on the new server yet'),
        'engine: ' + engine() + ', signed in: ' + (sy.accessToken ? 'yes' : 'no'));
      return;
    }
    ui.migrating = true;
    ui.migrationNote = bi('بقرأ اللي على السيرفر…', 'Reading what is on the account…');
    render();
    sbToken().then(function (t) {
      if (!t) throw new Error('signed_out');
      return window.FB.pullAll(sy.userId, t).then(function (remote) {
        ui.migrating = false;
        ui.migrationNote = '';
        var server = serverCounts(remote);
        var phone = phoneCounts();
        window.__resetRemote = remote;
        openModal('<h3>' + bi('تنظيف دعوات الأدوية من السيرفر', 'Clear the Pharma invitations from the account') + '</h3>' +
          '<p class="modal-sub">' + bi('على حسابك: ' + countsPhrase(server) + '. على الموبايل: ' + countsPhrase(phone) + '.',
            'On your account: ' + countsPhrase(server) + '. On the phone: ' + countsPhrase(phone) + '.') + '</p>' +
          '<div class="hint" style="margin-bottom:10px">' + bi(
            'هيتشال من حسابك قسم الدعوات بس — المنتجات والشركات والباقي زي ما هو، وباقي التطبيقات مش هتتلمس. وقبل أي مسح، التطبيق بيحفظ نسخة من اللي على السيرفر في مجلد Downloads على الموبايل.',
            'Only the invitations on your account are cleared - products, companies and the rest stay, and the other apps are not touched. Before anything is removed the app saves a copy of what is on the account into the Downloads folder.') + '</div>' +
          '<div class="modal-actions">' +
          '<button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="reset-cloud-do">' +
          bi('امسح وارفع اللي على الموبايل', 'Clear and upload what is on the phone') + '</button>' +
          '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
        render();
      });
    }).catch(function (e) {
      ui.migrating = false;
      ui.migrationNote = '';
      showError(bi('مش قادر أقرأ اللي على السيرفر', "Couldn't read the account"), String((e && e.message) || e));
      render();
    });
  }

  function doResetCloud() {
    var sy = syncState();
    var remote = window.__resetRemote || {};
    closeModal();
    ui.migrating = true;
    ui.migrationNote = bi('بحفظ نسخة من السيرفر الأول…', 'Saving a copy of the account first…');
    render();
    /* 1. the copy that makes this reversible, on the phone, before anything goes */
    var stamp = stampFile();
    var backup = {
      kind: 'pharma-remote-before-reset',
      at: new Date().toISOString(),
      userId: sy.userId,
      email: sy.email,
      counts: serverCounts(remote),
      collections: remote
    };
    var savedName = '';
    if (Bridge && Bridge.exportBackup) {
      try { Bridge.exportBackup(JSON.stringify(backup), 'pharma-remote-before-reset-' + stamp + '.json'); } catch (e) { }
      savedName = 'pharma-remote-before-reset-' + stamp + '.json';
    }
    var token = '';
    var deleted = 0;
    sbToken().then(function (t) {
      if (!t) throw new Error('signed_out');
      token = t;
      /* 2. the invitations collection only */
      var ids = ((remote && remote.invitations) || []).map(function (r) { return r && r.id; }).filter(Boolean);
      ui.migrationNote = bi('بمسح الدعوات من السيرفر…', 'Clearing the invitations on the account…');
      render();
      return window.FB.deleteDocs(sy.userId, 'invitations', ids, t).then(function (n) { deleted = n; });
    }).then(function () {
      /* 3. the phone's rows, as they are right now */
      ui.migrationNote = bi('برفع اللي على الموبايل…', 'Uploading what is on the phone…');
      render();
      var rows = window.SB.planPush(S, { uid: sy.userId });
      return window.FB.pushRows(sy.userId, rows, token).then(function () { return rows; });
    }).then(function (rows) {
      ui.migrationNote = bi('بتأكد إن كل حاجة وصلت…', 'Checking that everything arrived…');
      render();
      return window.FB.pullAll(sy.userId, token).then(function (after) {
        var got = serverCounts(after);
        var want = {};
        window.FB.collections.forEach(function (c) { want[c] = (rows[c] || []).length; });
        /* the reset is about the invitations: those must match exactly. The other
           collections are reported, never judged, because the account may hold rows
           from before that the phone never had. */
        var ok = (got.invitations || 0) === (want.invitations || 0);
        var others = window.FB.collections.filter(function (c) { return c !== 'invitations' && (got[c] || 0) !== (want[c] || 0); });
        ui.migrating = false;
        ui.migrationNote = '';
        sy.lastSyncAt = new Date().toISOString();
        sy.lastError = null;
        Store.save();
        clearError();
        render();
        if (ok) {
          showOk(bi('دعوات الأدوية على السيرفر بقت زي الموبايل', 'The Pharma invitations now match the phone'),
            bi('اتشال ' + deleted + ' دعوة قديمة، واترفعت ' + (want.invitations || 0) + ' دعوة. ' +
               (others.length ? 'وفي أقسام تانية على السيرفر مش على الموبايل: ' + countsPhrase(got) + '. ' : '') +
               (savedName ? 'نسخة السيرفر قبل المسح: ' + savedName : ''),
              deleted + ' old rows cleared, ' + (want.invitations || 0) + ' uploaded.'));
          render();
        } else {
          showError(bi('السيرفر مش مطابق للموبايل', 'The account does not match the phone'),
            'want ' + countsPhrase(want) + ' | got ' + countsPhrase(got),
            bi('نسخة السيرفر قبل المسح محفوظة في Downloads. جرّب «زامن بياناتي مع Firebase» تاني.',
              'The copy from before the reset is in Downloads. Try the sync again.'));
          render();
        }
      });
    }).catch(function (e) {
      ui.migrating = false;
      ui.migrationNote = '';
      showError(bi('التنظيف وقف', 'The reset stopped'), String((e && e.message) || e),
        bi('لو حصل مسح، نسخة السيرفر قبل المسح محفوظة في Downloads. جرّب تاني.',
          'If anything was cleared, the copy from before is in Downloads. Try again.'));
      render();
    });
  }

  /** Brings the account's rows down onto this phone and switches the app to it. */
  function doDownload(f) {
    closeModal();
    if (!f || !f.accessToken || !f.userId) { showError(bi('سجّل الدخول لـ Firebase الأول', 'Sign in to Firebase first'), 'no Firebase session'); return; }
    ui.migrating = true;
    ui.migrationNote = bi('بنزّل بياناتك من السيرفر…', 'Bringing your data down…');
    render();
    fbTokenNow().then(function (t) {
      if (!t) throw new Error('signed_out');
      return window.FB.pullAll(f.userId, t);
    }).then(function (remote) {
      var res = window.SB.mergeAll(S, remote);
      var sy = syncState();
      sy.engine = 'firebase';
      sy.email = f.email;
      sy.userId = f.userId;
      sy.accessToken = f.accessToken;
      sy.refreshToken = f.refreshToken;
      sy.expiresAt = f.expiresAt;
      sy.fbSession = null;
      sy.migratedAt = new Date().toISOString();
      sy.migrationResult = { direction: 'down', counts: serverCounts(remote) };
      sy.lastError = null;
      Store.save();
      ui.migrating = false;
      ui.migrationNote = '';
      clearError();
      render();
      toast(bi('نزلت ' + (res.added || 0) + ' دعوة و' + (res.companies || 0) + ' شركة من حسابك',
        (res.added || 0) + ' invitations and ' + (res.companies || 0) + ' companies came down from the account'));
    }).catch(function (e) {
      ui.migrating = false;
      ui.migrationNote = '';
      var raw = (e && e.message) ? e.message : String(e);
      showError(bi('التنزيل وقف', 'The download stopped'), raw,
        bi('بياناتك على الموبايل زي ما هي، والتطبيق لسه على حاله. جرّب تاني.',
          'What is on the phone is untouched and the app has not changed. Try again.'));
      render();
    });
  }

  /** Writes the phone's rows up, waits for all of them, reads them back, and only
      then switches the app over. One press: no pressing it again to watch numbers
      crawl up. */
  function doMigrate(f, remoteBefore) {
    ui.migrating = true;
    ui.migrationNote = bi('بكتب بياناتك على السيرفر…', 'Writing your data to the account…');
    render();
    var seed = pickSeed(remoteBefore || {});
    var rows = window.SB.planPush(S, { uid: seed });
    var plannedOf = {};
    var plannedCount = {};
    window.FB.collections.forEach(function (c) {
      plannedCount[c] = (rows[c] || []).length;
      (rows[c] || []).forEach(function (row) { plannedOf[String(row.id)] = c; });
    });
    var token = '';
    fbTokenNow().then(function (t) {
      if (!t) throw new Error('signed_out');
      token = t;
      return window.FB.pushRows(f.userId, rows, t);
    }).then(function () {
      ui.migrationNote = bi('بتأكد إن كل صف وصل…', 'Checking that every row arrived…');
      render();
      return window.FB.pullAll(f.userId, token);
    }).then(function (remoteFb) {
      var got = {};
      window.FB.collections.forEach(function (c) {
        ((remoteFb && remoteFb[c]) || []).forEach(function (r) { if (r && r.id) got[String(r.id)] = 1; });
      });
      var missing = {};
      Object.keys(plannedOf).forEach(function (id) {
        if (!got[id]) missing[plannedOf[id]] = (missing[plannedOf[id]] || 0) + 1;
      });
      var server = serverCounts(remoteFb);
      ui.migrating = false;
      ui.migrationNote = '';
      if (Object.keys(missing).length) {
        var line = Object.keys(missing).map(function (c) { return c + ' ' + missing[c]; }).join('، ');
        showError(bi('النقل مش مكتمل — التطبيق لسه على السيرفر القديم', 'The move is incomplete - the app is still on the old server'),
          'missing ' + line + ' | phone ' + countsPhrase(plannedCount) + ' | server ' + countsPhrase(server),
          bi('مفيش حاجة ضاعت: بياناتك على الموبايل زي ما هي. اضغط الزرار تاني — النقل بيكمّل من حيث وقف، ونفس الصفوف بتتحدّث مش بتتكرر.',
            'Nothing is lost: your rows on the phone are untouched. Press the button again - the move continues where it stopped and the same rows are updated, not duplicated.'));
        render();
        return;
      }
      var extras = 0;
      window.FB.collections.forEach(function (c) {
        ((remoteFb && remoteFb[c]) || []).forEach(function (r) { if (r && r.id && !plannedOf[String(r.id)]) extras++; });
      });
      var sy = syncState();
      sy.engine = 'firebase';
      sy.email = f.email;
      sy.userId = f.userId;
      sy.accessToken = f.accessToken;
      sy.refreshToken = f.refreshToken;
      sy.expiresAt = f.expiresAt;
      sy.fbSession = null;
      sy.migratedAt = new Date().toISOString();
      sy.migrationResult = { direction: 'up', counts: plannedCount, extras: extras };
      sy.lastError = null;
      sy.lastSyncAt = new Date().toISOString();
      Store.save();
      clearError();
      render();
      var inv = plannedCount.invitations || 0;
      var comp = plannedCount.companies || 0;
      toast(bi('اتنقلت ' + inv + ' دعوة و' + comp + ' شركة على السيرفر',
        'Moved ' + inv + ' invitations and ' + comp + ' companies to the account'));
    }).catch(function (e) {
      ui.migrating = false;
      ui.migrationNote = '';
      var raw = (e && e.message) ? e.message : String(e);
      showError(bi('النقل وقف', 'The move stopped'), raw,
        bi('التطبيق لسه على السيرفر القديم، وبياناتك على الموبايل سليمة. جرّب تاني.',
          'The app is still on the old server and your data on the phone is intact. Try again.'));
      render();
    });
  }

  /** A plain Arabic line for the errors he is most likely to hit, plus the raw text. */
  function sbFriendlyError(msg, table) {
    var m = String(msg || '');
    /* The Supabase console steps are useless once the app is on Firebase, and
       showing them there is what made the card confusing. */
    var supa = engine() === 'supabase';
    var at = table ? ' (' + table + ')' : '';
    if (/invalid input syntax for type uuid/i.test(m)) {
      return bi('فيه معرّف قديم في البيانات مش مقبول على السيرفر' + at + '. النسخة الجديدة بتحوّله تلقائي — جرّب المزامنة تاني.',
        'An old-style id in the data was rejected by the server' + at + '. The current build converts it automatically - try the sync again.');
    }
    if (supa && /permission denied/i.test(m)) {
      return bi('الحساب متصل، بس السيرفر لسه مش مدّي الصلاحيات على الجداول' + at + '. شغّل سطر الـ grants في SQL Editor مرة واحدة وبعدين جرّب تاني.',
        'Signed in, but the server has not granted table privileges yet' + at + '. Run the grants block in the SQL editor once, then try again.');
    }
    if (supa && /does not exist|Could not find the table|schema cache|relation/i.test(m)) {
      return bi('السيرفر لسه مش عارف الجداول: لازم تشغّل كود الـ SQL في Supabase الأول — SQL Editor ← New query ← الصق الكود ← Run.',
        'The server does not know the tables yet: run the SQL in Supabase first - SQL Editor -> New query -> paste -> Run.');
    }
    if (/row-level security|42501/i.test(m)) {
      return bi('الحساب اللي داخل بيه مش هو صاحب البيانات. اعمل خروج وادخل تاني بنفس الحساب.',
        'The signed-in account does not own these rows. Sign out and back in with the same account.');
    }
    if (supa && /Invalid API key|JWT|401|apikey/i.test(m)) {
      return bi('مفتاح المشروع مش مقبول. راجع إعدادات المشروع في Supabase.',
        'The project key was rejected. Check the project settings in Supabase.');
    }
    if (/password|Invalid login/i.test(m)) {
      return bi('الإيميل أو الباسورد مش مظبوطين.', 'The email or the password is not right.');
    }
    return '';
  }

  window.__sbFriendlyError = sbFriendlyError;

  function sbMessage(text) {
    var el = document.getElementById('sb-msg');
    if (el) el.innerHTML = esc(text);
    else toast(text);
  }

  function sbSaveSession(res) {
    var session = window.SB && window.SB.sessionFrom(res);
    if (!session) return false;
    var sy = syncState();
    sy.accessToken = session.accessToken;
    sy.refreshToken = session.refreshToken;
    sy.userId = session.userId;
    sy.email = session.email;
    sy.expiresAt = session.expiresAt;
    sy.needsSignIn = false;
    Store.save();
    markDirty();              /* whatever is on the phone now belongs on the server */
    scheduleFlush(2500);
    return true;
  }

  function sbNeedConfirm(res) {
    /* Supabase returns a user without an access token when it wants the email confirmed. */
    return !!(res && res.user && !res.access_token);
  }

  function sbToken() {
    var sy = syncState();
    if (!sy.accessToken) return Promise.resolve('');
    if (Date.now() < (sy.expiresAt || 0) || !sy.refreshToken) return Promise.resolve(sy.accessToken);
    var lib = authLib();
    if (!lib || !lib.refresh) return Promise.resolve(sy.accessToken);
    return lib.refresh(sy.refreshToken).then(function (res) {
      sbSaveSession(res);
      return syncState().accessToken;
    }).catch(function () { return sy.accessToken; });
  }

  /** Signing in on a new phone has to end with his data on the screen, without
      him pressing anything. Pull first, merge, then say what happened. */
  function sbPullAfterSignIn() {
    var sy = syncState();
    if (!window.SB || !sy.userId) return;
    ui.pulling = true;
    ui.pullNote = '';
    render();
    sbToken().then(function (token) {
      if (!token) throw new Error('signed_out');
      var lib = authLib();
      if (!lib || !lib.pullAll) throw new Error('no_engine');
      return lib.pullAll(sy.userId, token).then(function (remote) {
        var res = window.SB.mergeAll(S, remote);
        Store.save();
        ui.pulling = false;
        ui.pullNote = (res.added === 0 && res.total === 0)
          ? bi('الحساب ده جديد على السيرفر، مفيش بيانات نازلة. أي حاجة تسجلها هتترفع في أول مزامنة.',
               'This account has nothing on the server yet. Whatever you add goes up on the next sync.')
          : bi('نزلت ' + res.added + ' دعوة و' + res.upcoming + ' قادمة و' + res.companies + ' شركة من السيرفر.',
               res.added + ' invitations, ' + res.upcoming + ' upcoming and ' + res.companies + ' companies came down from the server.');
        render();
        if (res.added || res.upcoming || res.companies) toast(ui.pullNote);
      });
    }).catch(function (e) {
      ui.pulling = false;
      var raw = (e && e.message) ? e.message : String(e);
      var hint = sbFriendlyError(raw);
      ui.pullNote = hint || bi('مش قادر أنزّل بياناتك من السيرفر دلوقتي. جرّب «مزامنة الآن» بعد شوية.',
        "Couldn't bring your data down from the server just now. Try Sync now in a moment.");
      syncState().lastError = { hint: hint, raw: raw };
      Store.saveQuiet();
      /* With no connection this is not an error to shout about: the app opens on
         the data it already has and the chip says it is offline. */
      if (!onlineNow() || /failed to fetch|network|offline|load failed/i.test(raw)) {
        ui.pullNote = bi('مفيش نت دلوقتي. بياناتك اللي على الموبايل شغالة، وهتتزامن لوحدها لما النت يرجع.',
          'No connection right now. What is on the phone works, and it syncs by itself when the network is back.');
        render();
        return;
      }
      showError(bi('مش قادر أنزّل من السيرفر', "Couldn't bring the data down"), raw, hint || '');
      render();
    });
  }

  function sbRunSync() {
    if (!window.SB) return;
    sbToken().then(function (token) {
      if (!token) { toast(bi('اربط السيرفر الأول', 'Connect the server first')); return; }
      toast(bi('بزامن…', 'Syncing…'));
      var lib = authLib();
      if (!lib || !lib.sync) { toast(bi('مفيش سيرفر متاح', 'No server available')); return; }
      return lib.sync(S, token).then(function (out) {
        syncState().lastError = null;
        var total = 0;
        Object.keys(out.pushed).forEach(function (k) { total += out.pushed[k]; });
        var sy = syncState();
        sy.lastSyncAt = new Date().toISOString();
        sy.lastResult = { pushedTotal: total, added: out.added, updated: out.updated };
        sy.dirtyAt = null;              /* everything went up: nothing is waiting */
        Store.saveQuiet();
        render();
        toast(bi('خلصت المزامنة', 'Sync finished'));
      });
    }).catch(function (e) {
      var raw = (e && e.message) ? e.message : String(e);
      var where = (e && e.table) ? String(e.table) : '';
      if (isAuthError(raw)) { forgetSession(); return; }
      syncState().lastError = { hint: sbFriendlyError(raw, where), raw: raw, table: where };
      Store.saveQuiet();
      /* a dropped connection is not the same as a refused one, and either way he
         has to be told the rows are still on his phone */
      var noNet = /Failed to fetch|NetworkError|network|timeout|ENOTFOUND|net::|ERR_/i.test(raw);
      var safeLine = bi('بياناتك محفوظة على الموبايل زي ما هي، وهتترفع لوحدها أول ما النت يرجع.',
        'Your rows are safe on this device and go up by themselves when the connection is back.');
      var hintNow = sbFriendlyError(raw, where);
      showError(noNet ? bi('مفيش اتصال بالسيرفر', 'No connection to the server')
                      : bi('فشلت المزامنة مع السيرفر', 'Sync with the server failed'),
        raw, safeLine + (hintNow ? ' — ' + hintNow : ''));
      render();
      toast(noNet ? bi('مفيش نت — البيانات محفوظة على الموبايل', 'No connection - your rows are safe on the phone')
                  : bi('المزامنة وقفت', 'Sync failed'));
    });
  }

  /** Sign in (or create the account) on Firebase, for the move only. */
  function firebaseAuth(creating) {
    if (!fbReady()) {
      showError(bi('Firebase مش متظبط', 'Firebase is not configured'), 'FB_CONFIG is empty in this build');
      return;
    }
    var em = (document.getElementById('fb-email') || {}).value || '';
    var pw = (document.getElementById('fb-password') || {}).value || '';
    if (!em || !pw) { showError(bi('اكتب الإيميل والباسورد', 'Type the email and the password'), ''); return; }
    var call = creating ? window.FB.signUp(em, pw) : window.FB.signIn(em, pw);
    call.then(function (session) {
      var sy = syncState();
      sy.fbSession = {
        email: session.email || em,
        userId: session.userId,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresAt: session.expiresAt
      };
      Store.save();
      clearError();
      render();
      toast(bi('متصل بـ Firebase — اضغط «انقل بياناتي»', 'Connected to Firebase - press Move my data'));
    }).catch(function (e) {
      var raw = (e && e.message) ? e.message : String(e);
      var hint = '';
      if (/EMAIL_EXISTS/i.test(raw)) hint = bi('الإيميل ده معمول بالفعل على Firebase — اضغط «دخول» بدل «إنشاء حساب».',
        'That email already has a Firebase account - press Sign in instead.');
      else if (/EMAIL_NOT_FOUND/i.test(raw)) hint = bi('الإيميل ده مش معمول على Firebase — اضغط «إنشاء حساب».',
        'That email has no Firebase account yet - press Create account.');
      else if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/i.test(raw)) hint = bi('الباسورد مش مظبوط.', 'The password is not right.');
      else if (/WEAK_PASSWORD/i.test(raw)) hint = bi('الباسورد قصير — ٦ حروف على الأقل.', 'The password is too short - six characters at least.');
      showError(bi('Firebase رفض الدخول', 'Firebase refused the sign-in'), raw, hint);
      render();
    });
  }

  function viewSettings() {
    var p = activeProfile();
    var d = data();
    return '' +
      '<section class="section">' +
      '  <div class="card">' +
      '    <div class="profile-row">' +
      '      <div class="avatar">' + esc(initial(p.name)) + '</div>' +
      '      <div style="min-width:0"><div class="company-name" dir="auto">' + esc(p.name || 'بدون اسم') + '</div>' +
      '      <div class="company-products" dir="auto">' + esc(p.email) + '</div></div>' +
      '    </div>' +
      '    <div class="setting-row"><div><div class="setting-title">الحساب</div><div class="setting-sub">' + (currentLang() === 'ar'
        ? S.profiles.length + ' حساب على الجهاز'
        : S.profiles.length + (S.profiles.length === 1 ? ' account on this device' : ' accounts on this device')) + '</div></div>' +
      '    <button class="btn btn-outline" style="padding:8px 12px;font-size:12px" data-action="switch-profile">تبديل / إضافة</button></div>' +
      '  </div>' +
      '</section>' +
      languageCard(d) +
      updateCard() +
      syncCard() +
      trashCard(d) +
      googleCard() +
      backupCard(d) +
      csvCard() +
      '<section class="section">' +
      '  <div class="note-box">' +
      '    <b style="color:var(--ink)">' + bi('عن التطبيق', 'About') + '</b><br>' +
      '    ' + bi('الإصدار', 'Version') + ' ' + esc(appVersion()) + ' • ' +
      bi('بياناتك محفوظة على جهازك، ولو فعّلت المزامنة بتتحفظ على السيرفر بتاعك انت.',
         'Your data lives on your phone; with sync on it is also kept on your own server.') + '<br>' +
      '    ' + bi('قائمة مراجعة الشهر تذكير فقط، ومنفصلة عن الدعوات والتكاليف. قرار وصف الدوا بيفضل حسب حالة المريض.',
         'The monthly review list is a reminder only, separate from invitations and costs. Prescribing stays the doctor\'s call.') +
      '  </div>' +
      '</section>';
  }

  /** The real build the phone is running, so two installs can be told apart. */
  function appVersion() {
    var v = '', pkg = '';
    try { v = (Bridge && Bridge.version) ? String(Bridge.version() || '') : ''; } catch (e) { v = ''; }
    try { pkg = (Bridge && Bridge.packageName) ? String(Bridge.packageName() || '') : ''; } catch (e) { pkg = ''; }
    if (!v) return '1.0';
    return pkg ? v + ' • ' + pkg : v;
  }

  /* ---------------- google account ---------------- */
  function googleAvailable() {
    try {
      return !!(Bridge && Bridge.authAvailable && Bridge.authAvailable());
    } catch (e) {
      return false;
    }
  }

  function googleEmail() {
    try {
      return (Bridge && Bridge.accountEmail) ? Bridge.accountEmail() : null;
    } catch (e) {
      return null;
    }
  }

  function lastBackupText() {
    var stamp = lastBackupStamp();
    if (!stamp) return bi('لسه مفيش نسخة', 'No copy yet');
    var d = new Date(stamp);
    if (isNaN(d.getTime())) return bi('لسه مفيش نسخة', 'No copy yet');
    var time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    return Core.formatDMY(Core.isoDay(d)) + ' - ' + time;
  }


  /** The «البيانات» card: the same buttons, in the same order, as My Income. */
  /** The backup card: one control for a copy on the phone, one for a copy on his
      account, and one way in to restoring. Nothing else in Settings saves. */
  function backupCard(d) {
    var connected = !!googleEmail();
    var locals = localCopies();
    return '<section class="section">' +
      '<div class="card">' +
      '<div class="setting-title" style="margin-bottom:4px">' + bi('النسخ الاحتياطي', 'Backup') + ' <span style="font-weight:500;color:var(--muted);font-size:11px">Backup</span></div>' +
      '<div class="setting-sub" style="margin-bottom:10px">' + (currentLang() === 'ar'
        ? d.invitations.length + ' دعوة • ' + d.pins.length + ' منتج مثبّت'
        : d.invitations.length + (d.invitations.length === 1 ? ' invitation • ' : ' invitations • ') +
          d.pins.length + (d.pins.length === 1 ? ' pinned product' : ' pinned products')) + '</div>' +
      '<div class="setting-title" style="font-size:13px;margin-bottom:2px">' + bi('نسخة على الموبايل', 'A copy on the phone') + '</div>' +
      '<div class="setting-sub" style="margin-bottom:12px">' + bi('بتتحفظ لوحدها مع كل تعديل، من غير ما تضغط حاجة. ',
        'Saved by itself with every change, without pressing anything. ') + esc(phoneCopyLine()) + '</div>' +
      (lsGet('pharma.lastPhoneCopyError')
        ? '<div class="sync-error" style="margin-bottom:12px">' + bi('آخر نسخة على الموبايل ما اتحفظتش', 'The last phone copy did not save') +
          '<div class="sync-raw" dir="ltr">' + esc(lsGet('pharma.lastPhoneCopyError')) + '</div></div>'
        : '') +
      '<button class="btn btn-primary btn-block" data-action="drive-backup-now"' + (ui.driveBusy ? ' disabled' : '') + '>' +
      (ui.driveBusy ? bi('بينسخ دلوقتي…', 'Copying now…') : bi('احفظ نسخة على حسابك', 'Save a copy on your account')) + '</button>' +
      '<div class="hint" style="margin:6px 0 12px">' + (connected
        ? bi('بتتحفظ في حسابك على Google، فتفضل موجودة لو الموبايل ضاع. آخر نسخة: ', 'Saved in your Google account, so it survives a lost phone. Last copy: ') + esc(lastBackupText())
        : bi('لسه مش مربوط بحساب Google — الزرار هيطلب تسجيل الدخول مرة واحدة.',
             'No Google account is connected yet - the button asks you to sign in once.')) + '</div>' +
      '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="export-file">' +
      bi('نزّل نسخة كملف على الموبايل', 'Save a copy as a file on the phone') + '</button>' +
      '<div class="hint" style="margin:6px 0 12px">' + bi(
        'بيكتب ملف JSON في مجلد Downloads بتاع الموبايل، ويفتحلك المشاركة عشان تبعته لنفسك. نفس الملف اللي «استرجاع من ملف» بيقراه.',
        'Writes a JSON file into the phone\'s Downloads folder and opens the share sheet so you can send it to yourself. It is the same file «Restore from a file» reads.') + '</div>' +
      '<button class="btn btn-outline btn-block" data-action="nav" data-view="backups">' + bi('استرجاع من نسخة', 'Restore from a copy') + '</button>' +
      '<div class="hint" style="margin:6px 0 0">' + bi(
        'بيفتحلك نسخ الموبايل ونسخ حسابك، وتختار اللي ترجّعها.',
        'Opens the copies on the phone and on your account; you pick the one to restore.') + '</div>' +
      '</div>' +
      '</section>';
  }

  /** CSV is for looking at the numbers in a spreadsheet - it is not a backup. */
  function csvCard() {
    return '<section class="section">' +
      '<div class="card">' +
      '<div class="setting-title">' + bi('تصدير للجدول (CSV)', 'Export for a spreadsheet (CSV)') + '</div>' +
      '<div class="setting-sub" style="margin:4px 0 10px">' + bi(
        'ملف تفتحه في برنامج الجداول وتشوف فيه الدعوات والتكاليف. ده مش نسخة احتياطية ومش بيترجع منه.',
        'A file you open in a spreadsheet app to see the invitations and costs. This is not a backup and cannot be restored from.') + '</div>' +
      '<button class="btn btn-outline btn-block" data-action="export-csv">' + bi('تصدير CSV', 'Export CSV') + '</button>' +
      '</div>' +
      '</section>';
  }

  function googleCard() {
    if (!googleAvailable()) return '';
    var email = googleEmail();
    if (email) {
      return '<section class="section">' +
        '<div class="card">' +
        '  <div class="setting-row" style="padding-top:0">' +
        '    <div style="min-width:0"><div class="setting-title">حساب Google</div>' +
        '    <div class="setting-sub" dir="auto">' + esc(email) + '</div></div>' +
        '    <span class="pill pill-cost">متصل</span>' +
        '  </div>' +
        '  <div class="setting-row" style="padding-top:0">' +
        '    <div style="min-width:0"><div class="setting-title">' + bi('النسخ التلقائي', 'Automatic copies') + '</div>' +
        '    <div class="setting-sub">' + bi('التطبيق بيحفظ نسخة لوحده بعد أي تعديل، على الأكثر مرة كل ١٠ دقايق.',
             'The app saves one by itself after a change, at most once every ten minutes.') + '</div></div>' +
        '    <button class="btn ' + (autoBackupOn() ? 'btn-primary' : 'btn-outline') + '" style="flex:0 0 auto;padding:9px 13px" data-action="toggle-auto-backup">' +
        (autoBackupOn() ? bi('شغال', 'On') : bi('مقفول', 'Off')) + '</button>' +
        '  </div>' +
        (lastDriveError()
          ? '<div class="sync-error">' + bi('آخر محاولة نسخ فشلت', 'The last copy failed') +
            '<div class="sync-raw" dir="ltr">' + esc(lastDriveError()) + '</div></div>'
          : '') +
        '  <button class="btn btn-outline btn-block" style="margin-top:10px;color:var(--red)" data-action="google-signout">تسجيل الخروج من Google</button>' +
        '</div>' +
        '</section>';
    }
    return '<section class="section">' +
      '<div class="card">' +
      '  <div class="setting-title">تسجيل الدخول بجوجل</div>' +
      '  <div class="setting-sub" style="margin:4px 0 10px">تدخل بحسابك، والتطبيق يحفظ نسخة احتياطية في الـDrive بتاعك انت. الصلاحية لملف النسخة بس.</div>' +
      '  <button class="btn btn-primary btn-block" data-action="google-signin">تسجيل الدخول بجوجل</button>' +
      '</div>' +
      '</section>';
  }

  /* ---------------- modals ---------------- */
  function closeModal() { document.getElementById('modal-root').innerHTML = ''; }
  function openModal(html) { document.getElementById('modal-root').innerHTML = '<div class="modal-backdrop" data-action="close-modal"><div class="modal" data-stop="1">' + html + '</div></div>'; }

  function openPinModal(company, product) {
    var now = new Date();
    var year = Math.floor(ui.month / 100), month = ui.month % 100;
    var monthOpts = MONTHS_AR.map(function (m, i) {
      return '<option value="' + (i + 1) + '"' + (i + 1 === month ? ' selected' : '') + '>' + m + '</option>';
    }).join('');
    var yearOpts = '';
    for (var y = now.getFullYear() - 1; y <= now.getFullYear() + 2; y++) {
      yearOpts += '<option value="' + y + '"' + (y === year ? ' selected' : '') + '>' + y + '</option>';
    }
    var durations = [1, 3, 6, 12].map(function (n) {
      return '<button type="button" class="dur-chip' + (n === 1 ? ' on' : '') + '" data-action="pick-duration" data-months="' + n + '">' +
        (n === 1 ? bi('شهر واحد', '1 month') : n + ' ' + bi('شهور', 'months')) + '</button>';
    }).join('');
    ui.pinMonths = 1;
    openModal('<h3>' + bi('ثبّت في قائمة الشهر', 'Pin to the monthly review') + '</h3>' +
      '<p class="modal-sub" dir="auto">' + esc(product) + ' — ' + esc(company) + '</p>' +
      '<div class="field"><label>' + bi('لمدة قد إيه', 'For how long') + '</label>' +
      '<div class="dur-row" id="pin-durations">' + durations + '</div></div>' +
      '<div class="field"><label>' + bi('يبدأ من شهر', 'Starting month') + '</label><select id="pin-month">' + monthOpts + '</select></div>' +
      '<div class="field"><label>' + bi('السنة', 'Year') + '</label><select id="pin-year">' + yearOpts + '</select></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="confirm-pin" data-company="' + esc(company) + '" data-product="' + esc(product) + '">' + bi('ثبّت', 'Pin') + '</button>' +
      '<button class="btn btn-outline" data-action="close-modal">' + bi('إلغاء', 'Cancel') + '</button></div>');
  }

  function openSponsorCashModal(companyName, existing) {
    var x = existing || { amount: '', frequency: 'once' };
    var opts = Object.keys(Core.SPONSOR_FREQ).map(function (k) {
      return '<option value="' + k + '"' + (x.frequency === k ? ' selected' : '') + '>' + Core.SPONSOR_FREQ[k] + '</option>';
    }).join('');
    openModal('<h3>' + (existing ? 'تعديل الفلوس' : 'فلوس من الشركة') + '</h3>' +
      '<p class="modal-sub">' + esc(companyName) + '</p>' +
      '<div class="field"><label>المبلغ</label>' +
      '<input type="text" id="sp-amount" inputmode="decimal" value="' + esc(x.amount) + '" placeholder="0"></div>' +
      '<div class="field"><label>بتتكرر إزاي</label><select id="sp-freq">' + opts + '</select></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="save-sponsor-cash" data-name="' + esc(companyName) + '" data-id="' + esc(existing ? existing.id : '') + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function openSponsorItemModal(companyName, existing) {
    var x = existing || { name: '', price: '', category: 'غير ذلك' };
    var opts = Core.SPONSOR_CATS.map(function (c) {
      return '<option value="' + esc(c) + '"' + (x.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    openModal('<h3>' + (existing ? 'تعديل الحاجة' : 'حاجة للعيادة') + '</h3>' +
      '<p class="modal-sub">' + esc(companyName) + '</p>' +
      '<div class="field"><label>اسم الحاجة</label>' +
      '<input type="text" id="sp-name" value="' + esc(x.name) + '" placeholder="يافطة، برنتر، تلفزيون…"></div>' +
      '<div class="field"><label>النوع</label><select id="sp-cat">' + opts + '</select></div>' +
      '<div class="field"><label>القيمة</label>' +
      '<input type="text" id="sp-price" inputmode="decimal" value="' + esc(x.price) + '" placeholder="0"></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="save-sponsor-item" data-name="' + esc(companyName) + '" data-id="' + esc(existing ? existing.id : '') + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function findSponsorCash(companyName, id) {
    var c = Core.findCompany(data(), companyName);
    var found = null;
    Core.sponsorshipsOf(c).cash.forEach(function (x) { if (x.id === id) found = x; });
    return found;
  }

  function findSponsorItem(companyName, id) {
    var c = Core.findCompany(data(), companyName);
    var found = null;
    Core.sponsorshipsOf(c).items.forEach(function (x) { if (x.id === id) found = x; });
    return found;
  }

  function openCompanyModal(name) {
    var d = data();
    var c = Core.findCompany(d, name) || { name: name, mainProduct: '', otherProducts: '', notes: '' };
    openModal('<h3>بيانات الشركة</h3><p class="modal-sub">تظهر في صفحة الشركة والبحث</p>' +
      '<div class="field"><label>اسم الشركة</label><input type="text" id="co-name" value="' + esc(c.name) + '"></div>' +
      '<div class="field"><label>المنتج الرئيسي</label><input type="text" id="co-main" value="' + esc(c.mainProduct) + '"></div>' +
      '<div class="field"><label>المنتجات الأخرى</label><input type="text" id="co-other" value="' + esc(c.otherProducts) + '"><div class="hint">افصل بينهم بفاصلة</div></div>' +
      '<div class="field"><label>ملاحظات عامة</label><textarea id="co-notes">' + esc(c.notes) + '</textarea></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="save-company" data-name="' + esc(name) + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function openDeleteModal(id) {
    var d = data();
    var inv = null;
    d.invitations.forEach(function (i) { if (i.id === id) inv = i; });
    if (!inv) return;
    openModal('<h3>حذف الدعوة</h3><p class="modal-sub">' + esc(inv.company) + ' — ' + fmtDate(inv.date) + ' — ' + money(inv.cost) + '</p>' +
      '<div class="modal-actions"><button class="btn btn-danger" data-action="confirm-delete" data-id="' + esc(id) + '">احذف</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function openFutureDeleteModal(id) {
    var d = data();
    var f = null;
    (d.future || []).forEach(function (x) { if (x.id === id) f = x; });
    if (!f) return;
    openModal('<h3>حذف الدعوة القادمة</h3><p class="modal-sub">' + esc(f.packaging || f.location) + ' — ' + fmtDate(f.date) + '</p>' +
      '<div class="modal-actions"><button class="btn btn-danger" data-action="confirm-delete-future" data-id="' + esc(f.id) + '">احذف</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function openProfileModal() {
    var rows = S.profiles.map(function (p) {
      return '<div class="setting-row"><div><div class="setting-title">' + esc(p.name) + (p.id === S.activeProfileId ? ' ✓' : '') + '</div>' +
        '<div class="setting-sub">' + esc(p.email) + '</div></div>' +
        (p.id === S.activeProfileId ? '' : '<button class="btn btn-outline" style="padding:6px 10px;font-size:11.5px" data-action="use-profile" data-id="' + esc(p.id) + '">فتح</button>') +
        '</div>';
    }).join('');
    openModal('<h3>الحسابات على الجهاز</h3><p class="modal-sub">كل حساب له دعواته وشركاته لوحده</p>' + rows +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="add-profile">إضافة حساب</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إغلاق</button></div>');
  }

  function openAddProfileModal() {
    openModal('<h3>حساب جديد</h3><p class="modal-sub">بيانات الحساب الجديد على نفس الجهاز</p>' +
      '<div class="field"><label>بريدك</label><input type="email" id="np-email" inputmode="email"></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="create-profile">إضافة</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  /* ---------------- actions ---------------- */
  /** Email only: the display name comes from the address, so there is one less
      thing to type on a new phone. */
  function nameFromEmail(email) {
    var local = String(email || '').split('@')[0] || '';
    local = local.replace(/[._\-]+/g, ' ').trim();
    if (!local) return bi('حسابي', 'My account');
    return local.charAt(0).toUpperCase() + local.slice(1);
  }

  function createProfileFromFields(nameId, emailId) {
    var nameEl = document.getElementById(nameId);
    var name = nameEl ? (nameEl.value || '') : '';
    var email = (document.getElementById(emailId) || {}).value || '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email).trim())) { toast(bi('اكتب بريد صح', 'Type a valid email')); return; }
    if (!String(name).trim()) name = nameFromEmail(email);
    var p = Core.addProfile(S, name, email);
    Store.save();
    closeModal();
    ui.draft = null;
    toast(bi('أهلاً ', 'Welcome, ') + p.name);
    nav('home');
  }

  function backup() {
    var payload = Core.backupPayload(S);
    var text = JSON.stringify(payload, null, 2);
    var fname = 'pharma-invitations-' + Core.todayISO() + '.json';
    if (Bridge && Bridge.saveBackup) {
      Bridge.saveBackup(text, fname, 'application/json');
      return;
    }
    var blob = new Blob([text], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('تم تنزيل النسخة الاحتياطية');
  }

  function restore() {
    if (Bridge && Bridge.openBackup) { Bridge.openBackup(); return; }
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { window.onImportData(String(reader.result)); };
      reader.readAsText(file);
    };
    input.click();
  }

  window.onBackupSaved = function (name) {
    toast(bi('اتحفظت في المكان اللي اخترته: ', 'Saved where you chose: ') + (name || ''));
  };
  window.onBackupError = function (msg) {
    showError(bi('مش قادر أحفظ النسخة', "Couldn't save the copy"), String(msg || ''));
  };
  window.onImportData = function (text) {
    try {
      var payload = JSON.parse(text);
      var before = data().invitations.length;
      Core.restoreBackupInto(S, payload);
      Store.save();
      ui.draft = null;
      ui.futureDraft = null;
      ui.pinTarget = null;
      if ((location.hash || '').indexOf('invitation') >= 0) location.hash = '#invitations';
      render();
      toast('تمت الاستعادة: ' + data().invitations.length + ' دعوة');
    } catch (e) {
      showError(bi('الملف ده مش نسخة احتياطية صحيحة', 'That file is not a valid backup'), String((e && e.message) || e));
    }
  };
  window.onImportError = function (msg) {
    showError(bi('مش قادر أقرا الملف', "Couldn't read the file"), String(msg || ''));
  };

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    /* A tap on the sheet itself - a label, an input, a native picker - is not a
       tap on the dark area behind it. Without this the nearest [data-action] above
       any field is the backdrop, so tapping a field closed the sheet and threw the
       screen away under his finger. */
    if (el.classList.contains('modal-backdrop')) {
      if (ev.target.closest && ev.target.closest('.modal')) return;
      closeModal();
      return;
    }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'nav') { nav(el.getAttribute('data-view')); return; }
    if (action === 'sb-signup' || action === 'sb-signin') {
      var em = (document.getElementById('sb-email') || {}).value || '';
      var pw = (document.getElementById('sb-password') || {}).value || '';
      if (!em || !pw) { sbMessage(bi('اكتب الإيميل والباسورد', 'Type the email and the password')); return; }
      var lib = authLib();
      if (!lib) { sbMessage(bi('محتاج نت الأول', 'Needs a connection')); return; }
      var callP = action === 'sb-signup' ? lib.signUp(em, pw) : lib.signIn(em, pw);
      callP.then(function (res) {
        if (sbNeedConfirm(res)) {
          sbMessage(bi('السيرفر بيطلب تأكيد الإيميل. في Supabase افتح Authentication ← Sign In / Providers ← Email واقفل «Confirm email»، وبعدها اضغط إنشاء حساب تاني.',
            'The server is asking to confirm the email. In Supabase open Authentication -> Providers -> Email and switch off "Confirm email", then press Create account again.'));
          return;
        }
        if (sbSaveSession(res)) {
          render();
          toast(bi('اتصل بالسيرفر', 'Connected to the server'));
          sbPullAfterSignIn();
        } else {
          sbMessage(bi('مش قادر أدخل. راجع الإيميل والباسورد.', "Couldn't sign in. Check the email and password."));
        }
      }).catch(function (e) {
        var m = (e && e.message) || '';
        if (/confirm/i.test(m)) {
          sbMessage(bi('السيرفر بيطلب تأكيد الإيميل. في Supabase افتح Authentication ← Sign In / Providers ← Email واقفل «Confirm email».',
            'The server wants the email confirmed. In Supabase open Authentication -> Providers -> Email and switch off "Confirm email".'));
        } else {
          var hint = sbFriendlyError(m);
          syncState().lastError = { hint: hint, raw: m };
          Store.save();
          sbMessage((hint ? hint + ' — ' : '') + m);
        }
      });
      return;
    }
    if (action === 'sb-sync') { sbRunSync(); return; }
    if (action === 'flush-now') { flushNow(); return; }
    if (action === 'check-update') { checkUpdate(); return; }
    if (action === 'download-update') { downloadUpdate(); return; }
    if (action === 'sb-signout') {
      var sy = syncState();
      sy.accessToken = ''; sy.refreshToken = ''; sy.expiresAt = 0;
      Store.save(); render();
      toast(bi('خرجت من السيرفر', 'Signed out of the server'));
      return;
    }
    if (action === 'restore-trash') {
      var rr = Core.restoreFromTrash(data(), el.getAttribute('data-id'));
      if (rr.ok) { Store.save(); render(); toast(bi('رجعت الدعوة تاني', 'Invitation restored')); }
      else toast(bi('مش لاقي الدعوة دي في السلة', 'That invitation is not in the bin'));
      return;
    }
    if (action === 'pick-photo') {
      var pin = document.getElementById('photo-input');
      if (!pin) return;
      ui.photoTarget = el.getAttribute('data-product') || '';
      pin.click();
      return;
    }
    if (action === 'clear-photo') {
      var cname = el.getAttribute('data-product') || '';
      if (ui.draft && ui.draft.productPhotos) delete ui.draft.productPhotos[cname];
      if (ui.draft && ui.draft.id) {
        var dd0 = data();
        dd0.photoTombstones = Array.isArray(dd0.photoTombstones) ? dd0.photoTombstones : [];
        dd0.photoTombstones.unshift({ invitation: ui.draft.id, product: cname, at: new Date().toISOString() });
        if (dd0.photoTombstones.length > 60) dd0.photoTombstones.length = 60;
        Store.save();
      }
      render();
      toast(bi('اتشالت صورة المنتج', 'Product photo removed'));
      return;
    }
    if (action === 'cal-move') {
      var cal = calState();
      var delta = parseInt(el.getAttribute('data-delta'), 10) || 0;
      var mm = cal.m - 1 + delta;
      cal.y += Math.floor(mm / 12);
      mm = ((mm % 12) + 12) % 12;
      cal.m = mm + 1;
      cal.day = '';
      render();
      return;
    }
    if (action === 'cal-today') {
      var nd = new Date();
      ui.cal = { y: nd.getFullYear(), m: nd.getMonth() + 1, day: Core.todayISO() };
      render();
      return;
    }
    if (action === 'cal-goto') {
      var target = el.getAttribute('data-date') || '';
      var cs2 = calState();
      cs2.y = parseInt(target.slice(0, 4), 10) || cs2.y;
      cs2.m = parseInt(target.slice(5, 7), 10) || cs2.m;
      cs2.day = target;
      render();
      return;
    }
    if (action === 'cal-day') {
      var cs = calState();
      var picked = el.getAttribute('data-date');
      cs.day = cs.day === picked ? '' : picked;
      if (!cs.day) return render();
      var py = parseInt(picked.slice(0, 4), 10), pm = parseInt(picked.slice(5, 7), 10);
      cs.y = py;
      cs.m = pm;
      render();
      var box = document.getElementById('day-details');
      if (box) { try { box.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {} }
      return;
    }
    if (action === 'go-settings') { nav('settings'); return; }
    if (action === 'new-invitation') { ui.draft = null; go('invitation/new'); return; }
    if (action === 'add-invitation-for') {
      /* the ordinary invitation form, opened with that company already filled in */
      var forName = el.getAttribute('data-name') || '';
      var draft = newDraft();
      draft.company = forName;
      ui.draft = draft;
      go('invitation/new');
      return;
    }
    if (action === 'open-invitation') { go('view/' + el.getAttribute('data-id')); return; }
    if (action === 'edit-invitation') { ui.draft = null; go('invitation/' + el.getAttribute('data-id')); return; }
    if (action === 'same-company-invitation') { seedSameCompany(el.getAttribute('data-id')); return; }
    if (action === 'delete-invitation') { openDeleteModal(el.getAttribute('data-id')); return; }
    if (action === 'reset-cloud') { openResetPreview(); return; }
    if (action === 'reset-cloud-do') { doResetCloud(); return; }
    if (action === 'export-file') { exportBackupFile(); return; }
    if (action === 'share-export') {
      if (pendingExport && pendingExport.uri && Bridge && Bridge.shareFile) {
        try { Bridge.shareFile(pendingExport.uri, 'application/json', pendingExport.name); }
        catch (e) { showError(bi('مش قادر أفتح المشاركة', "Couldn't open the share sheet"), String((e && e.message) || e)); }
      } else if (pendingExport && pendingExport.path) {
        toast(bi('الملف هنا: ', 'The file is at: ') + pendingExport.path);
      }
      return;
    }
    if (action === 'dupes-preview') { openDupePreview(); return; }
    if (action === 'dupes-clean') { cleanDupes(); return; }
    if (action === 'confirm-delete') {
      Core.deleteInvitation(data(), el.getAttribute('data-id'));
      Store.save(); closeModal();
      if (route().name === 'view') { nav('invitations'); } else { render(); }
      toast('تم حذف الدعوة'); return;
    }
    if (action === 'cancel-form') { ui.draft = null; nav('invitations'); return; }
    if (action === 'save-invitation') { saveForm(); return; }
    if (action === 'add-rep-row') {
      var rbox = document.getElementById('rep-rows');
      if (!rbox) return;
      if (rbox.querySelectorAll('.rep-row').length >= 3) { toast('تلات مندوبين كفاية'); return; }
      var holder2 = document.createElement('div');
      holder2.innerHTML = repRows([{}, {}]);
      rbox.appendChild(holder2.children[0]);
      Array.prototype.forEach.call(rbox.querySelectorAll('.rep-row'), function (row, i) {
        var nm = row.querySelector('.rep-name');
        if (nm) nm.setAttribute('placeholder', 'اسم المندوب ' + (i + 1));
        if (i > 0 && !row.querySelector('.promo-del')) {
          var del2 = document.createElement('button');
          del2.type = 'button'; del2.className = 'promo-del';
          del2.setAttribute('data-action', 'remove-rep-row');
          del2.setAttribute('aria-label', 'حذف');
          del2.textContent = '✕';
          row.appendChild(del2);
        }
      });
      return;
    }
    if (action === 'remove-rep-row') {
      var rrow = el.parentNode;
      var rbox2 = document.getElementById('rep-rows');
      if (!rbox2 || !rrow) return;
      if (rbox2.querySelectorAll('.rep-row').length <= 1) return;
      rrow.parentNode.removeChild(rrow);
      var rfirst = rbox2.querySelector('.rep-row');
      if (rfirst) { var rd = rfirst.querySelector('.promo-del'); if (rd) rd.parentNode.removeChild(rd); }
      return;
    }
    if (action === 'add-promo-row') {
      var rows = document.getElementById('promo-rows');
      if (!rows) return;
      var n = rows.querySelectorAll('.promo-input').length;
      var holder = document.createElement('div');
      holder.innerHTML = promoRows(['', '']);
      rows.appendChild(holder.children[0]);
      Array.prototype.forEach.call(rows.querySelectorAll('.promo-del'), function (b) { b.style.display = ''; });
      Array.prototype.forEach.call(rows.querySelectorAll('.promo-input'), function (inp, i) {
        inp.setAttribute('placeholder', 'اسم المنتج ' + (i + 1));
        if (i > 0 && !inp.parentNode.querySelector('.promo-del')) {
          var del = document.createElement('button');
          del.type = 'button'; del.className = 'promo-del';
          del.setAttribute('data-action', 'remove-promo-row');
          del.setAttribute('aria-label', 'حذف');
          del.textContent = '✕';
          inp.parentNode.appendChild(del);
        }
      });
      var all = rows.querySelectorAll('.promo-input');
      if (all.length) all[all.length - 1].focus();
      return;
    }
    if (action === 'remove-promo-row') {
      var rowEl = el.parentNode;
      var box = document.getElementById('promo-rows');
      if (!box || !rowEl) return;
      if (box.querySelectorAll('.promo-row').length <= 1) return;
      rowEl.parentNode.removeChild(rowEl);
      var first = box.querySelector('.promo-row');
      if (first) { var d0 = first.querySelector('.promo-del'); if (d0) d0.parentNode.removeChild(d0); }
      Array.prototype.forEach.call(box.querySelectorAll('.promo-input'), function (inp, i) {
        inp.setAttribute('placeholder', 'اسم المنتج ' + (i + 1));
      });
      return;
    }
    if (action === 'set-rating') {
      var v = el.getAttribute('data-value');
      ui.draft.rating = v === '' ? null : parseInt(v, 10);
      var grid = el.parentNode;
      Array.prototype.forEach.call(grid.querySelectorAll('.rating-opt'), function (b) {
        b.classList.toggle('on', b.getAttribute('data-value') === v);
      });
      return;
    }
    if (action === 'month-prev' || action === 'month-next') {
      var y = Math.floor(ui.month / 100), m = ui.month % 100;
      if (action === 'month-prev') { m--; if (m < 1) { m = 12; y--; } }
      else { m++; if (m > 12) { m = 1; y++; } }
      ui.month = y * 100 + m;
      render();
      return;
    }
    if (action === 'unpin') {
      var pinId = el.getAttribute('data-id');
      var pin = (data().pins || []).filter(function (p) { return p.id === pinId; })[0];
      Core.removePin(data(), pinId);
      if (pin && window.Monthly && window.Monthly.removePinned) {
        window.Monthly.removePinned(pin.product, pin.company);
      }
      Store.save(); render(); toast('تم إزالة المنتج من القائمة'); return;
    }
    if (action === 'unpin-product') {
      var co = el.getAttribute('data-company'), pr = el.getAttribute('data-product');
      var n = Core.removePinsFor(data(), co, pr);
      if (window.Monthly && window.Monthly.removePinned) window.Monthly.removePinned(pr, co);
      Store.save(); render();
      toast(n ? 'اتشال التثبيت' : 'المنتج مش مثبت');
      return;
    }
    if (action === 'toggle-lang') {
      var d2 = data();
      d2.settings = d2.settings || {};
      d2.settings.lang = currentLang() === 'ar' ? 'en' : 'ar';
      Store.save();
      render();
      toast(d2.settings.lang === 'ar' ? 'اللغة العربية' : 'English');
      return;
    }
    if (action === 'set-lang') {
      var langCode = el.getAttribute('data-lang');
      var dd = data();
      dd.settings = dd.settings || {};
      dd.settings.lang = langCode;
      Store.save();
      render();
      return;
    }
    if (action === 'add-sponsor-cash') { openSponsorCashModal(el.getAttribute('data-name')); return; }
    if (action === 'add-sponsor-item') { openSponsorItemModal(el.getAttribute('data-name')); return; }
    if (action === 'edit-sponsor-cash') { openSponsorCashModal(el.getAttribute('data-name'), findSponsorCash(el.getAttribute('data-name'), el.getAttribute('data-id'))); return; }
    if (action === 'edit-sponsor-item') { openSponsorItemModal(el.getAttribute('data-name'), findSponsorItem(el.getAttribute('data-name'), el.getAttribute('data-id'))); return; }
    if (action === 'save-sponsor-cash') {
      var scName = el.getAttribute('data-name'), scId = el.getAttribute('data-id');
      var scAmount = (document.getElementById('sp-amount') || {}).value || '';
      var scFreq = (document.getElementById('sp-freq') || {}).value || 'once';
      var scRes = scId
        ? Core.updateSponsorCash(data(), scName, scId, { amount: scAmount, frequency: scFreq })
        : Core.addSponsorCash(data(), scName, { amount: scAmount, frequency: scFreq });
      if (!scRes.ok) { toast('اكتب المبلغ'); return; }
      Store.save(); closeModal(); render(); toast('تم حفظ الرعاية'); return;
    }
    if (action === 'save-sponsor-item') {
      var siName = el.getAttribute('data-name'), siId = el.getAttribute('data-id');
      var siItem = (document.getElementById('sp-name') || {}).value || '';
      var siCat = (document.getElementById('sp-cat') || {}).value || 'غير ذلك';
      var siPrice = (document.getElementById('sp-price') || {}).value || '';
      var siRes = siId
        ? Core.updateSponsorItem(data(), siName, siId, { name: siItem, price: siPrice, category: siCat })
        : Core.addSponsorItem(data(), siName, { name: siItem, price: siPrice, category: siCat });
      if (!siRes.ok) { toast('اكتب اسم الحاجة'); return; }
      Store.save(); closeModal(); render(); toast('تم حفظ الحاجة'); return;
    }
    if (action === 'delete-sponsor-cash') {
      Core.removeSponsorCash(data(), el.getAttribute('data-name'), el.getAttribute('data-id'));
      Store.save(); render(); toast('تم الحذف'); return;
    }
    if (action === 'delete-sponsor-item') {
      Core.removeSponsorItem(data(), el.getAttribute('data-name'), el.getAttribute('data-id'));
      Store.save(); render(); toast('تم الحذف'); return;
    }
    if (action === 'pick-duration') {
      ui.pinMonths = parseInt(el.getAttribute('data-months'), 10) || 1;
      var chips = document.querySelectorAll('#pin-durations .dur-chip');
      Array.prototype.forEach.call(chips, function (c) { c.classList.toggle('on', c === el); });
      return;
    }
    if (action === 'pin-product') { openPinModal(el.getAttribute('data-company'), el.getAttribute('data-product')); return; }
    if (action === 'confirm-pin') {
      var y2 = parseInt(document.getElementById('pin-year').value, 10);
      var m2 = parseInt(document.getElementById('pin-month').value, 10);
      var res = Core.pinProduct(data(), el.getAttribute('data-company'), el.getAttribute('data-product'), y2, m2, ui.pinMonths || 1);
      if (!res.ok) { toast(res.errors.indexOf('duplicate') >= 0 ? 'المنتج مثبت في الشهر ده بالفعل' : 'مش قادر أثبّت المنتج'); return; }
      Store.save();
      /* the pin and قائمة الشهر are the same list to him: the product goes into that
         month as an item so the two screens agree */
      if (window.Monthly && window.Monthly.addPinned) {
        window.Monthly.addPinned(el.getAttribute('data-product'), el.getAttribute('data-company'), y2, m2,
          (res.pin && res.pin.months) || ui.pinMonths || 1);
      }
      closeModal(); render(); toast('تم التثبيت في ' + MONTHS_AR[m2 - 1] + ' ' + y2 + '، وبقى في قائمة الشهر'); return;
    }
    if (action === 'new-future') { ui.futureDraft = null; go('future/new'); return; }
    if (action === 'edit-future') { ui.futureDraft = null; go('future/' + el.getAttribute('data-id')); return; }
    if (action === 'cancel-future') { ui.futureDraft = null; nav('upcoming'); return; }
    if (action === 'set-future-status') {
      var st = el.getAttribute('data-status');
      var resSt = Core.setFutureStatus(data(), el.getAttribute('data-id'), st);
      if (!resSt.ok) { toast('مش قادر أغير الحالة'); return; }
      Store.save();
      if (st === 'delivered') {
        nav('invitations');
        toast('تمت ✓ اتنقلت لتاب الدعوات تحت «تمت»');
        return;
      }
      render();
      toast('تم تحديث الحالة');
      return;
    }
    if (action === 'reopen-future') {
      Core.setFutureStatus(data(), el.getAttribute('data-id'), 'pending');
      Store.save(); nav('upcoming'); toast('رجعت للقادمة');
      return;
    }
    if (action === 'convert-future') {
      var fid = el.getAttribute('data-id');
      var rec = null;
      (data().future || []).forEach(function (f) { if (f.id === fid) rec = f; });
      if (!rec) { toast('مش لاقي الدعوة'); return; }
      var conv = Core.addInvitation(data(), {
        company: rec.company || 'بدون شركة',
        rep: '', mainProduct: '', otherProducts: '',
        date: rec.date, location: rec.location,
        cost: 0, notes: 'من دعوة قادمة — التغليف: ' + (rec.packaging || '') + (rec.notes ? ' — ' + rec.notes : ''),
        rating: null
      });
      if (!conv.ok) { toast('مش قادر أسجلها كدعوة'); return; }
      Core.deleteFuture(data(), fid);
      Store.save(); render();
      toast('اتسجلت كدعوة كاملة — كمّل التكلفة والتقييم');
      return;
    }
    if (action === 'draft-future-status') {
      ui.futureDraft.status = el.getAttribute('data-status');
      Array.prototype.forEach.call(el.parentNode.querySelectorAll('.status-chip'), function (b) {
        b.classList.toggle('on', b.getAttribute('data-status') === ui.futureDraft.status);
      });
      return;
    }
    if (action === 'save-future') {
      var fd = {
        id: ui.futureDraft.id || undefined,
        company: (document.getElementById('fu-company') || {}).value || '',
        date: (document.getElementById('fu-date') || {}).value || '',
        location: (document.getElementById('fu-location') || {}).value || '',
        packaging: (document.getElementById('fu-packaging') || {}).value || '',
        notes: (document.getElementById('fu-notes') || {}).value || '',
        status: ui.futureDraft.status || 'pending'
      };
      var rF = fd.id ? Core.updateFuture(data(), fd.id, fd) : Core.addFuture(data(), fd);
      if (!rF.ok) {
        var dEl = document.getElementById('f-fu-date');
        if (dEl) dEl.classList.toggle('error', rF.errors.indexOf('date') >= 0);
        toast(rF.errors.indexOf('date') >= 0 ? 'اكتب التاريخ بصيغة يوم/شهر/سنة' : 'اكتب المكان أو التغليف المتوقع');
        return;
      }
      Store.save();
      ui.futureDraft = null;
      toast(fd.id ? 'تم تعديل الدعوة القادمة' : 'تم تسجيل الدعوة القادمة');
      nav('upcoming');
      return;
    }
    if (action === 'delete-future') {
      openFutureDeleteModal(el.getAttribute('data-id'));
      return;
    }
    if (action === 'confirm-delete-future') {
      Core.deleteFuture(data(), el.getAttribute('data-id'));
      Store.save(); closeModal(); render(); toast('تم حذف الدعوة القادمة'); return;
    }
    if (action === 'open-company') { go('company/' + encodeURIComponent(el.getAttribute('data-name'))); return; }
    if (action === 'edit-company') { openCompanyModal(el.getAttribute('data-name')); return; }
    if (action === 'save-company') {
      var name = document.getElementById('co-name').value;
      var oldName = el.getAttribute('data-name');
      Core.saveCompany(data(), {
        name: name,
        mainProduct: document.getElementById('co-main').value,
        otherProducts: document.getElementById('co-other').value,
        notes: document.getElementById('co-notes').value
      });
      if (name && oldName && name !== oldName) {
        data().invitations.forEach(function (i) { if (i.company === oldName) i.company = name; });
        Core.renameInCompanyOrder(data(), oldName, name);
      }
      Store.save(); closeModal(); render(); toast('تم حفظ بيانات الشركة'); return;
    }
    if (action === 'google-signin') { googleSignIn(); return; }
    if (action === 'pick-google-account') { doSignIn(el.getAttribute('data-email')); return; }
    if (action === 'google-signout') {
      try { Bridge.signOut(); } catch (e) {}
      render();
      toast('تم تسجيل الخروج من Google');
      return;
    }
    if (action === 'toggle-auto-backup') {
      var dd = data();
      dd.settings = dd.settings || {};
      dd.settings.autoBackup = !autoBackupOn();
      Store.save();
      render();
      toast(autoBackupOn() ? bi('النسخ التلقائي شغال', 'Automatic backup on')
        : bi('النسخ التلقائي مقفول', 'Automatic backup off'));
      if (autoBackupOn()) scheduleAutoBackup(1500);
      return;
    }
    if (action === 'drive-backup') { driveBackupNow(); return; }
    if (action === 'drive-restore') { nav('backups'); return; }
    if (action === 'toggle-password') { togglePassword(el); return; }
    if (action === 'fb-signup' || action === 'fb-signin') { firebaseAuth(action === 'fb-signup'); return; }
    if (action === 'fb-signout') {
      syncState().fbSession = null;
      Store.save();
      render();
      toast(bi('خرجت من Firebase', 'Signed out of Firebase'));
      return;
    }
    if (action === 'fb-migrate') { fbCompare(); return; }
    if (action === 'fb-download-confirm') { doDownload(fbSession()); return; }
    if (action === 'company-up' || action === 'company-down') {
      var cname = el.getAttribute('data-name');
      var moved = Core.moveCompany(data(), cname, action === 'company-up' ? -1 : 1);
      if (moved) { Store.save(); render(); }
      return;
    }
    if (action === 'close-error') { clearError(); return; }
    if (action === 'auth-browser-retry') { doSignInBrowser(lastAuthEmail); return; }
    if (action === 'drive-backup-now') { driveBackupNow(); return; }
    if (action === 'backups-refresh') { refreshDriveBackups(); return; }
    if (action === 'export-csv') { exportCsv(); return; }
    if (action === 'phone-copy') {
      var pc = savePhoneCopy();
      if (pc) { toast(bi('اتحفظت نسخة على الموبايل: ' + pc, 'Saved a copy on the phone: ' + pc)); render(); }
      return;
    }
    if (action === 'backup-restore') { confirmBackupRestore(el.getAttribute('data-id'), el.getAttribute('data-name')); return; }
    if (action === 'do-backup-restore') { restoreDriveCopy(el.getAttribute('data-id'), el.getAttribute('data-name')); return; }
    if (action === 'backup-delete') { confirmBackupDelete(el.getAttribute('data-id'), el.getAttribute('data-name')); return; }
    if (action === 'do-backup-delete') { deleteDriveCopy(el.getAttribute('data-id')); return; }
    if (action === 'backup-pin') {
      var pinId = el.getAttribute('data-id');
      var list = pinnedBackups();
      if (pinId && list.indexOf(pinId) < 0) list.push(pinId);
      setPinnedBackups(list);
      toast(bi('النسخة دي مش هتتمسح', 'This copy is kept'));
      render();
      return;
    }
    if (action === 'backup-unpin') {
      var unId = el.getAttribute('data-id');
      setPinnedBackups(pinnedBackups().filter(function (x) { return x !== unId; }));
      toast(bi('شيلت الحفظ', 'No longer kept'));
      render();
      return;
    }
    if (action === 'local-restore') { confirmLocalRestore(el.getAttribute('data-name')); return; }
    if (action === 'do-local-restore') { restoreLocalCopy(el.getAttribute('data-name')); return; }
    if (action === 'local-delete') { confirmLocalDelete(el.getAttribute('data-name')); return; }
    if (action === 'do-local-delete') { deleteLocalCopy(el.getAttribute('data-name')); return; }
    if (action === 'backup') { backup(); return; }
    if (action === 'restore') { restore(); return; }
    if (action === 'switch-profile') { openProfileModal(); return; }
    if (action === 'add-profile') { openAddProfileModal(); return; }
    if (action === 'use-profile') {
      S.activeProfileId = el.getAttribute('data-id');
      Store.save(); closeModal(); ui.draft = null; nav('home'); render(); return;
    }
    if (action === 'create-profile') {
      if (document.getElementById('ob-email')) createProfileFromFields('ob-name', 'ob-email');
      else createProfileFromFields('np-name', 'np-email');
      return;
    }
  });

  document.addEventListener('input', function (ev) {
    if (ev.target && (ev.target.id === 's-text' || ev.target.id === 's-from' || ev.target.id === 's-to')) {
      var sKey = ev.target.id === 's-text' ? 'sText' : ev.target.id === 's-from' ? 'sFrom' : 'sTo';
      ui[sKey] = ev.target.value;
      var sCaret = ev.target.selectionStart, sId = ev.target.id;
      render();
      var again2 = document.getElementById(sId);
      if (again2) { again2.focus(); try { again2.setSelectionRange(sCaret, sCaret); } catch (e) {} }
      return;
    }
    if (ev.target && ev.target.id === 'prod-search') {
      ui.productSearch = ev.target.value;
      var ppos = ev.target.selectionStart;
      render();
      var pAgain = document.getElementById('prod-search');
      if (pAgain) { pAgain.focus(); try { pAgain.setSelectionRange(ppos, ppos); } catch (e) {} }
      return;
    }
    if (ev.target && ev.target.id === 'search-input') {
      ui.search = ev.target.value;
      var list = document.querySelector('#view section');
      if (list) {
        var pos = ev.target.selectionStart;
        render();
        var again = document.getElementById('search-input');
        if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) {} }
      }
    }
  });

  document.addEventListener('change', function (ev) {
    if (ev.target && ev.target.id === 'dash-company') { ui.dashCompany = ev.target.value; render(); }
    if (ev.target && ev.target.id === 'dash-years') { ui.dashYears = parseInt(ev.target.value, 10) || 6; render(); }
  });

  window.addEventListener('hashchange', render);

  function googleSignIn() {
    if (!Bridge || !Bridge.googleAccounts) { doSignIn(null); return; }
    var list = [];
    try { list = JSON.parse(Bridge.googleAccounts() || '[]'); } catch (e) { list = []; }
    if (list.length === 1) { doSignIn(list[0].email); return; }
    if (list.length === 0) { doSignIn(null); return; }
    var rows = list.map(function (a) {
      return '<div class="setting-row"><div class="setting-title" dir="auto">' + esc(a.email) + '</div>' +
        '<button class="btn btn-outline" style="padding:6px 12px;font-size:12px" data-action="pick-google-account" data-email="' + esc(a.email) + '">استخدم</button></div>';
    }).join('');
    openModal('<h3>اختار حساب Google</h3><p class="modal-sub">النسخة الاحتياطية تتحفظ في Drive الحساب ده</p>' + rows +
      '<div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  /* The consent screen is another app: he leaves, grants, and comes back. If the
     answer never arrives the app must say so instead of sitting on the sign-in
     card as if nothing happened. */
  var authWatchdog = null;
  var lastAuthEmail = null;
  function armAuthWatchdog() {
    disarmAuthWatchdog();
    authWatchdog = setTimeout(function () {
      authWatchdog = null;
      showError(bi('تسجيل الدخول بجوجل لسه ما خلصش', 'The Google sign-in did not finish'),
        'no answer from the consent screen',
        bi('لو كنت رجعت من المتصفح ولسه شايف الشاشة دي، اضغط «تسجيل الدخول بجوجل» تاني. بياناتك على الموبايل زي ما هي.',
          'If you came back from the browser and still see this screen, press "Sign in with Google" again. What is on the phone is untouched.'));
      render();
    }, window.__authWatchdogMs || 90000);
  }
  function disarmAuthWatchdog() {
    if (authWatchdog) { clearTimeout(authWatchdog); authWatchdog = null; }
  }

  function doSignIn(email) {
    closeModal();
    if (!Bridge || !Bridge.signIn) { toast('تسجيل الدخول مش متاح في النسخة دي'); return; }
    lastAuthEmail = email || null;
    toast('بجاري تسجيل الدخول...');
    armAuthWatchdog();
    Bridge.signIn(email || null);
  }

  /* The in-app sheet could not finish, so the consent opens in the phone's browser,
     where Google shows the Drive permission itself and he grants it directly. */
  function doSignInBrowser(email) {
    clearError();
    if (!Bridge || !Bridge.signInBrowser) { toast('تسجيل الدخول مش متاح في النسخة دي'); return; }
    lastAuthEmail = email || lastAuthEmail;
    toast('بنكمّل تسجيل الدخول في المتصفح...');
    armAuthWatchdog();
    Bridge.signInBrowser(lastAuthEmail || null);
  }

  window.onAuthResult = function (email, error, reason) {
    disarmAuthWatchdog();
    if (email) {
      lsSet('pharma.lastDriveError', '');
      render();
      toast('تم تسجيل الدخول: ' + email);
      return;
    }
    /* cancelled and failed are different things, and both must be visible after
       he comes back from the browser - a toast alone is easy to miss */
    var why = String(reason || error || '');
    var retry = { action: 'auth-browser-retry',
      label: bi('جرّب تسجيل الدخول من المتصفح', 'Sign in from the browser') };
    if (error === 'cancelled') {
      showError(bi('تسجيل الدخول بجوجل اتلغى', 'The Google sign-in was cancelled'),
        '',
        bi('مفيش حاجة اتغيرت، وبياناتك على الموبايل زي ما هي. جرّب تاني لما تحب.',
          'Nothing changed and what is on the phone is untouched. Try again whenever you like.'));
    } else if (why.indexOf('needs_consent') === 0) {
      /* the sheet came back but Google says the Drive permission is still not granted */
      showAuthFailure(
        bi('جوجل ما ادّاش صلاحية Drive', "Google didn't grant the Drive permission"),
        why,
        bi('صلاحية Drive هي اللي بتخلي التطبيق يحفظ نسخة على حسابك. اضغط الزرار اللي تحت — الصلاحية هتفتح في المتصفح وتوافق عليها بنفسك، وبعدها ارجع للتطبيق. بياناتك على الموبايل زي ما هي.',
          'The Drive permission is what lets the app keep a copy on your account. Press the button below: it opens in the browser so you can grant it yourself, then come back. What is on the phone is untouched.'),
        retry);
    } else {
      showAuthFailure(bi('مش قادر أكمّل تسجيل الدخول بجوجل', "Couldn't finish the Google sign-in"),
        why,
        bi('جرّب تاني، ولو فضلت المشكلة ابعتلي الرسالة اللي تحت بالظبط زي ما هي. الزرار اللي تحت بيجرّب من المتصفح بدل الشاشة اللي جوه التطبيق.',
          'Try again; if it keeps failing send me the message underneath exactly as it is. The button below tries the browser instead of the in-app sheet.'),
        retry);
    }
    render();
  };

  window.onDriveBackup = function (raw) {
    disarmDriveWatchdog();
    var quiet = autoInFlight;
    autoInFlight = false;
    ui.driveBusy = false;
    var res = parseBridge(raw, 'backup_failed');
    if (res.ok) {
      setLastBackupStamp();
      var fname = res.name || '';
      lsSet('pharma.lastDriveName', fname);
      lsSet('pharma.lastDriveError', '');
      if (quiet) {
        if ((location.hash || '').indexOf('settings') >= 0 || (location.hash || '').indexOf('backups') >= 0) render();
        return;
      }
      /* the proof he asked for: a banner that names the file and stays until closed */
      showOk(bi('اتحفظت نسخة على حسابك', 'A copy is saved on your account'),
        fname,
        bi('اتحفظت الساعة ' + lastBackupText() + '. النسخة موجودة في حسابك على Google، وتقدر ترجّعها من «استرجاع من نسخة» في أي وقت.',
          'Saved at ' + lastBackupText() + '. The copy is in your Google account, and you can restore it from "Restore from a copy" at any time.'));
      toast(bi('اتحفظت: ' + (fname || 'نسخة جديدة'), 'Saved: ' + (fname || 'a new copy')));
      render();
      refreshDriveBackups();
      return;
    }
    var text = driveErrorText(res);
    lsSet('pharma.lastDriveError', text);
    showError(bi('فشل الحفظ على حسابك', 'Saving to your account failed'), text);
    if (!quiet) toast(bi('فشل الحفظ على حسابك', 'Saving to your account failed'));
    render();
  };

  /* ---------------- boot ---------------- */
  function boot() {
    var loaded = Store.load();
    S = loaded ? Core.migrate(loaded) : Core.createState();
    /* If the app still has the copy from before the last write, put back anything
       the live file lost. Nothing that exists in either copy is dropped. */
    if (Bridge && Bridge.loadPrev) {
      try {
        var prevRaw = Bridge.loadPrev();
        if (prevRaw) {
          var prev = JSON.parse(prevRaw);
          var merged = Core.mergeStates(Core.migrate(JSON.parse(JSON.stringify(S))), prev);
          if (JSON.stringify(merged) !== JSON.stringify(S)) {
            S = merged;
            Store.save();
          }
        }
      } catch (e) { /* a bad snapshot must never stop the app from opening */ }
    }
    if (!location.hash) location.hash = '#home';
    render();
    wireOffline();
    /* a stale copy gets refreshed shortly after the app opens, without waiting for an edit */
    /* signed in with nothing on this phone: bring the account down by itself */
    try {
      var sy0 = S.sync || {};
      var dd0 = data();
      if (sy0.accessToken && dd0 && !(dd0.invitations || []).length) setTimeout(sbPullAfterSignIn, 600);
    } catch (e) { /* never let this stop the app from opening */ }
    var lastStamp = Date.parse(lastBackupStamp()) || 0;
    if (Date.now() - lastStamp > 6 * 60 * 60 * 1000) scheduleAutoBackup(20000);
  }
  /* ---------------- the monthly honor list seam ----------------
     The feature lives in monthly.js and asks for exactly these handles, so it
     never reaches into the app's internals on its own. */
  window.AppInternals = {
    data: data,
    save: function () { Store.save(); },
    render: render,
    ui: ui,
    Core: Core,
    bi: bi,
    esc: esc,
    monthLabel: monthLabel,
    openModal: openModal,
    closeModal: closeModal,
    toast: toast,
    showError: showError,
    currentLang: currentLang,
    syncState: syncState
  };

  window.App = {
    state: function () { return S; },
    /* used by the tests to drive the automatic backup without waiting on its timer */
    autoBackupNow: function () { return runAutoBackup(true); },
    flushNow: function () { return flushNow(); },
    saveNow: function () { Store.save(); },
    isDirty: isDirty,
    syncChipHtml: syncChip,
    scheduleBackup: function (ms) { scheduleAutoBackup(ms); },
    lastBackup: lastBackupStamp,
    seed: function (invitations, pins) {
      var d = data();
      invitations.forEach(function (i) { Core.addInvitation(d, i); });
      (pins || []).forEach(function (p) { Core.pinProduct(d, p.company, p.product, p.year, p.month); });
      Store.save();
      render();
    },
    go: go
  };
  boot();
})();
