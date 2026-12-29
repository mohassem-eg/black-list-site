/* قائمة الشهر — the monthly honor list.
   Two things are kept apart on purpose:
     - the master list of main items (الحديد، الكالسيوم…) that he builds once;
     - one document per month, holding the brand names he chose for that month and
       that month's order. A month copies the names it was given when it was made,
       so renaming an item later never rewrites a month that is already closed.
   Both live in Firestore under his own user path, so they come back after a
   reinstall like the invitations do. */
(function () {
  var A = null;                       /* the app's handles, read on first use */
  function api() { if (!A) A = window.AppInternals; return A; }
  function bi(ar, en) { return api().bi(ar, en); }
  function esc(v) { return api().esc(v); }
  function data() { return api().data(); }
  function save() { api().save(); }
  function render() { api().render(); }
  function uid() { var sy = api().syncState(); return (sy && sy.userId) || ''; }
  function nowIso() { return new Date().toISOString(); }
  function nid(p) { return p + '-' + Math.random().toString(36).slice(2, 9); }

  /* ---------------- the stored shapes ---------------- */

  function masterRow() {
    var d = data();
    if (!Array.isArray(d.monthlyMaster)) d.monthlyMaster = [];
    var row = d.monthlyMaster.filter(function (r) { return r && r.id === 'master'; })[0];
    if (!row) {
      row = { id: 'master', items: [], updatedAt: nowIso() };
      d.monthlyMaster.push(row);
    }
    if (!Array.isArray(row.items)) row.items = [];
    return row;
  }
  function masterItems() {
    var row = masterRow();
    row.items.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return row.items;
  }

  function monthKey() {
    var m = api().ui.month;                      /* YYYYMM */
    var y = Math.floor(m / 100), mo = m % 100;
    return y + '-' + (mo < 10 ? '0' + mo : String(mo));
  }
  function monthRow(create) {
    var d = data();
    if (!Array.isArray(d.monthly)) d.monthly = [];
    var key = monthKey();
    var row = d.monthly.filter(function (r) { return r && r.id === key; })[0];
    if (!row && create) {
      row = { id: key, items: [], updatedAt: nowIso() };
      d.monthly.push(row);
    }
    if (row && !Array.isArray(row.items)) row.items = [];
    return row || null;
  }
  function monthItems() {
    var row = monthRow(false);
    if (!row) return [];
    row.items.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return row.items;
  }

  function touch(row) { row.updatedAt = nowIso(); }

  /* ---------------- Firestore, under his own path ---------------- */

  var pulledFor = '';
  function push() {
    var id = uid();
    if (!id || !window.FB || !window.FB.setDoc) return;
    var sy = api().syncState();
    if (!sy.accessToken) return;
    if (window.FB.useUser) window.FB.useUser(id);
    var d = data();
    var jobs = [];
    (d.monthlyMaster || []).forEach(function (row) {
      jobs.push(window.FB.setDoc('monthly_master', row.id, row, sy.accessToken));
    });
    (d.monthly || []).forEach(function (row) {
      jobs.push(window.FB.setDoc('monthly', row.id, row, sy.accessToken));
    });
    Promise.all(jobs).catch(function () { /* the rows stay on the device; the next edit retries */ });
  }

  function pull() {
    var id = uid();
    if (!id || !window.FB || !window.FB.listCollection) return Promise.resolve(false);
    var sy = api().syncState();
    if (!sy.accessToken) return Promise.resolve(false);
    return Promise.all([
      window.FB.listCollection(id, 'monthly_master', sy.accessToken),
      window.FB.listCollection(id, 'monthly', sy.accessToken)
    ]).then(function (res) {
      var d = data();
      var got = 0;
      [['monthly_master', res[0]], ['monthly', res[1]]].forEach(function (pair) {
        var name = pair[0], answer = pair[1] || {};
        var rows = (answer.documents || []).map(function (doc) {
          try { return window.FB.fromDoc ? window.FB.fromDoc(doc) : null; } catch (e) { return null; }
        }).filter(Boolean);
        if (!rows.length) return;
        if (!Array.isArray(d[name])) d[name] = [];
        rows.forEach(function (remote) {
          if (!remote || !remote.id) return;
          var local = d[name].filter(function (r) { return r && r.id === remote.id; })[0];
          if (!local) { d[name].push(remote); got++; return; }
          var newer = String(remote.updatedAt || '') > String(local.updatedAt || '');
          if (newer) { got++; }
        });
      });
      if (got) save();
      return got > 0;
    }).catch(function () { return false; });
  }

  /* ---------------- the screen ---------------- */

  function monthAr(key) {
    var parts = String(key || '').split('-');
    var m = parseInt(parts[1], 10);
    var names = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    return (names[m - 1] || '') + ' ' + parts[0];
  }

  /* The shape field is gone: he asked for a name in Arabic, a name in English,
     the brand names under it, and the company it belongs to. Nothing else. */
  function companyNames() {
    var d = data() || {};
    var out = [];
    (d.companies || []).forEach(function (c) {
      var n = String((c && c.name) || '').trim();
      if (n && out.indexOf(n) < 0) out.push(n);
    });
    return out.slice(0, 24);
  }

  var screen = 'month';              /* month | base */

  function brandChips(it, prefix) {
    var chips = (it.brands || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).map(function (b) {
      return '<span class="ml-chip">' +
        '<span class="ml-chip-name" dir="auto">' + esc(b.name) + '</span>' +
        '<button class="ml-chip-x" data-action="' + prefix + '-del-brand" data-item="' + esc(it.id) + '" data-brand="' + esc(b.id) + '" aria-label="إزالة">×</button>' +
        (prefix === 'ml' ? '<button class="ml-chip-move" data-action="ml-move-brand" data-item="' + esc(it.id) + '" data-brand="' + esc(b.id) + '" aria-label="نقل">↔</button>' : '') +
        '</span>';
    }).join(' ');
    return chips || '<span class="ml-none">مفيش أسماء تجارية لسه</span>';
  }

  /* one card per main item: the name, the brand names under it, and the four
     controls he asked for - add a brand, edit, delete, change the order */
  function itemCard(it, opts) {
    var prefix = opts.base ? 'ml-base' : 'ml';
    var attrs = opts.base ? ' data-ml-master="' + esc(it.id) + '"' : ' data-ml-item="' + esc(it.id) + '"';
    return '<div class="card ml-card"' + attrs + '>' +
      '<div class="ml-top">' +
      (opts.base
        ? '<span class="ml-order"><button class="ml-tool" data-action="ml-base-up" data-item="' + esc(it.id) + '" aria-label="لتحت">▴</button>' +
          '<button class="ml-tool" data-action="ml-base-down" data-item="' + esc(it.id) + '" aria-label="لفوق">▾</button></span>'
        : '<span class="ml-drag" data-action="ml-drag" data-item="' + esc(it.id) + '" aria-label="ترتيب">⠿</span>') +
      '<div class="ml-names"><b dir="auto">' + esc(it.ar) + '</b>' +
      (it.free ? '<span class="ml-free-tag">بند حر في الشهر ده</span>' : '') +
      (it.company ? '<span class="ml-company" dir="auto">' + esc(it.company) + '</span>' : '') + '</div>' +
      '<button class="ml-tool" data-action="' + prefix + '-edit-item" data-item="' + esc(it.id) + '" aria-label="تعديل">✎</button>' +
      '<button class="ml-tool ml-del" data-action="' + prefix + '-del-item" data-item="' + esc(it.id) + '" aria-label="حذف">🗑</button>' +
      '</div>' +
      '<div class="ml-chips">' + brandChips(it, prefix) +
      '<button class="ml-addbrand" data-action="' + prefix + '-add-brand" data-item="' + esc(it.id) + '">+ إضافة اسم تجاري</button>' +
      '</div></div>';
  }

  /* A pin made on المنتجات belongs in قائمة الشهر for every month the pin runs.
     Pins made before the two agreed are brought in once, for whichever of their
     months he opens; a pinned item he removed by hand is remembered so opening
     the month again does not put it back. */
  function pinTag(key, company, product) {
    return key + '|' + String(company || '') + '|' + String(product || '');
  }
  function adoptPins() {
    var d = data();
    if (!(d.pins || []).length) return false;
    var y = Math.floor(api().ui.month / 100), m = api().ui.month % 100;
    var key = monthKey();
    if (!Array.isArray(d.pinsAdopted)) d.pinsAdopted = [];
    var covering = (window.Core && Core.pinsForMonth) ? Core.pinsForMonth(d, y, m) : [];
    var changed = false;
    covering.forEach(function (p) {
      if (!p) return;
      var tag = pinTag(key, p.company, p.product);
      if (d.pinsAdopted.indexOf(tag) >= 0) return;
      d.pinsAdopted.push(tag);
      changed = true;
      addPinned(p.product, p.company, y, m, 1);
    });
    if (changed) save();
    return changed;
  }

  function view() {
    if (!pulledFor && uid()) {
      pulledFor = uid();
      pull().then(function (changed) { if (changed) render(); });
    }
    return screen === 'base' ? viewBase() : viewMonth();
  }

  function viewMonth() {
    adoptPins();
    var items = monthItems();
    var key = monthKey();

    var head = '<section class="section">' +
      '<div class="card ml-head">' +
      '<div class="ml-monthrow">' +
      '<button class="icon-btn" data-action="month-prev" aria-label="الشهر السابق">›</button>' +
      '<div class="ml-month">' + esc(monthAr(key)) + '</div>' +
      '<button class="icon-btn" data-action="month-next" aria-label="الشهر التالي">‹</button>' +
      '</div>' +
      '<div class="ml-headtools">' +
      '<button class="btn btn-outline btn-sm" data-action="ml-base">القائمة الأساسية</button>' +
      '<button class="btn btn-outline btn-sm" data-action="ml-copy">نسخ الشهر السابق</button>' +
      '<button class="btn btn-outline btn-sm" data-action="ml-empty">ابدأ شهر فاضي</button>' +
      '</div>' +
      '</div></section>';

    var cards = items.length
      ? '<section class="section">' + items.map(function (it) { return itemCard(it, {}); }).join('') + '</section>'
      : '<section class="section"><div class="card ml-empty-card">' +
        '<b>لسه مفيش بنود في ' + esc(monthAr(key)) + '</b>' +
        '<p class="sub">اختار البنود اللي هتشتغل عليها الشهر ده من القائمة الأساسية، أو ضيف بند جديد.</p>' +
        '</div></section>';

    var addBar = '<section class="section">' +
      '<button class="btn btn-primary btn-block ml-primary" data-action="ml-picker">+ إضافة بند</button>' +
      '</section>';

    return head + cards + addBar;
  }

  function viewBase() {
    var items = masterItems();
    var head = '<section class="section"><div class="card ml-head">' +
      '<div class="ml-monthrow">' +
      '<button class="icon-btn" data-action="ml-back" aria-label="رجوع">›</button>' +
      '<div class="ml-month">القائمة الأساسية</div>' +
      '<span style="width:32px"></span>' +
      '</div>' +
      '<p class="sub" style="margin:0;text-align:center">البنود دي بتفضل معاك كل شهر. كل شهر بياخد منها اللي تختاره.</p>' +
      '</div></section>';

    var cards = items.length
      ? '<section class="section">' + items.map(function (it) { return itemCard(it, { base: true }); }).join('') + '</section>'
      : '<section class="section"><div class="card ml-empty-card"><b>القائمة الأساسية فاضية</b>' +
        '<p class="sub">ضيف البنود اللي بتشتغل عليها مرة واحدة، وبعد كده تختار منها كل شهر.</p></div></section>';

    var addBar = '<section class="section">' +
      '<button class="btn btn-primary btn-block ml-primary" data-action="ml-new-item">+ بند جديد في القائمة الأساسية</button>' +
      '</section>';

    return head + cards + addBar;
  }

  /* the sheet that puts base-list items into this month */
  function openPicker() {
    var row = monthRow(false);
    var have = {};
    ((row && row.items) || []).forEach(function (it) {
      if (it.masterId) have[it.masterId] = 1;
      if (it.ar) have['n:' + String(it.ar).trim()] = 1;
    });
    var all = masterItems();
    var free = all.filter(function (m) { return !have[m.id] && !have['n:' + String(m.ar).trim()]; });
    var rows = free.map(function (m) {
      var names = (m.brands || []).map(function (b) { return b.name; }).join('، ');
      return '<div class="ml-pick-row"><div class="ml-pick-name"><b dir="auto">' + esc(m.ar) + '</b>' +
        (names ? '<span class="ml-pick-brands" dir="auto">' + esc(names) + '</span>' : '') + '</div>' +
        '<button class="btn btn-primary btn-sm" data-action="ml-add-to-month" data-master="' + esc(m.id) + '">أضف</button></div>';
    }).join('');
    var body;
    if (!all.length) body = '<p class="modal-sub">القائمة الأساسية لسه فاضية. ابدأ ببند جديد.</p>';
    else if (!free.length) body = '<p class="modal-sub">كل بنود القائمة الأساسية موجودة في الشهر ده.</p>';
    else body = '<div class="ml-pick-list">' + rows + '</div>';
    api().openModal('<h3>إضافة بند للشهر</h3>' +
      '<p class="modal-sub">' + esc(monthAr(monthKey())) + ' — اختار من القائمة الأساسية.</p>' + body +
      '<div class="modal-actions">' +
      '<button class="btn btn-outline" data-action="ml-new-free">+ بند حر في الشهر ده</button>' +
      '<button class="btn btn-outline" data-action="ml-new-item">+ بند في القائمة الأساسية</button>' +
      '<button class="btn btn-outline" data-action="close-modal">تمام</button></div>');
  }

  function addMasterToMonth(mid) {
    var m = masterItems().filter(function (x) { return x.id === mid; })[0];
    if (!m) return false;
    var row = monthRow(true);
    if (row.items.some(function (x) { return x.masterId === mid || String(x.ar).trim() === String(m.ar).trim(); })) return false;
    var copy = {
      id: nid('mo'), masterId: m.id, ar: m.ar, en: m.en || '', icon: m.icon || 'other',
      company: m.company || '', order: row.items.length, brands: []
    };
    (m.brands || []).forEach(function (b, i) { copy.brands.push({ id: nid('br'), name: b.name, order: i }); });
    row.items.push(copy);
    touch(row);
    save(); push();
    return true;
  }

  /* ---------------- actions ---------------- */

  function addItemToMaster(ar, en, icon, company) {
    var master = masterRow();
    var it = { id: nid('mi'), ar: ar, en: en || '', icon: icon || 'other', company: company || '', order: master.items.length };
    master.items.push(it);
    touch(master);
    return it;
  }

  function addItemToMonth(masterItem) {
    var row = monthRow(true);
    var it = {
      id: nid('mo'), masterId: masterItem.id, ar: masterItem.ar, en: masterItem.en || '',
      icon: masterItem.icon || 'other', company: masterItem.company || '', order: row.items.length, brands: []
    };
    row.items.push(it);
    touch(row);
    return it;
  }

  /* One name field, whatever language he writes in. target says which copy is
     being edited: a base-list item, or the month's own copy of it. */
  function openItemModal(existing, monthItemId, target) {
    var it = existing || { ar: '', en: '', icon: 'other', company: '' };
    var names = companyNames();
    var chips = names.length ? '<div class="ml-company-chips">' + names.map(function (n) {
      return '<button type="button" class="ml-chip ml-chip-pick" data-action="ml-pick-company" data-name="' + esc(n) + '">' + esc(n) + '</button>';
    }).join(' ') + '</div>' : '';
    api().openModal('<h3>' + (existing ? 'تعديل البند' : 'بند جديد') + '</h3>' +
      '<p class="modal-sub">اسم واحد للبند، والأسماء التجارية بتتحت كل بند.</p>' +
      '<div class="field"><label>الاسم</label><input type="text" id="ml-ar" dir="auto" value="' + esc(it.ar) + '" placeholder="اكتب الاسم زي ما تحب"></div>' +
      '<input type="hidden" id="ml-en" value="' + esc(it.en || '') + '">' +
      '<div class="field"><label>الشركة (اختياري)</label><input type="text" id="ml-company" dir="auto" value="' + esc(it.company || '') + '" placeholder="اسم الشركة"></div>' +
      chips +
      '<input type="hidden" id="ml-icon" value="' + esc(it.icon || 'other') + '">' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="ml-save-item" data-id="' + esc(existing ? existing.id : '') + '" data-month="' + esc(monthItemId || '') + '" data-target="' + esc(target || (monthItemId ? 'month' : 'base')) + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function saveItem() {
    var ar = (document.getElementById('ml-ar') || {}).value || '';
    var en = (document.getElementById('ml-en') || {}).value || '';
    var icon = (document.getElementById('ml-icon') || {}).value || 'other';
    var company = ((document.getElementById('ml-company') || {}).value || '').trim();
    if (!ar.trim()) { api().toast('اكتب اسم البند'); return; }
    var btn = document.querySelector('[data-action="ml-save-item"]');
    var id = btn ? btn.getAttribute('data-id') : '';
    var monthId = btn ? btn.getAttribute('data-month') : '';
    var target = btn ? btn.getAttribute('data-target') : '';
    if (!id && !monthId) {
      if (target === 'free') {
        /* his own typed item, in this month's list only - no base list, no company */
        var rowF = monthRow(true);
        rowF.items.push({
          id: nid('mo'), masterId: '', ar: ar.trim(), en: en.trim(), icon: icon,
          company: company, order: rowF.items.length, brands: [], free: true
        });
        touch(rowF);
        api().toast('اتضاف للشهر ده بس');
        api().closeModal();
        save(); push(); render();
        return;
      }
      /* a brand new item: it joins the base list and this month together */
      var made = addItemToMaster(ar.trim(), en.trim(), icon, company);
      addItemToMonth(made);
      api().toast('اتضاف للشهر وللقائمة الأساسية');
      api().closeModal();
      save(); push(); render();
      return;
    }
    if (target === 'base') {
      var m0 = masterItems().filter(function (x) { return x.id === id; })[0];
      if (m0) { m0.ar = ar.trim(); m0.en = en.trim(); m0.icon = icon; m0.company = company; touch(masterRow()); }
      api().toast('اتعدل في القائمة الأساسية');
    } else if (target === 'month') {
      var row0 = monthRow(true);
      var it0 = row0.items.filter(function (x) { return x.id === monthId; })[0];
      if (it0) { it0.ar = ar.trim(); it0.en = en.trim(); it0.icon = icon; it0.company = company; touch(row0); }
      api().toast('اتعدل');
    }
    api().closeModal();
    save(); push(); render();
  }

  function openBrandModal(itemId) {
    var it = monthItems().filter(function (x) { return x.id === itemId; })[0];
    if (!it) return;
    api().openModal('<h3>اسم تجاري جديد</h3><p class="modal-sub">' + esc(it.ar) + '</p>' +
      '<div class="field"><label>الاسم التجاري</label><input type="text" id="ml-brand" placeholder="مثال: الاسم التجاري"></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="ml-save-brand" data-item="' + esc(itemId) + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
    setTimeout(function () { var el = document.getElementById('ml-brand'); if (el) el.focus(); }, 60);
  }

  function saveBrand(itemId) {
    var name = ((document.getElementById('ml-brand') || {}).value || '').trim();
    if (!name) { api().toast('اكتب الاسم التجاري'); return; }
    var row = monthRow(true);
    var it = row.items.filter(function (x) { return x.id === itemId; })[0];
    if (!it) return;
    it.brands = it.brands || [];
    if (it.brands.some(function (b) { return String(b.name).toLowerCase() === name.toLowerCase(); })) {
      api().toast('الاسم ده موجود خلاص');
      return;
    }
    it.brands.push({ id: nid('br'), name: name, order: it.brands.length });
    touch(row);
    api().closeModal();
    save(); push(); render();
  }

  function openMoveModal(itemId, brandId) {
    var items = monthItems();
    var from = items.filter(function (x) { return x.id === itemId; })[0];
    if (!from) return;
    var brand = (from.brands || []).filter(function (b) { return b.id === brandId; })[0];
    var others = items.filter(function (x) { return x.id !== itemId; });
    if (!others.length) { api().toast('مفيش بند تاني تنقله ليه'); return; }
    api().openModal('<h3>نقل ' + esc(brand ? brand.name : '') + '</h3>' +
      '<p class="modal-sub">ينقل في الشهر ده بس — القائمة الأساسية والشهور التانية زي ما هي.</p>' +
      others.map(function (x) {
        return '<button class="btn btn-outline btn-block" style="margin-top:8px" data-action="ml-do-move" data-item="' + esc(itemId) + '" data-brand="' + esc(brandId) + '" data-to="' + esc(x.id) + '">' + esc(x.ar) + '</button>';
      }).join('') +
      '<div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function doMove(itemId, brandId, toId) {
    var row = monthRow(true);
    var from = row.items.filter(function (x) { return x.id === itemId; })[0];
    var to = row.items.filter(function (x) { return x.id === toId; })[0];
    if (!from || !to) return;
    var idx = (from.brands || []).findIndex(function (b) { return b.id === brandId; });
    if (idx < 0) return;
    var brand = from.brands.splice(idx, 1)[0];
    to.brands = to.brands || [];
    brand.order = to.brands.length;
    to.brands.push(brand);
    touch(row);
    api().closeModal();
    save(); push(); render();
    api().toast('اتنقل');
  }

  function confirmDeleteItem(itemId) {
    var it = monthItems().filter(function (x) { return x.id === itemId; })[0];
    if (!it) return;
    api().openModal('<h3>إزالة ' + esc(it.ar) + ' من الشهر ده؟</h3>' +
      '<p class="modal-sub">هيتشال من قائمة الشهر بس، وهيفضل في القائمة الأساسية.</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="ml-do-del-item" data-item="' + esc(itemId) + '">امسح</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function deleteItemFromMonth(itemId) {
    var row = monthRow(true);
    var gone = (row.items || []).filter(function (x) { return x.id === itemId; })[0];
    if (gone && gone.fromPin) {
      var d = data();
      if (!Array.isArray(d.pinsAdopted)) d.pinsAdopted = [];
      var tag = pinTag(monthKey(), gone.fromPin.company, gone.fromPin.product);
      if (d.pinsAdopted.indexOf(tag) < 0) d.pinsAdopted.push(tag);
    }
    row.items = row.items.filter(function (x) { return x.id !== itemId; });
    row.items.forEach(function (x, i) { x.order = i; });
    touch(row);
    api().closeModal();
    save(); push(); render();
  }

  /* ---------------- the base list ---------------- */

  function masterItemById(id) {
    return masterItems().filter(function (x) { return x.id === id; })[0];
  }

  function openBaseBrandModal(masterId) {
    var m = masterItemById(masterId);
    if (!m) return;
    api().openModal('<h3>اسم تجاري جديد</h3><p class="modal-sub">' + esc(m.ar) + ' — بيتحفظ في القائمة الأساسية، وكل شهر جديد ياخده معاه.</p>' +
      '<div class="field"><label>الاسم التجاري</label><input type="text" id="ml-brand" placeholder="مثال: Feroglobin"></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="ml-base-save-brand" data-item="' + esc(masterId) + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
    setTimeout(function () { var el = document.getElementById('ml-brand'); if (el) el.focus(); }, 60);
  }

  function saveBaseBrand(masterId) {
    var name = ((document.getElementById('ml-brand') || {}).value || '').trim();
    if (!name) { api().toast('اكتب الاسم التجاري'); return; }
    var m = masterItemById(masterId);
    if (!m) return;
    m.brands = m.brands || [];
    if (m.brands.some(function (b) { return String(b.name).toLowerCase() === name.toLowerCase(); })) {
      api().toast('الاسم ده موجود خلاص');
      return;
    }
    m.brands.push({ id: nid('mb'), name: name, order: m.brands.length });
    touch(masterRow());
    api().closeModal();
    save(); push(); render();
  }

  function confirmDeleteBase(masterId) {
    var m = masterItemById(masterId);
    if (!m) return;
    var inMonths = (data().monthly || []).filter(function (r) {
      return (r.items || []).some(function (x) { return x.masterId === masterId; });
    }).length;
    api().openModal('<h3>حذف ' + esc(m.ar) + ' من القائمة الأساسية؟</h3>' +
      '<p class="modal-sub">هيتشال من القائمة الأساسية' +
      (inMonths ? '، والشهور اللي فيها البند هتفضل زي ما هي (' + inMonths + ' شهر).' : '، والشهور التانية مش هتتغير.') + '</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="ml-base-do-del" data-item="' + esc(masterId) + '">امسح</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function deleteFromBase(masterId) {
    var row = masterRow();
    row.items = row.items.filter(function (x) { return x.id !== masterId; });
    row.items.forEach(function (x, i) { x.order = i; });
    touch(row);
    api().closeModal();
    save(); push(); render();
  }

  /* up and down: the same result as dragging, and it works on a phone without a
     long press */
  function moveBase(masterId, dir) {
    var row = masterRow();
    row.items.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var i = row.items.findIndex(function (x) { return x.id === masterId; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= row.items.length) return;
    var moved = row.items.splice(i, 1)[0];
    row.items.splice(j, 0, moved);
    row.items.forEach(function (x, k) { x.order = k; });
    touch(row);
    save(); push(); render();
  }

  /* copy the previous month, with a preview first */
  function previousMonthKey() {
    var m = api().ui.month;
    var y = Math.floor(m / 100), mo = m % 100;
    mo--; if (mo < 1) { mo = 12; y--; }
    return y + '-' + (mo < 10 ? '0' + mo : String(mo));
  }

  function openCopyPreview() {
    var d = data();
    var prevKey = previousMonthKey();
    var prev = (d.monthly || []).filter(function (r) { return r && r.id === prevKey; })[0];
    if (!prev || !(prev.items || []).length) {
      api().openModal('<h3>مفيش شهر قبل كده</h3><p class="modal-sub">' + esc(monthAr(prevKey)) + ' فاضي، فمفيش حاجة تنسخها.</p>' +
        '<div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">تمام</button></div>');
      return;
    }
    var current = monthRow(false);
    var have = {};
    ((current && current.items) || []).forEach(function (it) { have[it.ar] = true; });
    var lines = prev.items.map(function (it) {
      var names = (it.brands || []).map(function (b) { return b.name; }).join('، ');
      var already = have[it.ar] ? ' <span class="ml-have">(موجود)</span>' : '';
      return '<div class="ml-preview-row"><b>' + esc(it.ar) + '</b>' + already + '<div class="ml-preview-brands">' + esc(names || 'بدون أسماء') + '</div></div>';
    }).join('');
    api().openModal('<h3>نسخ ' + esc(monthAr(prevKey)) + ' إلى ' + esc(monthAr(monthKey())) + '</h3>' +
      '<p class="modal-sub">ده اللي هيتضاف. اللي موجود عندك مش هيتشال، والشهور التانية مش هتتغير.</p>' +
      '<div class="ml-preview">' + lines + '</div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="ml-do-copy" data-from="' + esc(prevKey) + '">انسخ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function doCopy(fromKey) {
    var d = data();
    var prev = (d.monthly || []).filter(function (r) { return r && r.id === fromKey; })[0];
    if (!prev) return;
    var row = monthRow(true);
    var have = {};
    row.items.forEach(function (it) { have[it.ar] = it; });
    (prev.items || []).forEach(function (src) {
      var target = have[src.ar];
      if (!target) {
        target = { id: nid('mo'), masterId: src.masterId || '', ar: src.ar, en: src.en || '', icon: src.icon || 'other', order: row.items.length, brands: [] };
        row.items.push(target);
        have[src.ar] = target;
      }
      target.brands = target.brands || [];
      (src.brands || []).forEach(function (b) {
        if (target.brands.some(function (x) { return String(x.name).toLowerCase() === String(b.name).toLowerCase(); })) return;
        target.brands.push({ id: nid('br'), name: b.name, order: target.brands.length });
      });
    });
    touch(row);
    api().closeModal();
    save(); push(); render();
    api().toast('اتنسخ — الشهور التانية زي ما هي');
  }

  function startEmpty() {
    var row = monthRow(true);
    if ((row.items || []).length) {
      api().openModal('<h3>ابدأ ' + esc(monthAr(monthKey())) + ' فاضي؟</h3>' +
        '<p class="modal-sub">هيتشال من الشهر ده بس. القائمة الأساسية والشهور التانية زي ما هي.</p>' +
        '<div class="modal-actions"><button class="btn btn-primary" style="background:var(--red);border-color:var(--red)" data-action="ml-do-empty">امسح الشهر</button>' +
        '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
      return;
    }
    api().toast('الشهر فاضي خلاص');
  }

  /* ---------------- drag to reorder ---------------- */

  var drag = null;
  function startDrag(e, itemId) {
    var row = monthRow(true);
    var el = document.querySelector('[data-ml-item="' + itemId + '"]');
    if (!el) return;
    drag = { id: itemId, el: el, row: row };
    el.classList.add('ml-dragging');
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
    e.preventDefault();
  }
  function moveDrag(e) {
    if (!drag) return;
    var cards = Array.prototype.slice.call(document.querySelectorAll('[data-ml-item]'));
    var over = cards.filter(function (c) {
      var r = c.getBoundingClientRect();
      return e.clientY >= r.top && e.clientY <= r.bottom;
    })[0];
    if (!over || over === drag.el) return;
    var overId = over.getAttribute('data-ml-item');
    var items = drag.row.items;
    var from = items.findIndex(function (x) { return x.id === drag.id; });
    var to = items.findIndex(function (x) { return x.id === overId; });
    if (from < 0 || to < 0) return;
    var moved = items.splice(from, 1)[0];
    items.splice(to, 0, moved);
    items.forEach(function (x, i) { x.order = i; });
    touch(drag.row);
    save();
    render();
    drag.el = document.querySelector('[data-ml-item="' + drag.id + '"]');
    if (drag.el) drag.el.classList.add('ml-dragging');
  }
  function endDrag() {
    if (!drag) return;
    drag = null;
    push();
    save();
  }

  /* ---------------- wiring ---------------- */

  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-action^="ml-"]') : null;
    if (!el) return;
    var a = el.getAttribute('data-action');
    var item = el.getAttribute('data-item');
    if (a === 'ml-picker') { openPicker(); e.preventDefault(); return; }
    if (a === 'ml-base') { screen = 'base'; render(); return; }
    if (a === 'ml-back') { screen = 'month'; render(); return; }
    if (a === 'ml-add-to-month') {
      var ok = addMasterToMonth(el.getAttribute('data-master'));
      api().toast(ok ? 'اتضاف للشهر' : 'البند موجود في الشهر خلاص');
      render();
      openPicker();
      return;
    }
    if (a === 'ml-new-item') { openItemModal(null, null, 'base'); return; }
    if (a === 'ml-new-free') { openItemModal(null, null, 'free'); return; }
    if (a === 'ml-add-item') { openItemModal(null, null, 'base'); e.preventDefault(); return; }
    if (a === 'ml-edit-item') {
      var monthItem = monthItems().filter(function (y) { return y.id === item; })[0];
      if (!monthItem) return;
      openItemModal({ id: monthItem.id, ar: monthItem.ar, en: monthItem.en, icon: monthItem.icon,
        company: monthItem.company || '' }, monthItem.id, 'month');
      return;
    }
    if (a === 'ml-base-edit-item') {
      var mItem = masterItemById(item);
      if (!mItem) return;
      openItemModal({ id: mItem.id, ar: mItem.ar, en: mItem.en, icon: mItem.icon, company: mItem.company || '' }, '', 'base');
      return;
    }
    if (a === 'ml-base-del-item') { confirmDeleteBase(item); return; }
    if (a === 'ml-base-do-del') { deleteFromBase(item); return; }
    if (a === 'ml-base-up') { moveBase(item, -1); return; }
    if (a === 'ml-base-down') { moveBase(item, 1); return; }
    if (a === 'ml-base-add-brand') { openBaseBrandModal(item); return; }
    if (a === 'ml-base-save-brand') { saveBaseBrand(item); return; }
    if (a === 'ml-base-del-brand') {
      var mrow = masterRow();
      var mi = mrow.items.filter(function (x) { return x.id === item; })[0];
      if (mi) {
        mi.brands = (mi.brands || []).filter(function (b) { return b.id !== el.getAttribute('data-brand'); });
        touch(mrow); save(); push(); render();
      }
      return;
    }
    if (a === 'ml-save-item') { saveItem(); return; }
    if (a === 'ml-pick-company') {
      var box = document.getElementById('ml-company');
      if (box) { box.value = el.getAttribute('data-name') || ''; box.focus(); }
      return;
    }
    if (a === 'ml-add-brand') { openBrandModal(item); return; }
    if (a === 'ml-save-brand') { saveBrand(item); return; }
    if (a === 'ml-del-brand') {
      var row = monthRow(true);
      var it = row.items.filter(function (x) { return x.id === item; })[0];
      if (it) {
        it.brands = (it.brands || []).filter(function (b) { return b.id !== el.getAttribute('data-brand'); });
        touch(row); save(); push(); render();
      }
      return;
    }
    if (a === 'ml-move-brand') { openMoveModal(item, el.getAttribute('data-brand')); return; }
    if (a === 'ml-do-move') { doMove(item, el.getAttribute('data-brand'), el.getAttribute('data-to')); return; }
    if (a === 'ml-del-item') { confirmDeleteItem(item); return; }
    if (a === 'ml-do-del-item') { deleteItemFromMonth(item); return; }
    if (a === 'ml-copy') { openCopyPreview(); return; }
    if (a === 'ml-do-copy') { doCopy(el.getAttribute('data-from')); return; }
    if (a === 'ml-empty') { startEmpty(); return; }
    if (a === 'ml-do-empty') {
      var r2 = monthRow(true);
      r2.items = [];
      touch(r2);
      api().closeModal(); save(); push(); render();
      api().toast('بقى فاضي');
      return;
    }
    if (a === 'ml-drag') { /* handled by pointer events */ return; }
  });

  document.addEventListener('pointerdown', function (e) {
    var h = e.target.closest ? e.target.closest('[data-action="ml-drag"]') : null;
    if (!h) return;
    startDrag(e, h.getAttribute('data-item'));
  });
  document.addEventListener('pointermove', moveDrag);
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  /* A product pinned on المنتجات belongs in قائمة الشهر for every month its pin
     runs: the pin and the month list were two separate places, which is why he
     pinned three products and found the month empty. */
  function addPinned(product, company, year, month, months) {
    var name = String(product || '').trim();
    if (!name) return 0;
    var maxSpan = (window.Core && Core.PIN_MONTHS_MAX) ? Core.PIN_MONTHS_MAX : 12;
    var span = Math.max(1, Math.min(maxSpan, parseInt(months, 10) || 1));
    var d = data();
    if (!Array.isArray(d.monthly)) d.monthly = [];
    var added = 0;
    for (var i = 0; i < span; i++) {
      var idx = year * 12 + (month - 1) + i;
      var y = Math.floor(idx / 12), mo = (idx % 12) + 1;
      var key = y + '-' + (mo < 10 ? '0' + mo : String(mo));
      var row = d.monthly.filter(function (r) { return r && r.id === key; })[0];
      if (!row) { row = { id: key, items: [], updatedAt: nowIso() }; d.monthly.push(row); }
      if (!Array.isArray(row.items)) row.items = [];
      var exists = row.items.some(function (it) {
        if (!it) return false;
        if (it.fromPin) {
          return String(it.fromPin.product) === name && String(it.fromPin.company || '') === String(company || '');
        }
        return String(it.ar || '').trim() === name;
      });
      if (exists) continue;
      row.items.push({
        id: nid('mo'), masterId: '', ar: name, en: '', icon: 'other',
        company: String(company || ''), order: row.items.length, brands: [],
        fromPin: { product: name, company: String(company || ''), year: y, month: mo }
      });
      touch(row);
      added++;
    }
    if (added) { save(); push(); }
    return added;
  }

  /** Takes it back out of every month that a pin put it in. */
  function removePinned(product, company) {
    var name = String(product || '').trim();
    var d = data();
    var changed = 0;
    (d.monthly || []).forEach(function (row) {
      if (!row || !Array.isArray(row.items)) return;
      var before = row.items.length;
      row.items = row.items.filter(function (it) {
        if (!it || !it.fromPin) return true;
        return !(String(it.fromPin.product) === name && String(it.fromPin.company || '') === String(company || ''));
      });
      if (row.items.length !== before) {
        row.items.forEach(function (it, i) { it.order = i; });
        touch(row);
        changed += before - row.items.length;
      }
    });
    if (changed) { save(); push(); }
    return changed;
  }

  window.Monthly = {
    view: view,
    addPinned: addPinned,
    removePinned: removePinned,
    push: push,
    pull: pull,
    monthItems: monthItems,
    masterItems: masterItems
  };

  /* the app draws its first screen before this file is parsed: if he opened the
     app on the monthly tab, draw it again now that the feature exists */
  try {
    if ((location.hash || '').indexOf('monthly') >= 0 && window.AppInternals) window.AppInternals.render();
  } catch (e) { }
})();
