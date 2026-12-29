/* Pharma Invitations - core logic (no DOM). Runs in the WebView and in Node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STATE_VERSION = 1;
  var MAX_YEARS = 6;

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function todayISO(d) {
    var x = d ? new Date(d) : new Date();
    var m = String(x.getMonth() + 1).padStart(2, '0');
    var day = String(x.getDate()).padStart(2, '0');
    return x.getFullYear() + '-' + m + '-' + day;
  }

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }

  /** Arabic-Indic (٠-٩) and Persian (۰-۹) digits are what an Arabic keyboard types;
      treat them exactly like 0-9 everywhere a number is read. */
  function digits(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
  }

  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    var n = typeof v === 'number' ? v : parseFloat(digits(v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function clampRating(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Math.round(num(v));
    if (n < 1) n = 1;
    if (n > 10) n = 10;
    return n;
  }

  function newProfile(name, email) {
    return {
      id: uid('p'),
      name: str(name),
      email: str(email).toLowerCase(),
      createdAt: new Date().toISOString()
    };
  }

  function emptyUserData() {
    return { invitations: [], future: [], companies: [], pins: [], settings: {}, trash: [], tombstones: [], companyOrder: [] };
  }

  var FUTURE_STATUS = { pending: 'pending', delivered: 'delivered', missed: 'missed' };

  function normalizeFuture(f) {
    var status = str(f.status);
    if (!FUTURE_STATUS[status]) status = 'pending';
    return {
      id: str(f.id) || uid('fut'),
      company: str(f.company),
      date: isoDay(f.date) || str(f.date),
      location: str(f.location),
      packaging: str(f.packaging),
      notes: str(f.notes),
      status: status,
      createdAt: f.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  function validateFuture(f) {
    var errors = [];
    if (!parseDateInput(f.date)) errors.push('date');
    if (!str(f.location) && !str(f.packaging)) errors.push('empty');
    return { ok: errors.length === 0, errors: errors };
  }

  function addFuture(data, f) {
    if (!data.future) data.future = [];
    var v = validateFuture(f);
    if (!v.ok) return { ok: false, errors: v.errors };
    var rec = normalizeFuture(f);
    data.future.push(rec);
    return { ok: true, future: rec };
  }

  function updateFuture(data, id, patch) {
    if (!data.future) data.future = [];
    for (var i = 0; i < data.future.length; i++) {
      if (data.future[i].id !== id) continue;
      var merged = Object.assign({}, data.future[i], patch);
      var v = validateFuture(merged);
      if (!v.ok) return { ok: false, errors: v.errors };
      var rec = normalizeFuture(merged);
      rec.id = id;
      rec.createdAt = data.future[i].createdAt;
      data.future[i] = rec;
      return { ok: true, future: rec };
    }
    return { ok: false, errors: ['not_found'] };
  }

  function setFutureStatus(data, id, status) {
    if (!FUTURE_STATUS[str(status)]) return { ok: false, errors: ['status'] };
    return updateFuture(data, id, { status: str(status) });
  }

  function deleteFuture(data, id) {
    var before = (data.future || []).length;
    data.future = (data.future || []).filter(function (f) { return f.id !== id; });
    return before !== data.future.length;
  }

  /** Upcoming first (soonest at the top), then ones whose date has passed, newest first. */
  function futureSorted(list, todayISO) {
    var today = todayISO || new Date().toISOString().slice(0, 10);
    var upcoming = [], past = [];
    (list || []).forEach(function (f) {
      var d = parseDateInput(f.date) || '';
      if (d && d >= today) upcoming.push(f); else past.push(f);
    });
    upcoming.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    past.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    return upcoming.concat(past);
  }

  function futureSummary(list, todayISO) {
    var today = todayISO || new Date().toISOString().slice(0, 10);
    var s = { total: 0, upcoming: 0, delivered: 0, missed: 0, pendingPast: 0 };
    (list || []).forEach(function (f) {
      s.total++;
      var d = parseDateInput(f.date) || '';
      if (d && d >= today) s.upcoming++;
      if (f.status === 'delivered') s.delivered++;
      else if (f.status === 'missed') s.missed++;
      else if (d && d < today) s.pendingPast++;
    });
    return s;
  }

  function createState() {
    return { version: STATE_VERSION, profiles: [], activeProfileId: null, data: {} };
  }

  function ensureUser(state, profileId) {
    if (!state.data[profileId]) state.data[profileId] = emptyUserData();
    return state.data[profileId];
  }

  function userData(state) {
    if (!state.activeProfileId) return emptyUserData();
    return ensureUser(state, state.activeProfileId);
  }

  function addProfile(state, name, email) {
    var p = newProfile(name, email);
    state.profiles.push(p);
    state.data[p.id] = emptyUserData();
    state.activeProfileId = p.id;
    return p;
  }

  function promoList(inv) {
    var out = [];
    var src = inv.promoProducts;
    if (Array.isArray(src)) {
      src.forEach(function (p) { p = str(p); if (p && out.indexOf(p) < 0) out.push(p); });
    } else {
      str(src).split(/[،,;]/).forEach(function (p) { p = str(p); if (p && out.indexOf(p) < 0) out.push(p); });
    }
    if (!out.length && str(inv.promoProduct)) out.push(str(inv.promoProduct));
    return out;
  }

  function repList(inv) {
    var out = [];
    function push(name, phone) {
      name = str(name); phone = str(phone);
      if (!name && !phone) return;
      out.push({ name: name, phone: phone });
    }
    if (Array.isArray(inv.reps)) {
      inv.reps.forEach(function (r) { push(r && r.name, r && r.phone); });
    }
    if (!out.length && str(inv.rep)) push(inv.rep, inv.repPhone);
    return out;
  }

  /** One photo per named product, keyed by the product name he typed. */
  function photoMap(src) {
    var out = {};
    if (!src || typeof src !== 'object') return out;
    var count = 0;
    Object.keys(src).forEach(function (k) {
      if (count >= 20) return;
      var name = str(k).slice(0, 80);
      var photo = str(src[k]);
      if (!name || !photo) return;
      out[name] = photo;
      count++;
    });
    return out;
  }

  function normalizeInvitation(inv) {
    var out = {
      id: str(inv.id) || uid('inv'),
      company: str(inv.company),
      reps: repList(inv),
      rep: repList(inv).map(function (r) { return r.name || r.phone; }).join('، '),
      mainProduct: str(inv.mainProduct),
      otherProducts: str(inv.otherProducts),
      promoProducts: promoList(inv),
      topProduct: str(inv.topProduct),
      date: isoDay(inv.date) || str(inv.date),
      location: str(inv.location),
      cost: Math.max(0, num(inv.cost)),
      notes: str(inv.notes),
      photo: str(inv.photo),
      productPhotos: photoMap(inv.productPhotos),
      rating: clampRating(inv.rating),
      createdAt: inv.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    return out;
  }

  /** Brings a deleted invitation back exactly as it was. */
  function restoreFromTrash(d, id) {
    if (!d) return { ok: false, errors: ['missing'] };
    d.trash = Array.isArray(d.trash) ? d.trash : [];
    var found = null;
    d.trash = d.trash.filter(function (x) {
      if (x.id === id && !found) { found = x; return false; }
      return true;
    });
    if (!found) return { ok: false, errors: ['missing'] };
    var back = JSON.parse(JSON.stringify(found));
    delete back.deletedAt;
    d.invitations = Array.isArray(d.invitations) ? d.invitations : [];
    if (!d.invitations.some(function (x) { return x.id === back.id; })) {
      d.invitations.push(normalizeInvitation(back));
    }
    return { ok: true };
  }

  /** Union of two stored states: nothing that exists in either copy is dropped. */
  function mergeStates(current, other) {
    if (!other || typeof other !== 'object') return current;
    var out = current;
    var otherProfiles = Array.isArray(other.profiles) ? other.profiles : [];
    out.profiles = Array.isArray(out.profiles) ? out.profiles : [];
    otherProfiles.forEach(function (p) {
      if (!p || !p.id) return;
      if (!out.profiles.some(function (x) { return x.id === p.id; })) out.profiles.push(p);
    });
    if (!out.activeProfileId && out.profiles.length) out.activeProfileId = out.profiles[0].id;
    out.data = (out.data && typeof out.data === 'object') ? out.data : {};
    var otherData = (other.data && typeof other.data === 'object') ? other.data : {};
    Object.keys(otherData).forEach(function (pid) {
      var mine = out.data[pid] || emptyUserData();
      var theirs = otherData[pid] || {};
      mine.invitations = Array.isArray(mine.invitations) ? mine.invitations : [];
      mine.future = Array.isArray(mine.future) ? mine.future : [];
      mine.companies = Array.isArray(mine.companies) ? mine.companies : [];
      mine.trash = Array.isArray(mine.trash) ? mine.trash : [];
      var trashIds = mine.trash.map(function (x) { return x.id; });
      var mineIds = {};
      mine.invitations.forEach(function (x) { mineIds[x.id] = 1; });
      (theirs.invitations || []).forEach(function (x) {
        if (!x || !x.id || mineIds[x.id] || trashIds.indexOf(x.id) >= 0) return;
        mine.invitations.push(normalizeInvitation(x));
        mineIds[x.id] = 1;
      });
      var myFuture = {};
      mine.future.forEach(function (x) { myFuture[x.id] = 1; });
      (theirs.future || []).forEach(function (x) {
        if (!x || !x.id || myFuture[x.id]) return;
        mine.future.push(normalizeFuture(x));
        myFuture[x.id] = 1;
      });
      var myCompanies = {};
      mine.companies.forEach(function (x) { myCompanies[x.name] = 1; });
      (theirs.companies || []).forEach(function (x) {
        if (!x || !x.name || myCompanies[x.name]) return;
        mine.companies.push(x);
        myCompanies[x.name] = 1;
      });
      mine.settings = mine.settings || theirs.settings || {};
      out.data[pid] = mine;
    });
    return out;
  }

  function validateInvitation(inv) {
    var errors = [];
    var named = str(inv.company) || str(inv.mainProduct) || str(inv.otherProducts) ||
      promoList(inv).length || str(inv.topProduct);
    if (!named) errors.push('identity');
    if (!parseDateInput(inv.date)) errors.push('date');
    if (inv.cost !== '' && inv.cost !== null && inv.cost !== undefined && num(inv.cost) < 0) errors.push('cost');
    if (inv.rating !== null && inv.rating !== undefined && inv.rating !== '' && (num(inv.rating) < 1 || num(inv.rating) > 10)) errors.push('rating');
    return { ok: errors.length === 0, errors: errors };
  }

  function addInvitation(data, inv) {
    var v = validateInvitation(inv);
    if (!v.ok) return { ok: false, errors: v.errors };
    var rec = normalizeInvitation(inv);
    data.invitations.push(rec);
    syncCompanyFromInvitation(data, rec);
    return { ok: true, invitation: rec };
  }

  function updateInvitation(data, id, patch) {
    var idx = -1;
    for (var i = 0; i < data.invitations.length; i++) if (data.invitations[i].id === id) idx = i;
    if (idx < 0) return { ok: false, errors: ['not_found'] };
    var merged = Object.assign({}, data.invitations[idx], patch);
    var v = validateInvitation(merged);
    if (!v.ok) return { ok: false, errors: v.errors };
    var rec = normalizeInvitation(merged);
    rec.id = id;
    rec.createdAt = data.invitations[idx].createdAt;
    data.invitations[idx] = rec;
    syncCompanyFromInvitation(data, rec);
    return { ok: true, invitation: rec };
  }

  function deleteInvitation(data, id) {
    var before = data.invitations.length;
    var removed = null;
    data.invitations = data.invitations.filter(function (x) {
      if (x.id === id) { removed = x; return false; }
      return true;
    });
    if (removed) {
      data.trash = Array.isArray(data.trash) ? data.trash : [];
      var copy = JSON.parse(JSON.stringify(removed));
      copy.deletedAt = new Date().toISOString();
      data.trash.unshift(copy);
      if (data.trash.length > 20) data.trash.length = 20;
      /* The tombstone list is what stops a deleted invitation coming back: the
         deleted list above is trimmed to 20 for the screen, and a trimmed tombstone
         means the next pull re-creates the row. This list is longer and is what the
         sync reads. */
      data.tombstones = Array.isArray(data.tombstones) ? data.tombstones : [];
      if (!data.tombstones.some(function (t) { return t && t.id === removed.id; })) {
        data.tombstones.unshift({
          id: removed.id,
          company: removed.company || '', date: removed.date || '',
          mainProduct: removed.mainProduct || '', otherProducts: removed.otherProducts || '',
          cost: Number(removed.cost) || 0, location: removed.location || '',
          serverIds: Array.isArray(removed.serverIds) ? removed.serverIds : [],
          deletedAt: copy.deletedAt
        });
      }
      if (data.tombstones.length > 500) data.tombstones.length = 500;
    }
    return before !== data.invitations.length;
  }

  function findCompany(data, name) {
    var n = str(name).toLowerCase();
    for (var i = 0; i < data.companies.length; i++) {
      if (str(data.companies[i].name).toLowerCase() === n) return data.companies[i];
    }
    return null;
  }

  function syncCompanyFromInvitation(data, inv) {
    if (!inv.company) return;
    var c = findCompany(data, inv.company);
    if (!c) {
      c = { name: inv.company, mainProduct: '', otherProducts: '', notes: '', createdAt: new Date().toISOString() };
      data.companies.push(c);
    }
    if (!c.mainProduct && inv.mainProduct) c.mainProduct = inv.mainProduct;
    if (inv.otherProducts) {
      var have = c.otherProducts ? c.otherProducts.split(/[،,;]/).map(str) : [];
      inv.otherProducts.split(/[،,;]/).forEach(function (p) {
        p = str(p);
        if (p && have.indexOf(p) < 0) have.push(p);
      });
      c.otherProducts = have.filter(Boolean).join('، ');
    }
  }

  function saveCompany(data, company) {
    var name = str(company.name);
    if (!name) return { ok: false, errors: ['name'] };
    var existing = findCompany(data, name);
    if (existing) {
      existing.mainProduct = str(company.mainProduct);
      existing.otherProducts = str(company.otherProducts);
      existing.notes = str(company.notes);
    } else {
      data.companies.push({
        name: name,
        mainProduct: str(company.mainProduct),
        otherProducts: str(company.otherProducts),
        notes: str(company.notes),
        createdAt: new Date().toISOString()
      });
    }
    return { ok: true };
  }

  function productList(company) {
    var out = [];
    if (!company) return out;
    if (str(company.mainProduct)) out.push(str(company.mainProduct));
    str(company.otherProducts).split(/[،,;]/).forEach(function (p) {
      p = str(p);
      if (p && out.indexOf(p) < 0) out.push(p);
    });
    return out;
  }

  function companyProducts(data, companyName) {
    var c = findCompany(data, companyName);
    var out = productList(c);
    data.invitations.forEach(function (inv) {
      if (str(inv.company).toLowerCase() !== str(companyName).toLowerCase()) return;
      [inv.mainProduct, str(inv.topProduct)]
        .concat(promoList(inv))
        .concat(str(inv.otherProducts).split(/[،,;]/)).forEach(function (p) {
        p = str(p);
        if (p && out.indexOf(p) < 0) out.push(p);
      });
    });
    return out;
  }

  function searchInvitations(list, query) {
    var q = str(query).toLowerCase();
    if (!q) return list.slice();
    return list.filter(function (inv) {
      return (str(inv.company) + ' ' + str(inv.mainProduct) + ' ' + str(inv.otherProducts) +
        ' ' + promoList(inv).join(' ') + ' ' + str(inv.topProduct) + ' ' +
        repList(inv).map(function (r) { return r.name + ' ' + r.phone; }).join(' '))
        .toLowerCase().indexOf(q) >= 0;
    });
  }

  /** Search everything he recorded: invitations by company/product/place/rep and
      sponsorship cash and items by company/item name. Optional date range. */
  function searchAll(data, opts) {
    opts = opts || {};
    var q = str(opts.text).toLowerCase();
    var from = parseDateInput(opts.from) || '';
    var to = parseDateInput(opts.to) || '';
    var inRange = function (iso) {
      if (!from && !to) return true;
      var d = parseDateInput(iso) || '';
      if (!d) return false;
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    };
    var invitations = (data.invitations || []).filter(function (inv) {
      if (!inRange(inv.date)) return false;
      if (!q) return true;
      var hay = [inv.company, inv.mainProduct, inv.otherProducts, str(inv.topProduct),
        promoList(inv).join(' '), inv.location, inv.notes,
        repList(inv).map(function (r) { return r.name + ' ' + r.phone; }).join(' ')].join(' ');
      return hay.toLowerCase().indexOf(q) >= 0;
    });
    var sponsorships = [];
    (data.companies || []).forEach(function (c) {
      var sp = sponsorshipsOf(c);
      sp.cash.forEach(function (x) {
        var hay = (c.name + ' فلوس ' + (SPONSOR_FREQ[x.frequency] || '') + ' ' + str(x.note)).toLowerCase();
        if (q && hay.indexOf(q) < 0) return;
        sponsorships.push({ company: c.name, kind: 'cash', label: 'فلوس', amount: x.amount, frequency: x.frequency, id: x.id });
      });
      sp.items.forEach(function (x) {
        var hay = (c.name + ' ' + x.name + ' ' + x.category).toLowerCase();
        if (q && hay.indexOf(q) < 0) return;
        sponsorships.push({ company: c.name, kind: 'item', label: x.name, amount: x.price, category: x.category, id: x.id });
      });
    });
    sponsorships.sort(function (a, b) { return b.amount - a.amount; });
    return { invitations: sortByDateDesc(invitations), sponsorships: sponsorships };
  }

  function sortByDateDesc(list) {
    return list.slice().sort(function (a, b) {
      if (a.date === b.date) return 0;
      return a.date < b.date ? 1 : -1;
    });
  }

  /** Company names ordered by their most recent invitation date, newest first. */
  /** The Companies tab order: the ones he placed by hand first, in his order,
      then every company he has not placed, still by newest invitation. */
  function companiesInOrder(d) {
    var auto = companiesByLatest((d && d.invitations) || []);
    ((d && d.companies) || []).forEach(function (c) {
      var n = str(c && c.name);
      if (n && auto.indexOf(n) < 0) auto.push(n);
    });
    var known = {};
    auto.forEach(function (n) { known[n] = 1; });
    var out = [];
    var seen = {};
    ((d && d.companyOrder) || []).forEach(function (n) {
      var name = str(n);
      if (known[name] && !seen[name]) { out.push(name); seen[name] = 1; }
    });
    auto.forEach(function (n) { if (!seen[n]) { out.push(n); seen[n] = 1; } });
    return out;
  }

  /** Moves one company one place up (-1) or down (+1). False when it cannot move. */
  function moveCompany(d, name, delta) {
    var list = companiesInOrder(d);
    var i = list.indexOf(str(name));
    if (i < 0) return false;
    var j = i + delta;
    if (j < 0 || j >= list.length) return false;
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    d.companyOrder = list;          /* the whole visible order becomes his order */
    return true;
  }

  /** Keeps a hand-made order pointing at the right company after a rename. */
  function renameInCompanyOrder(d, from, to) {
    if (!d || !Array.isArray(d.companyOrder)) return;
    var a = str(from), b = str(to);
    if (!a || !b || a === b) return;
    d.companyOrder = d.companyOrder.map(function (n) { return str(n) === a ? b : n; });
  }

  function companiesByLatest(invitations) {
    var latest = {};
    var names = [];
    invitations.forEach(function (inv) {
      var n = str(inv.company);
      if (!n) return;
      if (names.indexOf(n) < 0) { names.push(n); latest[n] = ''; }
      var d = parseDateInput(inv.date) || '';
      if (d > latest[n]) latest[n] = d;
    });
    return names.sort(function (a, b) {
      if (latest[a] === latest[b]) return a.localeCompare(b);
      return latest[a] < latest[b] ? 1 : -1;
    });
  }

  function yearOf(inv) { return parseInt(str(inv.date).slice(0, 4), 10) || 0; }
  function monthOf(inv) { return parseInt(str(inv.date).slice(5, 7), 10) || 0; }

  /** Label used when the dashboard groups by company: the company, or the main
      product as a stand-in until he fills the company name in. */
  function groupLabel(inv) {
    return str(inv.company) || str(inv.mainProduct) || promoList(inv)[0] ||
      str(inv.otherProducts) || str(inv.topProduct) || 'بدون اسم';
  }

  /* ---------------- sponsorship (money and things coming IN) ---------------- */
  var SPONSOR_FREQ = { monthly: 'شهري', semi: 'نصف سنوي', once: 'مرة واحدة' };
  var SPONSOR_CATS = ['يافطة', 'منتج', 'برنتر', 'تليفزيون', 'أدوات كيميائية', 'أدوات جراحية', 'أجهزة طبية', 'غير ذلك'];

  function sponsorshipsOf(company) {
    var s = (company && company.sponsorships) || {};
    var cash = Array.isArray(s.cash) ? s.cash.map(function (x) {
      return { id: str(x.id) || uid('cash'), amount: Math.max(0, num(x.amount)),
        frequency: SPONSOR_FREQ[x.frequency] ? x.frequency : 'once', note: str(x.note) };
    }) : [];
    var items = Array.isArray(s.items) ? s.items.map(function (x) {
      return { id: str(x.id) || uid('item'), name: str(x.name),
        price: Math.max(0, num(x.price)), category: str(x.category) || 'غير ذلك' };
    }) : [];
    return { cash: cash, items: items };
  }

  function sponsorshipTotals(company) {
    var s = sponsorshipsOf(company);
    var cashTotal = 0, itemTotal = 0;
    s.cash.forEach(function (x) { cashTotal += num(x.amount); });
    s.items.forEach(function (x) { itemTotal += num(x.price); });
    return { cash: s.cash, items: s.items, cashTotal: cashTotal, itemTotal: itemTotal, total: cashTotal + itemTotal };
  }

  function ensureCompany(data, name) {
    var n = str(name);
    var c = findCompany(data, n);
    if (!c) {
      c = { name: n, mainProduct: '', otherProducts: '', notes: '', sponsorships: { cash: [], items: [] }, createdAt: new Date().toISOString() };
      data.companies.push(c);
    }
    if (!c.sponsorships) c.sponsorships = { cash: [], items: [] };
    return c;
  }

  function addSponsorCash(data, companyName, entry) {
    var name = str(companyName);
    if (!name) return { ok: false, errors: ['company'] };
    var amount = num(entry && entry.amount);
    if (!(amount > 0)) return { ok: false, errors: ['amount'] };
    var c = ensureCompany(data, name);
    var rec = { id: uid('cash'), amount: amount,
      frequency: SPONSOR_FREQ[entry.frequency] ? entry.frequency : 'once', note: str(entry.note) };
    c.sponsorships.cash.push(rec);
    return { ok: true, cash: rec };
  }

  function updateSponsorCash(data, companyName, id, patch) {
    var c = findCompany(data, companyName);
    if (!c || !c.sponsorships) return { ok: false, errors: ['not_found'] };
    var rec = null;
    c.sponsorships.cash.forEach(function (x) { if (x.id === id) rec = x; });
    if (!rec) return { ok: false, errors: ['not_found'] };
    if (patch && patch.amount !== undefined) {
      var amount = num(patch.amount);
      if (!(amount > 0)) return { ok: false, errors: ['amount'] };
      rec.amount = amount;
    }
    if (patch && patch.frequency) rec.frequency = SPONSOR_FREQ[patch.frequency] ? patch.frequency : rec.frequency;
    if (patch && patch.note !== undefined) rec.note = str(patch.note);
    return { ok: true, cash: rec };
  }

  function removeSponsorCash(data, companyName, id) {
    var c = findCompany(data, companyName);
    if (!c || !c.sponsorships) return false;
    var before = c.sponsorships.cash.length;
    c.sponsorships.cash = c.sponsorships.cash.filter(function (x) { return x.id !== id; });
    return before !== c.sponsorships.cash.length;
  }

  function addSponsorItem(data, companyName, entry) {
    var name = str(companyName);
    if (!name) return { ok: false, errors: ['company'] };
    var itemName = str(entry && entry.name);
    if (!itemName) return { ok: false, errors: ['name'] };
    var c = ensureCompany(data, name);
    var rec = { id: uid('item'), name: itemName, price: Math.max(0, num(entry.price)),
      category: SPONSOR_CATS.indexOf(str(entry.category)) >= 0 ? str(entry.category) : 'غير ذلك' };
    c.sponsorships.items.push(rec);
    return { ok: true, item: rec };
  }

  function updateSponsorItem(data, companyName, id, patch) {
    var c = findCompany(data, companyName);
    if (!c || !c.sponsorships) return { ok: false, errors: ['not_found'] };
    var rec = null;
    c.sponsorships.items.forEach(function (x) { if (x.id === id) rec = x; });
    if (!rec) return { ok: false, errors: ['not_found'] };
    if (patch && patch.name !== undefined) {
      var nm = str(patch.name);
      if (!nm) return { ok: false, errors: ['name'] };
      rec.name = nm;
    }
    if (patch && patch.price !== undefined) rec.price = Math.max(0, num(patch.price));
    if (patch && patch.category && SPONSOR_CATS.indexOf(str(patch.category)) >= 0) rec.category = str(patch.category);
    return { ok: true, item: rec };
  }

  function removeSponsorItem(data, companyName, id) {
    var c = findCompany(data, companyName);
    if (!c || !c.sponsorships) return false;
    var before = c.sponsorships.items.length;
    c.sponsorships.items = c.sponsorships.items.filter(function (x) { return x.id !== id; });
    return before !== c.sponsorships.items.length;
  }

  /** One row per company: what he spent on invitations and what came back, kept apart. */
  function companyTotals(data, opts) {
    var labels = [];
    (data.companies || []).forEach(function (c) { if (str(c.name) && labels.indexOf(c.name) < 0) labels.push(c.name); });
    (data.invitations || []).forEach(function (inv) {
      var l = groupLabel(inv);
      if (l && labels.indexOf(l) < 0) labels.push(l);
    });
    var rows = labels.map(function (name) {
      var invs = (data.invitations || []).filter(function (i) { return groupLabel(i) === name; });
      var tripValue = 0;
      invs.forEach(function (i) { tripValue += num(i.cost); });
      var c = findCompany(data, name);
      var sp = sponsorshipTotals(c);
      return {
        name: name,
        placeholder: !str(c && c.name) && !invs.some(function (i) { return str(i.company); }),
        invitations: invs.length,
        tripValue: tripValue,
        cash: sp.cashTotal,
        productValue: sp.itemTotal,
        totalValue: sp.cashTotal + sp.itemTotal + tripValue
      };
    });
    rows.sort(function (a, b) { return b.totalValue - a.totalValue || b.tripValue - a.tripValue || a.name.localeCompare(b.name); });
    return rows;
  }

  function companiesSummary(invitations) {
    var map = {};
    var order = [];
    invitations.forEach(function (inv) {
      var key = groupLabel(inv);
      if (!map[key]) { map[key] = { name: key, count: 0, totalCost: 0, costs: [], placeholder: !str(inv.company) }; order.push(key); }
      map[key].count += 1;
      map[key].totalCost += num(inv.cost);
      map[key].costs.push({ id: inv.id, date: inv.date, cost: num(inv.cost), location: inv.location, rating: inv.rating });
    });
    return order.map(function (k) {
      var c = map[k];
      c.costs.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      return c;
    }).sort(function (a, b) { return b.count - a.count || b.totalCost - a.totalCost; });
  }

  /** The chart window: N years back from this year, and forward to the newest
      record on file. A future-dated invitation is never "outside the window". */
  function inYearWindow(inv, years, nowYear, maxYear) {
    var y = yearOf(inv);
    var n = Math.max(1, Math.min(MAX_YEARS, parseInt(years, 10) || MAX_YEARS));
    var top = Math.max(nowYear, parseInt(maxYear, 10) || nowYear);
    return y > 0 && y <= top && y >= nowYear - n + 1;
  }

  function dashboard(invitations, opts) {
    opts = opts || {};
    var nowYear = opts.nowYear || new Date().getFullYear();
    var years = Math.max(1, Math.min(MAX_YEARS, parseInt(opts.years, 10) || MAX_YEARS));
    var company = str(opts.company);

    var all = invitations;
    if (company) all = all.filter(function (inv) { return groupLabel(inv) === company; });

    /* A record whose date cannot be read still counts: it is real money and a real
       invitation. Only the year/month charts need a date, so they skip it. */
    var maxYear = nowYear;
    all.forEach(function (inv) { var y = yearOf(inv); if (y > maxYear) maxYear = y; });
    var scoped = all.filter(function (inv) { return inYearWindow(inv, years, nowYear, maxYear); });
    var undated = all.filter(function (inv) { return !yearOf(inv); });
    var counted = scoped.concat(undated);

    var totalCost = 0;
    counted.forEach(function (inv) { totalCost += num(inv.cost); });

    var perCompany = companiesSummary(counted);

    var byYearMap = {};
    for (var y = nowYear - years + 1; y <= maxYear; y++) byYearMap[y] = { year: y, count: 0, cost: 0 };
    scoped.forEach(function (inv) {
      var yy = yearOf(inv);
      if (!byYearMap[yy]) byYearMap[yy] = { year: yy, count: 0, cost: 0 };
      byYearMap[yy].count += 1;
      byYearMap[yy].cost += num(inv.cost);
    });
    var byYear = Object.keys(byYearMap).map(function (k) { return byYearMap[k]; })
      .sort(function (a, b) { return a.year - b.year; });

    /* the same years split by company, for the stacked bars and the tap-through */
    var byYearCompany = byYear.map(function (y) {
      var parts = [], map = {};
      counted.forEach(function (inv) {
        if (yearOf(inv) !== y.year) return;
        var label = groupLabel(inv);
        if (!map[label]) { map[label] = { label: label, count: 0, cost: 0 }; parts.push(map[label]); }
        map[label].count += 1;
        map[label].cost += num(inv.cost);
      });
      parts.sort(function (a, b) { return b.cost - a.cost || b.count - a.count; });
      return { year: y.year, count: y.count, cost: y.cost, parts: parts };
    });

    var byLocMap = {}, locOrder = [];
    counted.forEach(function (inv) {
      var loc = str(inv.location) || 'غير محدد';
      if (!byLocMap[loc]) { byLocMap[loc] = { location: loc, count: 0, cost: 0 }; locOrder.push(loc); }
      byLocMap[loc].count += 1;
      byLocMap[loc].cost += num(inv.cost);
    });
    var byLocation = locOrder.map(function (k) { return byLocMap[k]; })
      .sort(function (a, b) { return b.count - a.count || b.cost - a.cost; });

    var byMonthMap = {}, monthOrder = [];
    scoped.forEach(function (inv) {
      var key = str(inv.date).slice(0, 7);
      if (!key) return;
      if (!byMonthMap[key]) { byMonthMap[key] = { ym: key, year: yearOf(inv), month: monthOf(inv), count: 0, cost: 0 }; monthOrder.push(key); }
      byMonthMap[key].count += 1;
      byMonthMap[key].cost += num(inv.cost);
    });
    var byYearMonth = monthOrder.map(function (k) { return byMonthMap[k]; })
      .sort(function (a, b) { return a.ym < b.ym ? 1 : -1; });

    var mostInvitations = null, highestTotalCost = null, highestSingleInvitation = null;
    perCompany.forEach(function (c) {
      if (!mostInvitations || c.count > mostInvitations.count) mostInvitations = c;
    });
    perCompany.forEach(function (c) {
      if (!highestTotalCost || c.totalCost > highestTotalCost.totalCost) highestTotalCost = c;
    });
    counted.forEach(function (inv) {
      if (!highestSingleInvitation || num(inv.cost) > num(highestSingleInvitation.cost)) highestSingleInvitation = inv;
    });

    return {
      years: years,
      company: company,
      companyCount: perCompany.length,
      invitationCount: counted.length,
      undatedCount: undated.length,
      totalCost: totalCost,
      perCompany: perCompany,
      byYear: byYear,
      byYearCompany: byYearCompany,
      byLocation: byLocation,
      byYearMonth: byYearMonth,
      highlights: {
        mostInvitations: mostInvitations ? { name: mostInvitations.name, count: mostInvitations.count } : null,
        highestTotalCost: highestTotalCost ? { name: highestTotalCost.name, totalCost: highestTotalCost.totalCost, count: highestTotalCost.count } : null,
        highestSingleInvitation: highestSingleInvitation ? {
          company: highestSingleInvitation.company,
          label: groupLabel(highestSingleInvitation),
          mainProduct: highestSingleInvitation.mainProduct,
          cost: num(highestSingleInvitation.cost),
          date: highestSingleInvitation.date,
          location: highestSingleInvitation.location,
          id: highestSingleInvitation.id
        } : null
      }
    };
  }

  /** Every product known to the app, with the company it belongs to when that is known. */
  function allProducts(data) {
    var map = {}, order = [];
    function add(product, company) {
      var p = str(product);
      if (!p) return;
      var key = p.toLowerCase();
      if (!map[key]) { map[key] = { product: p, company: str(company), count: 0 }; order.push(key); }
      if (!map[key].company && str(company)) map[key].company = str(company);
      map[key].count += 1;
    }
    (data.companies || []).forEach(function (c) {
      add(c.mainProduct, c.name);
      str(c.otherProducts).split(/[،,;]/).forEach(function (p) { add(p, c.name); });
    });
    (data.invitations || []).forEach(function (inv) {
      add(inv.mainProduct, inv.company);
      str(inv.otherProducts).split(/[،,;]/).forEach(function (p) { add(p, inv.company); });
      promoList(inv).forEach(function (p) { add(p, inv.company); });
      add(inv.topProduct, inv.company);
    });
    return order.map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.count - a.count || a.product.localeCompare(b.product); });
  }

  /** A pin can run for several months; it starts at year/month and covers `months` of them. */
  var PIN_MONTHS_MAX = 12;

  function monthIndex(year, month) { return (parseInt(year, 10) * 12) + (parseInt(month, 10) - 1); }

  function pinSpan(pin) {
    var start = monthIndex(pin.year, pin.month);
    var months = Math.max(1, Math.min(PIN_MONTHS_MAX, parseInt(pin.months, 10) || 1));
    return { start: start, end: start + months - 1, months: months };
  }

  function pinProduct(data, companyName, product, year, month, months) {
    var name = str(product);
    if (!name) return { ok: false, errors: ['product'] };
    var y = parseInt(year, 10), m = parseInt(month, 10);
    var span = Math.max(1, Math.min(PIN_MONTHS_MAX, parseInt(months, 10) || 1));
    if (!(y >= 2000 && y <= 2100) || !(m >= 1 && m <= 12)) return { ok: false, errors: ['period'] };
    var exists = data.pins.some(function (p) {
      return str(p.company).toLowerCase() === str(companyName).toLowerCase() &&
        str(p.product) === name && p.year === y && p.month === m;
    });
    if (exists) return { ok: false, errors: ['duplicate'] };
    var pin = {
      id: uid('pin'), company: str(companyName), product: name,
      year: y, month: m, months: span, createdAt: new Date().toISOString()
    };
    data.pins.push(pin);
    return { ok: true, pin: pin };
  }

  function removePin(data, pinId) {
    var before = data.pins.length;
    data.pins = data.pins.filter(function (p) { return p.id !== pinId; });
    return before !== data.pins.length;
  }

  /** Removes every pin for one product of one company, whatever its months. */
  function removePinsFor(data, companyName, product) {
    var before = (data.pins || []).length;
    data.pins = (data.pins || []).filter(function (p) {
      return !(str(p.company).toLowerCase() === str(companyName).toLowerCase() && str(p.product) === str(product));
    });
    return before - data.pins.length;
  }

  function pinsForMonth(data, year, month) {
    var idx = monthIndex(year, month);
    return (data.pins || []).filter(function (p) {
      var s = pinSpan(p);
      return idx >= s.start && idx <= s.end;
    }).sort(function (a, b) { return str(a.company).localeCompare(str(b.company)); });
  }

  /** How many months into its run a pin is for the given month (1-based). */
  function pinMonthNumber(pin, year, month) {
    return monthIndex(year, month) - pinSpan(pin).start + 1;
  }

  function monthsWithPins(data) {
    var seen = {}, out = [];
    (data.pins || []).forEach(function (p) {
      var s = pinSpan(p);
      for (var i = s.start; i <= s.end; i++) {
        if (seen[i]) continue;
        seen[i] = 1;
        out.push(i);
      }
    });
    return out.map(function (i) {
      return Math.floor(i / 12) * 100 + ((i % 12) + 1);
    }).sort(function (a, b) { return b - a; });
  }

  function formatDMY(iso) {
    var day = isoDay(iso);
    if (!day) return str(iso);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    return m[3] + '/' + m[2] + '/' + m[1];
  }

  /** Accepts 25/12/2026, 25-12-2026, 25.12.2026 or an ISO date; returns ISO or null. */
  /** The calendar day a stored date means, whatever shape it was saved in.
      A backup from an older build can carry "2026-12-25T00:00:00.000Z", or a date
      typed as 25/12/2026 or with Arabic digits. Everything ends up as YYYY-MM-DD,
      and a leading date is taken as written so no timezone can shift the day. */
  function isoDay(v) {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number' || v instanceof Date) {
      var dt0 = new Date(v);
      if (isNaN(dt0.getTime())) return '';
      return dt0.getFullYear() + '-' + String(dt0.getMonth() + 1).padStart(2, '0') + '-' +
        String(dt0.getDate()).padStart(2, '0');
    }
    var s = digits(str(v)).trim();
    var lead = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
    if (lead) {
      var y0 = parseInt(lead[1], 10), m0 = parseInt(lead[2], 10), d0 = parseInt(lead[3], 10);
      if (m0 >= 1 && m0 <= 12 && d0 >= 1 && d0 <= 31) {
        return y0 + '-' + String(m0).padStart(2, '0') + '-' + String(d0).padStart(2, '0');
      }
      return '';
    }
    var ymd = /^(\d{4})[\/](\d{1,2})[\/](\d{1,2})$/.exec(s);
    if (ymd) {
      var y2 = parseInt(ymd[1], 10), m2 = parseInt(ymd[2], 10), d2 = parseInt(ymd[3], 10);
      if (m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) {
        return y2 + '-' + String(m2).padStart(2, '0') + '-' + String(d2).padStart(2, '0');
      }
      return '';
    }
    var dmy = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
    if (dmy) {
      var d1 = parseInt(dmy[1], 10), m1 = parseInt(dmy[2], 10), y1 = parseInt(dmy[3], 10);
      if (m1 >= 1 && m1 <= 12 && d1 >= 1 && d1 <= 31 && y1 >= 1900 && y1 <= 2100) {
        return y1 + '-' + String(m1).padStart(2, '0') + '-' + String(d1).padStart(2, '0');
      }
      return '';
    }
    var parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return parsed.getFullYear() + '-' + String(parsed.getMonth() + 1).padStart(2, '0') + '-' +
        String(parsed.getDate()).padStart(2, '0');
    }
    return '';
  }

  function parseDateInput(v) {
    var s = digits(str(v)).trim();
    var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (iso) s = iso[3] + '/' + iso[2] + '/' + iso[1];
    var m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
    if (!m) return null;
    var d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
    if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31) || y < 1900 || y > 2100) return null;
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function formatMoney(n) {
    var v = Math.round(num(n) * 100) / 100;
    var parts = String(v).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function migrate(state) {
    if (!state || typeof state !== 'object') return createState();
    var s = createState();
    s.version = STATE_VERSION;
    s.profiles = Array.isArray(state.profiles) ? state.profiles : [];
    s.activeProfileId = state.activeProfileId || (s.profiles[0] ? s.profiles[0].id : null);
    s.data = state.data && typeof state.data === 'object' ? state.data : {};
    s.sync = (state.sync && typeof state.sync === 'object') ? state.sync : null;
    s.profiles.forEach(function (p) {
      var d = s.data[p.id] || emptyUserData();
      var rawInvitations = Array.isArray(d.invitations) ? d.invitations : [];
      d.invitations = rawInvitations.map(normalizeInvitation);
      /* A load may never lose a record: anything the normaliser refused is kept as it was. */
      if (d.invitations.length < rawInvitations.length) {
        var kept = {};
        d.invitations.forEach(function (x) { kept[x.id] = 1; });
        rawInvitations.forEach(function (x) {
          if (x && x.id && !kept[x.id]) { d.invitations.push(x); kept[x.id] = 1; }
        });
      }
      d.trash = Array.isArray(d.trash) ? d.trash : [];
      d.future = Array.isArray(d.future) ? d.future.map(normalizeFuture) : [];
      d.companies = Array.isArray(d.companies) ? d.companies : [];
      d.pins = Array.isArray(d.pins) ? d.pins.map(function (p) {
        var months = Math.max(1, Math.min(PIN_MONTHS_MAX, parseInt(p.months, 10) || 1));
        return {
          id: str(p.id) || uid('pin'),
          company: str(p.company),
          product: str(p.product),
          year: parseInt(p.year, 10) || 0,
          month: parseInt(p.month, 10) || 0,
          months: months,
          createdAt: p.createdAt || new Date().toISOString()
        };
      }) : [];
      d.settings = d.settings || {};
      /* the Companies tab order he set by hand; a file written before 1.33 has
         none, and an empty list simply means "today's automatic order" */
      d.companyOrder = Array.isArray(d.companyOrder)
        ? d.companyOrder.map(str).filter(function (x) { return x && x.length > 0; })
        : [];
      s.data[p.id] = d;
    });
    return s;
  }

  function importState(json) {
    var parsed = typeof json === 'string' ? JSON.parse(json) : json;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.profiles)) {
      throw new Error('bad_backup');
    }
    return migrate(parsed);
  }

  function backupPayload(state) {
    var d = userData(state);
    var profile = null;
    state.profiles.forEach(function (p) { if (p.id === state.activeProfileId) profile = p; });
    return {
      app: 'pharma-invitations',
      version: STATE_VERSION,
      exportedAt: new Date().toISOString(),
      profile: profile ? { name: profile.name, email: profile.email } : null,
      invitations: d.invitations,
      future: d.future || [],
      companies: d.companies,
      pins: d.pins,
      /* the monthly honor list travels with the copy: the master list and every
         month he has, so a restore brings back closed months exactly as they were */
      monthlyMaster: d.monthlyMaster || [],
      monthly: d.monthly || [],
      companyOrder: d.companyOrder || []
    };
  }

  function restoreBackupInto(state, payload) {
    if (!payload || payload.app !== 'pharma-invitations' || !Array.isArray(payload.invitations)) {
      throw new Error('bad_backup');
    }
    var d = userData(state);
    d.invitations = payload.invitations.map(normalizeInvitation);
    d.future = Array.isArray(payload.future) ? payload.future.map(normalizeFuture) : [];
    d.companies = Array.isArray(payload.companies) ? payload.companies.slice() : [];
    d.pins = Array.isArray(payload.pins) ? payload.pins.slice() : [];
    if (Array.isArray(payload.monthlyMaster)) d.monthlyMaster = payload.monthlyMaster.slice();
    if (Array.isArray(payload.monthly)) d.monthly = payload.monthly.slice();
    d.companyOrder = Array.isArray(payload.companyOrder)
      ? payload.companyOrder.map(str).filter(function (x) { return x && x.length > 0; })
      : [];
    return d;
  }

  return {
    isoDay: isoDay,
    STATE_VERSION: STATE_VERSION,
    MAX_YEARS: MAX_YEARS,
    uid: uid,
    todayISO: todayISO,
    num: num,
    str: str,
    clampRating: clampRating,
    createState: createState,
    emptyUserData: emptyUserData,
    addProfile: addProfile,
    userData: userData,
    addInvitation: addInvitation,
    updateInvitation: updateInvitation,
    deleteInvitation: deleteInvitation,
    validateInvitation: validateInvitation,
    findCompany: findCompany,
    saveCompany: saveCompany,
    companyProducts: companyProducts,
    allProducts: allProducts,
    groupLabel: groupLabel,
    searchAll: searchAll,
    SPONSOR_FREQ: SPONSOR_FREQ,
    SPONSOR_CATS: SPONSOR_CATS,
    sponsorshipsOf: sponsorshipsOf,
    sponsorshipTotals: sponsorshipTotals,
    addSponsorCash: addSponsorCash,
    updateSponsorCash: updateSponsorCash,
    removeSponsorCash: removeSponsorCash,
    addSponsorItem: addSponsorItem,
    updateSponsorItem: updateSponsorItem,
    removeSponsorItem: removeSponsorItem,
    companyTotals: companyTotals,
    digits: digits,
    repList: repList,
    promoList: promoList,
    searchInvitations: searchInvitations,
    sortByDateDesc: sortByDateDesc,
    companiesSummary: companiesSummary,
    dashboard: dashboard,
    pinProduct: pinProduct,
    removePinsFor: removePinsFor,
    removePin: removePin,
    pinsForMonth: pinsForMonth,
    pinSpan: pinSpan,
    pinMonthNumber: pinMonthNumber,
    PIN_MONTHS_MAX: PIN_MONTHS_MAX,
    monthsWithPins: monthsWithPins,
    formatMoney: formatMoney,
    formatDMY: formatDMY,
    parseDateInput: parseDateInput,
    companiesByLatest: companiesByLatest,
    FUTURE_STATUS: FUTURE_STATUS,
    addFuture: addFuture,
    updateFuture: updateFuture,
    setFutureStatus: setFutureStatus,
    deleteFuture: deleteFuture,
    futureSorted: futureSorted,
    futureSummary: futureSummary,
    migrate: migrate,
    importState: importState,
    companiesInOrder: companiesInOrder,
    moveCompany: moveCompany,
    renameInCompanyOrder: renameInCompanyOrder,
    backupPayload: backupPayload,
    restoreBackupInto: restoreBackupInto,
    restoreFromTrash: restoreFromTrash,
    mergeStates: mergeStates
  };
});
