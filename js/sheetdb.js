/* sheetdb.js: the small database interface the two wheel engines were written against
   (doc / collection, get, set, delete, onSnapshot, orderBy, limit), kept in memory.
   The sheet sync (sync.js) fills it from the Google Sheet with put() and putCollection().
   Every write from a wheel goes to opts.onWrite(path, data or null), which returns a promise:
   in milestone 1 it always refuses, and the wheel is handed back what the sheet says. */
(function (root) {
  "use strict";
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function parent(path) { var i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i); }
  function leaf(path) { return path.slice(path.lastIndexOf("/") + 1); }
  function later(fn) { setTimeout(fn, 0); }
  var IGNORE = { ignore: true };   // onWrite returns this for a write that must not happen

  function createDb(opts) {
    opts = opts || {};
    var docs = {};        // full path -> data
    var colSubs = {};     // collection path -> [{cb, q}]
    var docSubs = {};     // doc path -> [cb]
    var seen = {};        // paths the sheet sync has filled at least once

    function colDocs(cpath, q) {
      var out = Object.keys(docs).filter(function (p) { return parent(p) === cpath; }).map(function (p) { return { id: leaf(p), d: docs[p] }; });
      if (q && q.field) out.sort(function (x, y) { var a = x.d[q.field], b = y.d[q.field]; return (a < b ? -1 : a > b ? 1 : 0) * (q.dir === "desc" ? -1 : 1); });
      if (q && q.n) out = out.slice(0, q.n);
      var snapDocs = out.map(function (x) { var v = clone(x.d); return { id: x.id, exists: true, data: function () { return clone(v); } }; });
      return { docs: snapDocs, empty: !snapDocs.length, size: snapDocs.length };
    }
    function docSnap(path) { var v = docs[path]; return { id: leaf(path), exists: v !== undefined, data: function () { return v === undefined ? undefined : clone(v); } }; }
    function emitCol(cpath) { (colSubs[cpath] || []).forEach(function (s) { var sn = colDocs(cpath, s.q); later(function () { s.cb(sn); }); }); }
    function emitDoc(path) { (docSubs[path] || []).forEach(function (cb) { var sn = docSnap(path); later(function () { cb(sn); }); }); }

    function write(path, data) {
      var w = opts.onWrite ? opts.onWrite(path, data) : Promise.resolve();
      if (w === IGNORE) {
        // not allowed here: put the sheet's version straight back and never report an error
        emitCol(parent(path)); emitDoc(path);
        return new Promise(function () {});
      }
      return Promise.resolve(w).then(function () {
        if (data == null) delete docs[path]; else docs[path] = clone(data);
        emitCol(parent(path)); emitDoc(path);
      }, function (e) {
        // refused: hand the wheel back what we have, so the screen matches the sheet again
        emitCol(parent(path)); emitDoc(path);
        throw e;
      });
    }
    function colRef(cpath, q) {
      q = q || {};
      return {
        doc: function (id) { return docRef(cpath + "/" + id); },
        orderBy: function (field, dir) { return colRef(cpath, { field: field, dir: dir || "asc", n: q.n }); },
        limit: function (n) { return colRef(cpath, { field: q.field, dir: q.dir, n: n }); },
        get: function () { return Promise.resolve(colDocs(cpath, q)); },
        onSnapshot: function (cb) {
          var s = { cb: cb, q: q };
          (colSubs[cpath] = colSubs[cpath] || []).push(s);
          if (Object.keys(docs).some(function (p) { return parent(p) === cpath; }) || opts.isLoaded(cpath)) { var sn = colDocs(cpath, q); later(function () { cb(sn); }); }
          return function () { colSubs[cpath] = colSubs[cpath].filter(function (x) { return x !== s; }); };
        }
      };
    }
    function docRef(path) {
      return {
        id: leaf(path),
        collection: function (name) { return colRef(path + "/" + name); },
        get: function () { return Promise.resolve(docSnap(path)); },
        set: function (data) { return write(path, data); },
        "delete": function () { return write(path, null); },
        onSnapshot: function (cb) {
          (docSubs[path] = docSubs[path] || []).push(cb);
          // settings go first: the wheels cache their drawing, and a drawing made before the settings arrive can keep stale shift times
          if (docs[path] !== undefined || opts.isLoaded(path)) { var sn = docSnap(path); Promise.resolve().then(function () { cb(sn); }); }
          return function () { docSubs[path] = docSubs[path].filter(function (x) { return x !== cb; }); };
        }
      };
    }
    // a listener hears the current state at once only after the sheet has been read (or in tests, always)
    if (!opts.isLoaded) opts.isLoaded = opts.waitForSheet ? function (p) { return !!seen[p]; } : function () { return true; };

    return {
      doc: docRef,
      // used by the sheet sync: replace a whole collection or one doc; listeners hear only real changes
      putCollection: function (cpath, map) {
        var changed = false;
        Object.keys(docs).forEach(function (p) { if (parent(p) === cpath && !(leaf(p) in map)) { delete docs[p]; changed = true; } });
        Object.keys(map).forEach(function (id) { var p = cpath + "/" + id; if (!same(docs[p], map[id])) { docs[p] = clone(map[id]); changed = true; } });
        if (changed || !seen[cpath]) { seen[cpath] = true; emitCol(cpath); }
      },
      put: function (path, data) {
        if (!same(docs[path], data) || !seen[path]) { seen[path] = true; if (data == null) delete docs[path]; else docs[path] = clone(data); emitDoc(path); }
      },
      _docs: docs
    };
  }
  var api = { createDb: createDb, IGNORE: IGNORE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SheetDb = api;
})(this);
