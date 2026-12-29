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

  /* Icons are drawn, not typed: an emoji depends on the phone's emoji font and
     comes out as an empty box on some devices. These are plain SVG shapes, so
     every item renders the same everywhere. */
  var ICONS = {
    iron: '<path d="M12 3s6 6.6 6 10.5A6 6 0 0 1 6 13.5C6 9.6 12 3 12 3z"/><path d="M9.5 13.5a2.5 2.5 0 0 0 2.5 2.5"/>',
    calcium: '<path d="M9 4h6M12 4v6"/><path d="M8 12a4 4 0 0 0 0 8h8a4 4 0 0 0 0-8z"/><path d="M10 16h4"/>',
    d: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
    prenatal: '<path d="M9 3h6v3H9z"/><path d="M9 6v3a4 4 0 0 0-3 3.9V19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6.1A4 4 0 0 0 15 9V6"/><path d="M12 12v5"/>',
    omega: '<path d="M3 12c3-4 6-4 9 0s6 4 9 0"/><circle cx="7" cy="8.5" r="1"/><path d="M17 15.5c1 0 2 .6 2 1.6s-1 1.6-2 1.6-2-.6-2-1.6 1-1.6 2-1.6z"/>',
    folic: '<path d="M12 21c0-6 3-10 8-11 0 6-3 10-8 11z"/><path d="M12 21C12 15 9 11 4 10c0 6 3 10 8 11z"/><path d="M12 21v-4"/>',
    other: '<rect x="4" y="9" width="16" height="7" rx="3.5" transform="rotate(-35 12 12.5)"/><path d="M9 15 15 9"/>'
  };
  function iconFor(item) {
    var shape = ICONS[item.icon] || ICONS.other;
    return '<svg class="ml-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + shape + '</svg>';
  }

  function view() {
    if (!pulledFor && uid()) {
      pulledFor = uid();
      pull().then(function (changed) { if (changed) render(); });
    }
    var row = monthRow(false);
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
      '<button class="btn btn-outline btn-sm" data-action="ml-copy">نسخ الشهر السابق</button>' +
      '<button class="btn btn-outline btn-sm" data-action="ml-empty">ابدأ شهر فاضي</button>' +
      '</div>' +
      '</div></section>';

    var cards = items.length ? items.map(function (it) {
      var chips = (it.brands || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).map(function (b) {
        return '<span class="ml-chip">' +
          '<span class="ml-chip-name" dir="auto">' + esc(b.name) + '</span>' +
          '<button class="ml-chip-x" data-action="ml-del-brand" data-item="' + esc(it.id) + '" data-brand="' + esc(b.id) + '" aria-label="إزالة">×</button>' +
          '<button class="ml-chip-move" data-action="ml-move-brand" data-item="' + esc(it.id) + '" data-brand="' + esc(b.id) + '" aria-label="نقل">↔</button>' +
          '</span>';
      }).join(' ');
      return '<div class="card ml-card" data-ml-item="' + esc(it.id) + '">' +
        '<div class="ml-top">' +
        '<span class="ml-drag" data-action="ml-drag" data-item="' + esc(it.id) + '" aria-label="ترتيب">⠿</span>' +
        '<span class="ml-ico">' + iconFor(it) + '</span>' +
        '<div class="ml-names"><b dir="auto">' + esc(it.ar) + '</b>' + (it.en ? '<span dir="ltr">' + esc(it.en) + '</span>' : '') + '</div>' +
        '<button class="ml-tool" data-action="ml-edit-item" data-item="' + esc(it.id) + '" aria-label="تعديل">✎</button>' +
        '<button class="ml-tool ml-del" data-action="ml-del-item" data-item="' + esc(it.id) + '" aria-label="حذف">🗑</button>' +
        '</div>' +
        '<div class="ml-chips">' + (chips || '<span class="ml-none">مفيش أسماء تجارية لسه</span>') +
        '<button class="ml-addbrand" data-action="ml-add-brand" data-item="' + esc(it.id) + '">+ إضافة اسم تجاري</button>' +
        '</div></div>';
    }).join('') : '<div class="card"><div class="empty" style="padding:18px 8px"><p>مفيش بنود في الشهر ده لسه</p>' +
      '<p class="sub">ضيف بند من تحت، أو انسخ الشهر اللي فات</p></div></div>';

    var addBar = '<button class="btn btn-primary btn-block" style="margin-top:10px" data-action="ml-add-item">+ إضافة بند جديد</button>';

    return head + '<section class="section">' + cards + addBar + '</section>';
  }

  /* ---------------- actions ---------------- */

  function addItemToMaster(ar, en, icon) {
    var master = masterRow();
    var it = { id: nid('mi'), ar: ar, en: en || '', icon: icon || 'other', order: master.items.length };
    master.items.push(it);
    touch(master);
    return it;
  }

  function addItemToMonth(masterItem) {
    var row = monthRow(true);
    var it = {
      id: nid('mo'), masterId: masterItem.id, ar: masterItem.ar, en: masterItem.en || '',
      icon: masterItem.icon || 'other', order: row.items.length, brands: []
    };
    row.items.push(it);
    touch(row);
    return it;
  }

  function openItemModal(existing, monthItemId) {
    var it = existing || { ar: '', en: '', icon: 'other' };
    var icons = [['iron', 'الحديد'], ['calcium', 'الكالسيوم'], ['d', 'فيتامين د'], ['prenatal', 'فيتامينات الحمل'], ['omega', 'أوميجا ٣'], ['folic', 'حمض الفوليك'], ['other', 'حاجة تانية']];
    api().openModal('<h3>' + (existing ? 'تعديل البند' : 'بند جديد') + '</h3>' +
      '<p class="modal-sub">الاسم بالعربي والإنجليزي، وتقدر تختار شكل البند.</p>' +
      '<div class="field"><label>الاسم بالعربي</label><input type="text" id="ml-ar" value="' + esc(it.ar) + '"></div>' +
      '<div class="field"><label>الاسم بالإنجليزي (اختياري)</label><input type="text" id="ml-en" dir="ltr" value="' + esc(it.en) + '"></div>' +
      '<div class="field"><label>الشكل</label><select id="ml-icon">' + icons.map(function (p) {
        return '<option value="' + p[0] + '"' + (it.icon === p[0] ? ' selected' : '') + '>' + p[1] + '</option>';
      }).join('') + '</select></div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-action="ml-save-item" data-id="' + esc(existing ? existing.id : '') + '" data-month="' + esc(monthItemId || '') + '">حفظ</button>' +
      '<button class="btn btn-outline" data-action="close-modal">إلغاء</button></div>');
  }

  function saveItem() {
    var ar = (document.getElementById('ml-ar') || {}).value || '';
    var en = (document.getElementById('ml-en') || {}).value || '';
    var icon = (document.getElementById('ml-icon') || {}).value || 'other';
    if (!ar.trim()) { api().toast('اكتب اسم البند'); return; }
    var btn = document.querySelector('[data-action="ml-save-item"]');
    var id = btn ? btn.getAttribute('data-id') : '';
    var monthId = btn ? btn.getAttribute('data-month') : '';
    if (id || monthId) {
      if (id) {
        var master = masterItems().filter(function (x) { return x.id === id; })[0];
        if (master) { master.ar = ar.trim(); master.en = en.trim(); master.icon = icon; touch(masterRow()); }
      }
      if (monthId) {
        var row = monthRow(true);
        var it = row.items.filter(function (x) { return x.id === monthId; })[0];
        if (it) { it.ar = ar.trim(); it.en = en.trim(); it.icon = icon; touch(row); }
      }
      /* the months already made keep their own copy of the name on purpose */
      api().toast('اتعدل');
    } else {
      var it = addItemToMaster(ar.trim(), en.trim(), icon);
      addItemToMonth(it);
      api().toast('اتضاف للشهر');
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
    row.items = row.items.filter(function (x) { return x.id !== itemId; });
    row.items.forEach(function (x, i) { x.order = i; });
    touch(row);
    api().closeModal();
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
    if (a === 'ml-add-item') { openItemModal(null, null); e.preventDefault(); return; }
    if (a === 'ml-edit-item') {
      var monthItem = monthItems().filter(function (y) { return y.id === item; })[0];
      if (!monthItem) return;
      var masterItem = masterItems().filter(function (x) { return x.id === monthItem.masterId; })[0] ||
        { id: '', ar: monthItem.ar, en: monthItem.en, icon: monthItem.icon };
      openItemModal({ id: masterItem.id, ar: monthItem.ar, en: monthItem.en, icon: monthItem.icon }, monthItem.id);
      return;
    }
    if (a === 'ml-save-item') { saveItem(); return; }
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

  window.Monthly = {
    view: view,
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
