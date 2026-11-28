/* google.js: Google sign-in (Google Identity Services token flow) and authorized fetch.
   The access token lasts about an hour. It is kept on this device until then, so reopening the
   page doesn't ask again; after that, a tap on "Reconnect" gets a new one. */
(function (root) {
  "use strict";
  var CLIENT_ID = "910124390771-pmj0h31j5nrh5a77n7lpstc6cd7e43ap.apps.googleusercontent.com";
  // everything LV needs, asked once (the calendar scope is used from milestone 4)
  var SCOPES = "openid email https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar.events";
  var KEY = "lv-google";
  var tokenClient = null, waiting = null, saved = load();

  function load() { try { var v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.t ? v : null; } catch (e) { return null; } }
  function save(v) { saved = v; try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) {} }
  function valid() { return !!(saved && saved.t && saved.exp > Date.now() + 60000); }

  function init(cb) {
    if (root.google && google.accounts && google.accounts.oauth2) {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID, scope: SCOPES,
        callback: function (resp) {
          var w = waiting; waiting = null;
          if (resp.error) { if (w) w.reject(new Error(resp.error_description || resp.error)); return; }
          var prev = saved && saved.email;
          save({ t: resp.access_token, exp: Date.now() + (+resp.expires_in || 3600) * 1000, email: prev || null });
          if (w) w.resolve();
        },
        error_callback: function (e) { var w = waiting; waiting = null; if (w) w.reject(new Error((e && (e.message || e.type)) || "sign-in closed")); }
      });
      cb();
    } else setTimeout(function () { init(cb); }, 150);
  }
  // must be called from a tap (it opens Google's window)
  function signIn() {
    return new Promise(function (res, rej) {
      if (!tokenClient) { rej(new Error("Google sign-in is still loading. Try again in a second.")); return; }
      waiting = { resolve: res, reject: rej };
      var o = { prompt: "" }; if (saved && saved.email) o.hint = saved.email;
      tokenClient.requestAccessToken(o);
    }).then(function () {
      return api("https://www.googleapis.com/oauth2/v3/userinfo").then(function (me) { saved.email = String(me.email || "").toLowerCase(); save(saved); return saved.email; });
    });
  }
  function api(url, init) {
    if (!valid()) { var e0 = new Error("signed out"); e0.code = 401; return Promise.reject(e0); }
    init = init || {};
    init.headers = Object.assign({ Authorization: "Bearer " + saved.t }, init.headers || {});
    return fetch(url, init).then(function (r) {
      return r.text().then(function (txt) {
        var j = null; try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = { raw: txt }; }
        if (!r.ok) {
          if (r.status === 401) save(Object.assign({}, saved, { t: null, exp: 0 }));
          var err = new Error((j && j.error && j.error.message) || ("HTTP " + r.status)); err.code = r.status; throw err;
        }
        return j;
      });
    });
  }
  function signOut() {
    if (saved && saved.t && root.google && google.accounts) try { google.accounts.oauth2.revoke(saved.t, function () {}); } catch (e) {}
    save(null);
  }
  root.Google = { init: init, signIn: signIn, api: api, valid: valid, email: function () { return saved && saved.email; }, signOut: signOut };
})(this);
