/* Firebase link: email/password sign-in and Firestore over the REST API, no SDK.
   Each row the app already builds for Supabase is stored as one Firestore document
   holding its JSON, so the merge logic (SB.mergeAll) works on both engines with no
   second code path. Nothing here is used until FB_CONFIG is filled in. */
(function (global) {
  'use strict';

  var CFG = global.FB_CONFIG || {};
  var ROOT = 'apps/pharma';          /* the three apps share one project */
  var COLLECTIONS = ['companies', 'invitations', 'products', 'reps', 'sponsorships', 'upcoming', 'photos'];

  function configured() {
    return !!(CFG.apiKey && CFG.projectId);
  }

  function api(path) {
    return 'https://identitytoolkit.googleapis.com/v1/' + path + '?key=' + encodeURIComponent(CFG.apiKey);
  }

  function firestore(path) {
    return 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CFG.projectId) +
      '/databases/(default)/documents/' + path;
  }

  function postJson(url, body, token) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
          if (!res.ok) {
            var msg = (data && data.error && (data.error.message || data.error)) || ('http_' + res.status);
            var err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
            err.code = res.status;
            throw err;
          }
          return data;
        });
      });
  }

  function authError(data) {
    var e = new Error((data && data.error && data.error.message) || 'auth_failed');
    e.code = (data && data.error && data.error.code) || 0;
    return e;
  }

  /* ---------------- auth ---------------- */

  function fromAuth(data, email) {
    return {
      accessToken: data.idToken,
      refreshToken: data.refreshToken,
      userId: data.localId || data.userId,
      email: data.email || email || '',
      expiresAt: Date.now() + (Number(data.expiresIn || 3600) - 60) * 1000
    };
  }

  function signUp(email, password) {
    return postJson(api('accounts:signUp'), { email: email, password: password, returnSecureToken: true })
      .then(function (d) { return fromAuth(d, email); });
  }

  function signIn(email, password) {
    return postJson(api('accounts:signInWithPassword'), { email: email, password: password, returnSecureToken: true })
      .then(function (d) { return fromAuth(d, email); });
  }

  function refresh(refreshToken) {
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(CFG.apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refreshToken)
    }).then(function (res) {
      return res.text().then(function (text) {
        var d = null;
        try { d = text ? JSON.parse(text) : null; } catch (e) { d = null; }
        if (!res.ok || !d || !d.id_token) throw new Error((d && d.error && d.error.message) || 'refresh_failed');
        return {
          accessToken: d.id_token,
          refreshToken: d.refresh_token || refreshToken,
          userId: d.user_id,
          expiresAt: Date.now() + (Number(d.expires_in || 3600) - 60) * 1000
        };
      });
    });
  }

  function sessionFrom(res) { return res && res.accessToken ? res : null; }

  /* ---------------- Firestore documents ---------------- */

  function docPath(uid, collection, id) {
    return ROOT + '/users/' + uid + '/' + collection + '/' + id;
  }

  function toDoc(row) {
    return { fields: { json: { stringValue: JSON.stringify(row) } } };
  }

  function fromDoc(doc) {
    var f = doc && doc.fields && doc.fields.json;
    if (!f || typeof f.stringValue !== 'string') return null;
    try { return JSON.parse(f.stringValue); } catch (e) { return null; }
  }

  function idOf(doc) {
    var name = String((doc && doc.name) || '');
    var parts = name.split('/');
    return parts[parts.length - 1];
  }

  function listCollection(uid, collection, token) {
    return fetch(firestore(ROOT + '/users/' + uid + '/' + collection) + '?pageSize=300', {
      headers: { Authorization: 'Bearer ' + token }
    }).then(function (res) {
      if (res.status === 404) return { documents: [] };     /* empty collection */
      return res.text().then(function (text) {
        var d = null;
        try { d = text ? JSON.parse(text) : null; } catch (e) { d = null; }
        if (!res.ok) {
          var err = new Error('firestore_' + res.status + ': ' + String(text).slice(0, 160));
          err.code = res.status;
          throw err;
        }
        return d || { documents: [] };
      });
    });
  }

  /** Every row of this user, in the same shape the Supabase merge already expects. */
  function pullAll(uid, token) {
    var out = {};
    return Promise.all(COLLECTIONS.map(function (c) {
      return listCollection(uid, c, token).then(function (d) {
        out[c] = (d.documents || []).map(fromDoc).filter(Boolean);
      });
    })).then(function () { return out; });
  }

  /** Writes rows as documents; 500 per commit, which is far more than he will ever have. */
  function pushRows(uid, rows, token) {
    var writes = [];
    var seen = {};                    /* one document may appear once in a commit */
    COLLECTIONS.forEach(function (c) {
      var list = (global.SB && global.SB.dedupeRows) ? global.SB.dedupeRows(rows[c] || []) : (rows[c] || []);
      list.forEach(function (row) {
        if (!row || !row.id) return;
        if (seen[c + '|' + row.id]) return;
        seen[c + '|' + row.id] = 1;
        writes.push({
          update: {
            name: 'projects/' + CFG.projectId + '/databases/(default)/documents/' +
              docPath(uid, c, String(row.id)),
            fields: toDoc(row).fields
          }
        });
      });
    });
    if (!writes.length) return Promise.resolve(0);
    var sent = 0;
    var chain = Promise.resolve();
    for (var i = 0; i < writes.length; i += 400) {
      (function (chunk) {
        chain = chain.then(function () {
          return postJson(firestore(':commit'), { writes: chunk }, token).then(function () {
            sent += chunk.length;
          });
        });
      })(writes.slice(i, i + 400));
    }
    return chain.then(function () { return sent; });
  }

  /** The same contract SB.sync answers, so app.js can call either engine. */
  function sync(state, token) {
    var SB = global.SB;
    var uid = state && state.sync && state.sync.userId;
    /* Read first, then write: the merge is what decides which side is newer, and a
       blind write first would throw the older version away before it could be kept. */
    return pullAll(uid, token).then(function (remote) {
      var merged = SB.mergeAll(state, remote);
      var rows = SB.planPush(state, { photos: true });
      return pushRows(uid, rows, token).then(function () {
        var pushed = {};
        Object.keys(rows).forEach(function (k) { pushed[k] = (rows[k] || []).length; });
        return { pushed: pushed, added: merged.added, updated: merged.updated };
      });
    });
  }

  /** Writes one document as a JSON blob - the shape the app's other rows use. */
  function setDoc(collection, id, row, token) {
    var body = JSON.stringify(toDoc(row));
    return fetch(firestore(docPath(uidOfDoc(), collection, id)), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var e = new Error('firestore_' + res.status + ': ' + String(t).slice(0, 160));
          e.code = res.status;
          throw e;
        });
      }
      return true;
    });
  }

  /** Deletes documents by id, 400 per commit. Used only by the one-time reset,
      and only ever on the collection it is given. */
  function deleteDocs(uid, collection, ids, token) {
    var list = (ids || []).filter(Boolean);
    if (!list.length) return Promise.resolve(0);
    var writes = list.map(function (id) {
      return { delete: 'projects/' + CFG.projectId + '/databases/(default)/documents/' + docPath(uid, collection, String(id)) };
    });
    var sent = 0;
    var chain = Promise.resolve();
    for (var i = 0; i < writes.length; i += 400) {
      (function (chunk) {
        chain = chain.then(function () {
          return postJson(firestore(':commit'), { writes: chunk }, token).then(function () {
            sent += chunk.length;
          });
        });
      })(writes.slice(i, i + 400));
    }
    return chain.then(function () { return sent; });
  }

  /* the user the current write belongs to, set by the caller before setDoc */
  var currentUid = '';
  function uidOfDoc() { return currentUid; }
  function useUser(uid) { currentUid = uid || currentUid; return currentUid; }

  global.FB = {
    CFG: CFG,
    configured: configured,
    setDoc: setDoc,
    useUser: useUser,
    listCollection: listCollection,
    fromDoc: fromDoc,
    idOf: idOf,
    signUp: signUp,
    signIn: signIn,
    refresh: refresh,
    sessionFrom: sessionFrom,
    pullAll: pullAll,
    pushRows: pushRows,
    deleteDocs: deleteDocs,
    sync: sync,
    collections: COLLECTIONS,
    docPath: docPath
  };
})(window);
