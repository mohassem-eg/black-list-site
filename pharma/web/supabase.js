/* Supabase link: session, sync planning and the merge back into the local state.
   The project URL and the publishable key are public by design; row level security
   is what keeps each account to its own rows. */
(function (global) {
  'use strict';

  var CFG = {
    url: 'https://hzmnhwqzavsawcnibrdn.supabase.co',
    key: 'sb_publishable_GhNh4C2NPDxgSK_Y-VRzrg_Cdclp3ho',
    bucket: 'product-photos'
  };

  function base() { return CFG.url.replace(/\/+$/, ''); }

  function headers(token, extra) {
    var h = {
      apikey: CFG.key,
      Authorization: 'Bearer ' + (token || CFG.key),
      'Content-Type': 'application/json'
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function call(path, opts) {
    opts = opts || {};
    return fetch(base() + path, {
      method: opts.method || 'GET',
      headers: headers(opts.token, opts.headers),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (!res.ok) {
          var msg = (data && (data.msg || data.message || data.error_description || data.error)) || ('HTTP ' + res.status);
          var err = new Error(String(msg));
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------------- auth ---------------- */

  function signUp(email, password) {
    return call('/auth/v1/signup', { method: 'POST', body: { email: email, password: password } });
  }
  function signIn(email, password) {
    return call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: email, password: password } });
  }
  function refresh(refreshToken) {
    return call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refreshToken } });
  }
  function sessionFrom(res) {
    if (!res || !res.access_token) return null;
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token || '',
      userId: (res.user && res.user.id) || '',
      email: (res.user && res.user.email) || '',
      expiresAt: Date.now() + ((res.expires_in || 3600) * 1000) - 60000
    };
  }

  /* ---------------- rows out of the local state ---------------- */

  function uidOf(state) { return (state && state.sync && state.sync.userId) || ''; }

  function iso(v) { return v ? new Date(v).toISOString() : new Date().toISOString(); }

  /* ---------------- stable server ids ----------------
     The server columns are uuid; the ids on the phone are short strings
     ("inv-mf3k2-a8b9c1"). Every row id goes through a deterministic hash, so the
     same record always lands on the same server row: a retry updates it instead
     of adding a duplicate, and the merge can find it again. */
  function hex8(n) { return ('00000000' + (n >>> 0).toString(16)).slice(-8); }

  function uuidFor(seed) {
    var s = String(seed || '');
    var h1 = 0x811c9dc5, h2 = 0x9e3779b9, h3 = 0x85ebca6b, h4 = 0xc2b2ae35;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
      h3 = Math.imul(h3 + c, 3266489917) >>> 0;
      h4 = Math.imul(h4 ^ (c + i), 668265263) >>> 0;
    }
    var h = hex8(h1) + hex8(h2) + hex8(h3) + hex8(h4);
    h = h.slice(0, 12) + '8' + h.slice(13, 16) + '8' + h.slice(17);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' +
           h.slice(16, 20) + '-' + h.slice(20);
  }

  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /** The server row id for one local record. Same arguments, same uuid, always.
      A record that came down from the server already carries its own uuid, and
      that id is kept: hashing it again would make the same row land on a second
      document every time it is pulled and pushed back. */
  function remoteId(kind, userId, local) {
    var s = String(local === undefined ? '' : local);
    if (UUID_RE.test(s)) return s;
    return uuidFor(userId + '|' + kind + '|' + s);
  }

  function companyUuid(userId, name) { return remoteId('co', userId, String(name || '').trim().toLowerCase()); }

  function dateOnly(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null; }

  /** One company row per distinct name he has used. */
  function companyRows(userId, d) {
    var seen = {}, order = [];
    var add = function (v) {
      var name = String(v || '').trim();
      if (!name) return;
      var key = name.toLowerCase();
      if (seen[key]) return;
      seen[key] = name;
      order.push(name);
    };
    (d.invitations || []).forEach(function (inv) { add(inv.company); });
    (d.companies || []).forEach(function (c) { add(c.name); });
    /* the position he set by hand on the Companies tab; anything he has not placed
       goes after the placed ones, in the order this list already has */
    var placed = {};
    (d.companyOrder || []).forEach(function (n, i) {
      var name = String(n || '').trim();
      if (name && placed[name.toLowerCase()] === undefined) placed[name.toLowerCase()] = i;
    });
    return order.map(function (name, i) {
      var at = placed[name.toLowerCase()];
      return {
        id: companyUuid(userId, name),
        user_id: userId,
        name: name,
        sort_order: at === undefined ? 100000 + i : at
      };
    });
  }

  /** The exact rows that go up, built from what is on the phone. Pure. */
  /** Keeps the version that lost a conflict, newest first, so nothing is lost. */
  function keepConflict(state, table, label, oldRec, at) {
    var d = (state.data && state.data[state.activeProfileId]) || null;
    if (!d || !oldRec) return;
    d.conflicts = Array.isArray(d.conflicts) ? d.conflicts : [];
    var copy = {};
    Object.keys(oldRec).forEach(function (k) {
      if (k === 'productPhotos' || k === 'photo') return;   /* the photos stay where they are */
      copy[k] = oldRec[k];
    });
    d.conflicts.unshift({ table: table, company: String(label || ''), at: at || new Date().toISOString(), old: copy });
    if (d.conflicts.length > 30) d.conflicts.length = 30;
  }

  function planPush(state, opts) {
    /* opts.uid lets the caller build the rows for a session the phone is not on
       yet (the move to Firebase), and lets it count the rows with a throwaway
       seed: without a uid the plan comes back empty, which once made an empty
       plan look like an empty phone. */
    var userId = (opts && opts.uid !== undefined && opts.uid !== null) ? String(opts.uid) : uidOf(state);
    var pid = state.activeProfileId;
    var d = (state.data && state.data[pid]) || {};
    var out = { companies: [], invitations: [], products: [], reps: [], sponsorships: [], upcoming: [], photos: [] };
    if (!userId) return out;

    (d.invitations || []).forEach(function (inv) {
      var cname = String(inv.company || '').trim();
      out.invitations.push({
        id: remoteId('inv', userId, inv.id),
        user_id: userId,
        company_id: cname ? companyUuid(userId, cname) : null,
        company_text: cname,
        main_product: inv.mainProduct || '',
        other_products: inv.otherProducts || '',
        top_product: inv.topProduct || '',
        invite_date: dateOnly(inv.date),
        location: inv.location || '',
        cost: Number(inv.cost) || 0,
        notes: inv.notes || '',
        rating: inv.rating || null,
        client_updated_at: iso(inv.updatedAt || inv.createdAt),
        deleted_at: inv.deletedAt ? iso(inv.deletedAt) : null
      });
      var photos = inv.productPhotos || {};
      var names = [];
      if (inv.mainProduct) names.push({ name: inv.mainProduct, role: 'main' });
      String(inv.otherProducts || '').split(/[،,]/).forEach(function (n) {
        n = n.trim();
        if (n) names.push({ name: n, role: 'other' });
      });
      (inv.promoProducts || []).forEach(function (p) {
        var name = typeof p === 'string' ? p : (p && p.name) || '';
        if (name) names.push({ name: name, role: 'promo' });
      });
      names.forEach(function (n, i) {
        out.products.push({
          id: remoteId('prod', userId, inv.id + '|' + n.name),
          user_id: userId,
          invitation_id: remoteId('inv', userId, inv.id),
          name: n.name,
          role: n.role,
          photo_path: photos[n.name] ? (userId + '/' + inv.id + '/' + inv.id + '-' + i + '.jpg') : null,
          thumb_path: photos[n.name] ? (userId + '/' + inv.id + '/' + inv.id + '-' + i + '_thumb.jpg') : null,
          sort_order: i
        });
      });
      (inv.reps || []).forEach(function (r, i) {
        if (!r || (!r.name && !r.phone)) return;
        out.reps.push({
          id: remoteId('rep', userId, inv.id + '|' + (r.phone || r.name || '') + '|' + i),
          user_id: userId,
          invitation_id: remoteId('inv', userId, inv.id),
          name: r.name || '',
          phone: r.phone || '',
          sort_order: i
        });
      });
    });

    /* Deleted invitations go up as tombstones: without one the copy on the server
       would come straight back on the next pull. The deleted record itself stays in
       data.trash on the phone, so the older version is still there. */
    var tomb = (d.tombstones && d.tombstones.length ? d.tombstones : (d.trash || []));
    tomb.forEach(function (t) {
      if (!t || !t.id) return;
      (t.serverIds || []).forEach(function (sid) {
        if (!sid || String(sid) === String(t.id)) return;
        out.invitations.push({
          id: String(sid), user_id: userId, company_id: null, company_text: String(t.company || ''),
          main_product: '', other_products: '', top_product: '',
          invite_date: dateOnly(t.date), location: '', cost: 0, notes: '', rating: null,
          client_updated_at: iso(t.deletedAt || new Date().toISOString()),
          deleted_at: iso(t.deletedAt || new Date().toISOString())
        });
      });
      out.invitations.push({
        id: remoteId('inv', userId, t.id),
        user_id: userId,
        company_id: null,
        company_text: String(t.company || ''),
        main_product: '', other_products: '', top_product: '',
        invite_date: dateOnly(t.date), location: '', cost: 0, notes: '', rating: null,
        client_updated_at: iso(t.deletedAt || t.updatedAt || t.createdAt),
        deleted_at: iso(t.deletedAt || new Date().toISOString())
      });
    });

    /* Photos ride as their own rows when the engine can take them (Firebase), so a
       photo taken with no signal is stored on the phone and uploads later. */
    if (opts && opts.photos) {
      (d.invitations || []).forEach(function (inv) {
        var photos = inv.productPhotos || {};
        Object.keys(photos).forEach(function (name) {
          var data = String(photos[name] || '').replace(/^data:[^,]*,/, '');
          if (!data || !name) return;
          out.photos.push({
            id: remoteId('photo', userId, inv.id + '|' + name),
            user_id: userId,
            invitation_id: remoteId('inv', userId, inv.id),
            product: name,
            data: data,
            client_updated_at: iso(inv.updatedAt || inv.createdAt),
            deleted_at: null
          });
        });
      });
      (d.photoTombstones || []).forEach(function (t) {
        if (!t || !t.invitation || !t.product) return;
        out.photos.push({
          id: remoteId('photo', userId, t.invitation + '|' + t.product),
          user_id: userId,
          invitation_id: remoteId('inv', userId, t.invitation),
          product: t.product,
          data: '',
          client_updated_at: iso(t.at),
          deleted_at: iso(t.at)
        });
      });
    }

    (d.companies || []).forEach(function (c) {
      var name = String(c.name || '').trim();
      if (!name) return;
      (c.sponsorships || c.sponsors || []).forEach(function (s, i) {
        if (!s) return;
        out.sponsorships.push({
          id: s.id && UUID_RE.test(s.id) ? s.id : remoteId('spon', userId, name + '|' + (s.id || i)),
          user_id: userId,
          company_id: companyUuid(userId, name),
          company_text: name,
          kind: s.kind === 'item' ? 'item' : 'cash',
          amount: Number(s.amount || s.price) || 0,
          frequency: s.frequency || '',
          item_name: s.name || '',
          category: s.category || '',
          note: s.note || '',
          client_updated_at: iso(s.updatedAt),
          deleted_at: s.deletedAt ? iso(s.deletedAt) : null
        });
      });
    });

    out.companies = companyRows(userId, d);

    (d.future || []).forEach(function (f) {
      out.upcoming.push({
        id: remoteId('fut', userId, f.id),
        user_id: userId,
        company_text: f.company || '',
        due_date: dateOnly(f.date),
        location: f.location || '',
        packaging: f.packaging || '',
        notes: f.notes || '',
        status: f.status || 'pending',
        client_updated_at: iso(f.updatedAt || f.createdAt),
        deleted_at: f.deletedAt ? iso(f.deletedAt) : null
      });
    });

    return out;
  }

  /* ---------------- rows back into the local state ---------------- */

  /** Pulled rows are added to what is on the phone; nothing local is ever removed. */
  /** What makes two invitations the same visit, whatever their ids are. */
  function contentKey(rec) {
    var f = function (v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); };
    return [f(rec.company || rec.company_text), f(rec.date || rec.invite_date), f(rec.mainProduct || rec.main_product),
      f(rec.otherProducts || rec.other_products), String(Number(rec.cost) || 0), f(rec.location)].join('|');
  }

  /** A row the phone has already deleted, by id or by content. */
  function byTombstone(state, row) {
    var d = (state.data && state.data[state.activeProfileId]) || null;
    if (!d) return null;
    var list = (d.tombstones && d.tombstones.length) ? d.tombstones : (d.trash || []);
    var key = contentKey(row);
    var hit = null;
    list.forEach(function (t) {
      if (!t) return;
      if (String(t.id) === String(row.id) || (Array.isArray(t.serverIds) && t.serverIds.indexOf(row.id) >= 0)) hit = t;
    });
    if (hit) return hit;
    list.forEach(function (t) {
      if (!hit && t && contentKey(t) === key) hit = t;
    });
    return hit;
  }

  function byContent(state, row) {
    var d = (state.data && state.data[state.activeProfileId]) || null;
    if (!d) return null;
    var key = contentKey(row);
    var hit = null;
    (d.invitations || []).forEach(function (inv) {
      if (!hit && contentKey(inv) === key) hit = inv;
    });
    return hit;
  }

  /** True when the two copies say different things, so the loser is worth keeping. */
  function rowDiffers(local, row) {
    return String(local.company || '') !== String(row.company_text || '') ||
      String(local.mainProduct || '') !== String(row.main_product || '') ||
      String(local.date || '') !== String(row.invite_date || '') ||
      String(local.notes || '') !== String(row.notes || '') ||
      String(local.location || '') !== String(row.location || '') ||
      (Number(local.cost) || 0) !== (Number(row.cost) || 0);
  }

  function mergeRemote(state, remote) {
    var pid = state.activeProfileId;
    var d = (state.data && state.data[pid]) || null;
    if (!d) return { added: 0, updated: 0 };
    var byId = {};
    var uid = uidOf(state);
    (d.invitations || []).forEach(function (inv) {
      byId[inv.id] = inv;
      byId[remoteId('inv', uid, inv.id)] = inv;   /* the id the server knows it by */
    });
    var added = 0, updated = 0;
    (remote.invitations || []).forEach(function (row) {
      if (row.deleted_at) return;              /* a tombstone never comes back */
      var local = byId[row.id];
      var remoteWhen = Date.parse(row.client_updated_at || '') || 0;
      if (!local) {
        /* A deleted invitation must never come back. The pull runs before the push,
           so at the moment of a delete the server still holds the row; without this
           the merge re-creates it and the next push writes it again as new. The
           tombstone wins, and the row's id is added to it so the next push deletes
           it on the server too. */
        var dead = byTombstone(state, row);
        if (dead) {
          dead.serverIds = Array.isArray(dead.serverIds) ? dead.serverIds : [];
          if (dead.serverIds.indexOf(row.id) < 0) dead.serverIds.push(row.id);
          return;
        }
        /* The same invitation can reach the server under a second id (a different
           id seed, or a retry after a refused batch). Matching the content and
           skipping the add is what stops one visit turning into three cards. The
           second server id is remembered so a cleanup can tombstone it later. */
        var twin = byContent(state, row);
        if (twin) {
          twin.serverIds = Array.isArray(twin.serverIds) ? twin.serverIds : [];
          if (twin.serverIds.indexOf(row.id) < 0) twin.serverIds.push(row.id);
          return;
        }
        d.invitations.push({
          id: row.id,
          company: row.company_text || '',
          mainProduct: row.main_product || '',
          otherProducts: row.other_products || '',
          topProduct: row.top_product || '',
          date: row.invite_date || '',
          location: row.location || '',
          cost: Number(row.cost) || 0,
          notes: row.notes || '',
          rating: row.rating || null,
          reps: [],
          promoProducts: [],
          productPhotos: {},
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.client_updated_at || new Date().toISOString()
        });
        added++;
        return;
      }
      var localWhen = Date.parse(local.updatedAt || local.createdAt || '') || 0;
      var lastSync2 = Date.parse((state.sync && state.sync.lastSyncAt) || '') || 0;
      if (remoteWhen && localWhen && remoteWhen < localWhen && localWhen > lastSync2 && rowDiffers(local, row)) {
        /* the copy on the server is the older one: it loses, and it is kept here */
        keepConflict(state, 'invitations', row.company_text, {
          company: row.company_text || '', mainProduct: row.main_product || '',
          otherProducts: row.other_products || '', topProduct: row.top_product || '',
          date: row.invite_date || '', location: row.location || '',
          cost: Number(row.cost) || 0, notes: row.notes || '', rating: row.rating || null,
          updatedAt: row.client_updated_at || ''
        }, row.client_updated_at);
      }
      if (remoteWhen > localWhen) {
        /* both sides changed: the newer one wins, the one on the phone is kept */
        var lastSync = Date.parse((state.sync && state.sync.lastSyncAt) || '') || 0;
        if (localWhen > lastSync) keepConflict(state, 'invitations', local.company, local, local.updatedAt);
        local.company = row.company_text || local.company;
        local.mainProduct = row.main_product || local.mainProduct;
        local.otherProducts = row.other_products || local.otherProducts;
        local.topProduct = row.top_product || local.topProduct;
        local.date = row.invite_date || local.date;
        local.location = row.location || local.location;
        local.cost = Number(row.cost) || local.cost;
        local.notes = row.notes || local.notes;
        local.rating = row.rating || local.rating;
        local.updatedAt = row.client_updated_at;
        updated++;
      }
    });
    return { added: added, updated: updated };
  }

  /* ---------------- the sync itself ---------------- */

  /* true once the server has refused companies.sort_order, so the app can show the
     one-line SQL that turns the hand-made order back on */
  var orderUnsynced = false;

  /* One statement cannot touch the same conflict key twice: Postgres answers
     "ON CONFLICT DO UPDATE command cannot affect row a second time" and the whole
     batch is refused. Rows can collide now that a row which came down from the
     server keeps its own id, so the same record can be planned twice. Keep the
     newest version of each id and send it once. */
  function dedupeRows(rows) {
    if (!rows || !rows.length) return [];
    var at = {};
    var order = [];
    rows.forEach(function (r) {
      if (!r || !r.id) return;
      var key = String(r.id);
      var when = String(r.client_updated_at || r.updated_at || r.deleted_at || '');
      if (!(key in at)) { at[key] = r; order.push(key); return; }
      var had = String(at[key].client_updated_at || at[key].updated_at || at[key].deleted_at || '');
      if (when >= had) at[key] = r;      /* the newest version of the same row wins */
    });
    return order.map(function (k) { return at[k]; });
  }

  function upsert(table, rows, token) {
    rows = dedupeRows(rows);
    if (!rows.length) return Promise.resolve(null);
    var send = function (body) {
      return call('/rest/v1/' + table + '?on_conflict=id', {
        method: 'POST',
        token: token,
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: body
      });
    };
    return send(rows).catch(function (err) {
      var msg = String((err && err.message) || '');
      /* a database created before 1.33 has no companies.sort_order: send the rows
         without the order rather than break the whole sync, and say so once */
      if (table === 'companies' && /sort_order/i.test(msg)) {
        orderUnsynced = true;
        var stripped = rows.map(function (r) {
          var c = {};
          Object.keys(r).forEach(function (k) { if (k !== 'sort_order') c[k] = r[k]; });
          return c;
        });
        return send(stripped);
      }
      err.table = table;      /* the card names the table that refused */
      throw err;
    });
  }

  function pull(table, userId, token) {
    return call('/rest/v1/' + table + '?select=*&user_id=eq.' + encodeURIComponent(userId), { token: token })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; });
  }

  /* ---------------- the pull a fresh device needs ----------------
     Signing in on a new phone has to bring the whole account down: the
     invitations with their reps, the upcoming list, and the companies with their
     sponsorships. Nothing local is ever removed; a local row that is newer wins. */

  function pullAll(userId, token) {
    var out = {};
    var tables = ['invitations', 'reps', 'upcoming', 'companies', 'sponsorships'];
    return Promise.all(tables.map(function (t) {
      return pull(t, userId, token).then(function (rows) { out[t] = rows; });
    })).then(function () { return out; });
  }

  function byRemote(map, uid, kind, localId, value) {
    map[remoteId(kind, uid, localId)] = value;
  }

  function mergeAll(state, remote) {
    var uid = uidOf(state);
    var d = (state.data && state.data[state.activeProfileId]) || null;
    if (!d) return { added: 0, updated: 0, total: 0, companies: 0, upcoming: 0 };

    /* --- invitations, with their reps attached --- */
    var repsByInv = {};
    (remote.reps || []).forEach(function (r) {
      if (r.deleted_at || !r.invitation_id) return;
      (repsByInv[r.invitation_id] = repsByInv[r.invitation_id] || []).push(r);
    });
    var before = (d.invitations || []).length;
    var invMerge = mergeRemote(state, { invitations: remote.invitations || [] });

    var byId = {};
    var byRemoteId = {};
    (d.invitations || []).forEach(function (inv) {
      byId[inv.id] = inv;
      byRemoteId[remoteId('inv', uid, inv.id)] = inv;
    });
    (remote.invitations || []).forEach(function (row) {
      var local = byRemoteId[row.id] || byId[row.id];
      if (!local || row.deleted_at) return;
      var reps = (repsByInv[row.id] || [])
        .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
        .map(function (r) { return { name: r.name || '', phone: r.phone || '' }; });
      if (reps.length && (!local.reps || !local.reps.length)) local.reps = reps;
    });

    /* --- product photos, when the engine carries them --- */
    var photosByInv = {};
    (remote.photos || []).forEach(function (row) {
      if (!row || row.deleted_at || !row.data || !row.product) return;
      (photosByInv[row.invitation_id] = photosByInv[row.invitation_id] || []).push(row);
    });
    Object.keys(photosByInv).forEach(function (invId) {
      var inv = byRemoteId[invId] || byId[invId];
      if (!inv) return;
      inv.productPhotos = inv.productPhotos || {};
      photosByInv[invId].forEach(function (row) {
        var mine = inv.productPhotos[row.product];
        var remoteWhen = Date.parse(row.client_updated_at || '') || 0;
        var localWhen = Date.parse(inv.updatedAt || inv.createdAt || '') || 0;
        if (!mine) { inv.productPhotos[row.product] = 'data:image/jpeg;base64,' + row.data; return; }
        if (remoteWhen > localWhen) {
          var lastSync = Date.parse((state.sync && state.sync.lastSyncAt) || '') || 0;
          if (localWhen > lastSync) {
            keepConflict(state, 'photos', row.product, { id: row.id, product: row.product, updatedAt: inv.updatedAt }, inv.updatedAt);
          }
          inv.productPhotos[row.product] = 'data:image/jpeg;base64,' + row.data;
        }
      });
    });

    /* --- upcoming --- */
    d.future = d.future || [];
    var futRemote = {};
    d.future.forEach(function (f) { futRemote[remoteId('fut', uid, f.id)] = f; });
    var upcomingAdded = 0;
    (remote.upcoming || []).forEach(function (row) {
      if (row.deleted_at) return;
      var local = futRemote[row.id];
      var when = Date.parse(row.client_updated_at || '') || 0;
      if (!local) {
        var fresh = {
          id: row.id,
          company: row.company_text || '',
          date: row.due_date || '',
          location: row.location || '',
          packaging: row.packaging || '',
          notes: row.notes || '',
          status: row.status || 'pending',
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.client_updated_at || new Date().toISOString()
        };
        d.future.push(fresh);
        futRemote[row.id] = fresh;
        upcomingAdded++;
        return;
      }
      var localWhen = Date.parse(local.updatedAt || local.createdAt || '') || 0;
      if (when > localWhen) {
        local.company = row.company_text || local.company;
        local.date = row.due_date || local.date;
        local.location = row.location || local.location;
        local.packaging = row.packaging || local.packaging;
        local.notes = row.notes || local.notes;
        local.status = row.status || local.status;
        local.updatedAt = row.client_updated_at;
      }
    });

    /* --- companies and their sponsorships ---
       Only filled in when this device has none: with existing local companies a
       blind merge could double an amount, and the phone's copy is the one he has
       been editing. */
    var companiesAdded = 0;
    if (!(d.companies || []).length && (remote.companies || []).length) {
      var sponsorsByCompany = {};
      (remote.sponsorships || []).forEach(function (sp) {
        if (sp.deleted_at) return;
        var key = String(sp.company_text || '').trim().toLowerCase();
        (sponsorsByCompany[key] = sponsorsByCompany[key] || []).push(sp);
      });
      var seen = {};
      (remote.companies || []).forEach(function (co) {
        if (co.deleted_at) return;
        var name = String(co.name || '').trim();
        var key = name.toLowerCase();
        if (!name || seen[key]) return;
        seen[key] = 1;
        d.companies.push({
          id: co.id,
          name: name,
          sponsorships: (sponsorsByCompany[key] || []).map(function (sp) {
            return {
              id: sp.id,
              kind: sp.kind === 'item' ? 'item' : 'cash',
              amount: Number(sp.amount) || 0,
              frequency: sp.frequency || '',
              name: sp.item_name || '',
              category: sp.category || '',
              note: sp.note || '',
              updatedAt: sp.client_updated_at || new Date().toISOString()
            };
          })
        });
        companiesAdded++;
      });
    }

    /* The Companies tab order: a device with no order of its own follows the
       account's order - but only when the account actually carries one, so a
       database without the column leaves today's automatic order alone. */
    if (!(d.companyOrder || []).length && (remote.companies || []).length) {
      var anyOrder = (remote.companies || []).some(function (co) {
        return !co.deleted_at && Number(co.sort_order) > 0;
      });
      if (anyOrder) {
        var seenOrder = {};
        d.companyOrder = (remote.companies || [])
          .filter(function (co) { return !co.deleted_at && String(co.name || '').trim(); })
          .slice()
          .sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); })
          .map(function (co) { return String(co.name).trim(); })
          .filter(function (n) {
            if (seenOrder[n]) return false;
            seenOrder[n] = 1;
            return true;
          });
      }
    }

    var total = (remote.invitations || []).length + (remote.upcoming || []).length;
    return {
      added: invMerge.added,
      updated: invMerge.updated,
      total: total,
      before: before,
      upcoming: upcomingAdded,
      companies: companiesAdded
    };
  }

  function sync(state, token) {
    var userId = uidOf(state);
    var order = ['companies', 'invitations', 'products', 'reps', 'sponsorships', 'upcoming'];
    var pushed = {};
    /* Read first: a change made on the server since the last sync is compared with
       what is on the phone before anything is written, so the newer one wins and the
       older one is kept in data.conflicts. Writing first would erase the loser. */
    return Promise.all([
      pull('invitations', userId, token),
      pull('upcoming', userId, token)
    ]).then(function (res) {
      var merged = mergeRemote(state, { invitations: res[0], upcoming: res[1] });
      var rows = planPush(state);
      var chain = Promise.resolve();
      order.forEach(function (table) {
        chain = chain.then(function () {
          return upsert(table, rows[table], token).then(function () {
            pushed[table] = rows[table].length;
          });
        });
      });
      return chain.then(function () {
        return { pushed: pushed, added: merged.added, updated: merged.updated };
      });
    });
  }

  global.SB = {
    CFG: CFG,
    pullAll: pullAll,
    mergeAll: mergeAll,
    signUp: signUp,
    signIn: signIn,
    refresh: refresh,
    sessionFrom: sessionFrom,
    planPush: planPush,
    dedupeRows: dedupeRows,
    contentKey: contentKey,
    byTombstone: byTombstone,
    mergeRemote: mergeRemote,
    sync: sync,
    orderUnsynced: function () { return orderUnsynced; }
  };
})(window);
