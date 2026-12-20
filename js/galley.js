/* galley.js: The Galley page (v1, Dec 20, 2026): our fixed daily meal plan, read from data/galley-plan.json.
   The same file builds galley/meal-plan.pdf (tools/galley_pdf.py), so the page and the PDF always agree.
   Read only: no sign-in, no sheet. GalleyCore is pure and Node-loadable for tests. */
(function (root) {
  "use strict";
  var KEYS = ["kcal", "p", "c", "f"];

  function round1(x) { return Math.round(x * 10) / 10; }
  function sum(items) {
    var t = { kcal: 0, p: 0, c: 0, f: 0 };
    items.forEach(function (it) { KEYS.forEach(function (k) { t[k] += it[k]; }); });
    KEYS.forEach(function (k) { t[k] = round1(t[k]); });
    return t;
  }
  /* Each person's daily total = every meal whose "who" includes them. */
  function dayTotals(plan) {
    var out = {};
    plan.people.forEach(function (person) {
      var items = [];
      plan.meals.forEach(function (m) { if (m.who.indexOf(person.id) >= 0) items = items.concat(m.items); });
      out[person.id] = sum(items);
    });
    return out;
  }
  /* Share of calories from protein, carbs and fat (4, 4, 9 kcal per g), for the bar. */
  function split(t) {
    var p = t.p * 4, c = t.c * 4, f = t.f * 9, all = p + c + f || 1;
    return { p: p / all, c: c / all, f: f / all };
  }
  var GalleyCore = { sum: sum, dayTotals: dayTotals, split: split };
  if (typeof module !== "undefined" && module.exports) { module.exports = GalleyCore; return; }
  root.GalleyCore = GalleyCore;

  function esc(s) { return String(s).replace(/[&<>"]/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]; }); }
  function g(x) { return (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, "") + " g"; }
  /* "363 kcal · P 24.2 g · C 33.2 g · F 12.8 g", each value kept on one line. */
  function macroLine(t) {
    return ['<span class="nb">' + Math.round(t.kcal) + ' kcal</span>', '<span class="nb">P ' + g(t.p) + '</span>',
      '<span class="nb">C ' + g(t.c) + '</span>', '<span class="nb">F ' + g(t.f) + '</span>'].join(" · ");
  }
  function whoLabel(plan, who) {
    if (who.length === plan.people.length) return { text: "Both", cls: "" };
    var names = who.map(function (id) { return plan.people.filter(function (p) { return p.id === id; })[0].name; });
    return { text: names.join(" + "), cls: who.length === 1 ? who[0] : "" };
  }

  function draw(plan) {
    var totals = dayTotals(plan);
    document.getElementById("totals").innerHTML = plan.people.map(function (person) {
      var t = totals[person.id], s = split(t);
      return '<div class="tot" data-who="' + person.id + '"><div class="who">' + esc(person.name) + '</div>' +
        '<div class="kcal num">' + Math.round(t.kcal).toLocaleString("en-US") + ' <small>kcal</small></div>' +
        '<div class="bar" role="img" aria-label="Calories from protein ' + Math.round(s.p * 100) + '%, carbs ' + Math.round(s.c * 100) + '%, fat ' + Math.round(s.f * 100) + '%">' +
        '<i class="bar-p" style="width:' + (s.p * 100).toFixed(1) + '%"></i><i class="bar-c" style="width:' + (s.c * 100).toFixed(1) + '%"></i><i class="bar-f" style="width:' + (s.f * 100).toFixed(1) + '%"></i></div>' +
        '<dl><dt><i class="dot dot-p"></i>Protein</dt><dd class="num">' + g(t.p) + '</dd>' +
        '<dt><i class="dot dot-c"></i>Carbs</dt><dd class="num">' + g(t.c) + '</dd>' +
        '<dt><i class="dot dot-f"></i>Fat</dt><dd class="num">' + g(t.f) + '</dd></dl></div>';
    }).join("");

    document.getElementById("meals").innerHTML = plan.meals.map(function (m) {
      var t = sum(m.items), w = whoLabel(plan, m.who);
      return '<article class="meal"><div class="meal-head"><h3>' + esc(m.name) + '</h3><span class="badge ' + w.cls + '">' + esc(w.text) + '</span></div>' +
        '<p class="meal-sum num">' + macroLine(t) + '</p>' +
        '<table class="items"><tbody>' + m.items.map(function (it) {
          return '<tr><td>' + esc(it.food) + '<span class="sm num">' + macroLine(it) + '</span></td>' +
            '<td class="amt">' + esc(it.amt) + '</td></tr>';
        }).join("") + '</tbody></table></article>';
    }).join("");

    document.getElementById("notes").innerHTML = plan.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("");
    document.getElementById("foot").textContent = "Launch Vehicle · The Galley. Plan updated " + plan.updated + ". Read only: nothing is written anywhere.";
  }

  fetch("data/galley-plan.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(draw)
    .catch(function () {
      document.getElementById("meals").innerHTML = '<p class="empty">Couldn\'t load the plan. Pull down to reload, or open the PDF.</p>';
    });
})(this);
