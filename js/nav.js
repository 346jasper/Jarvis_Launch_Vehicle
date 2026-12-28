/* nav.js: the Launch Vehicle icon bar at the top of every page (Crow's Nest, Helm, Chartroom, Purser, Galley).
   Each page has <nav class="lv-parts" data-here="helm"> and loads this file; the bar draws itself.
   A part with no page yet is greyed out and says so when tapped. To add a page, set its href. */
(function () {
  "use strict";
  var S = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  var PARTS = [
    { id: "crows", label: "Crow's Nest", href: "crows-nest.html",
      svg: '<circle cx="12" cy="12" r="9" ' + S + '/><path d="M3 13h18M8 13a4 4 0 0 1 8 0" ' + S + '/>' },
    { id: "helm", label: "Helm", href: "./",
      svg: '<circle cx="12" cy="12" r="6.5" ' + S + '/><circle cx="12" cy="12" r="2" ' + S + '/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" ' + S + '/>' },
    { id: "chart", label: "Chartroom", href: "chartroom.html",
      svg: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z M9 4v14M15 6v14" ' + S + '/>' },
    { id: "purser", label: "Purser", href: "purser.html",
      svg: '<ellipse cx="12" cy="6" rx="7" ry="2.5" ' + S + '/><path d="M5 6v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 10v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4M5 14v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4" ' + S + '/>' },
    { id: "galley", label: "Galley", href: "galley.html",
      svg: '<path d="M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z M2 11h2M20 11h2M7 10V8h10v2M12 8V6" ' + S + '/>' }
  ];
  function draw(nav) {
    var here = nav.getAttribute("data-here"), tip = document.createElement("div");
    tip.className = "lv-parts-tip"; tip.setAttribute("role", "status"); tip.hidden = true;
    PARTS.forEach(function (p) {
      var el = document.createElement(p.href && p.id !== here ? "a" : "button");
      el.className = "lv-part" + (p.id === here ? " here" : "") + (p.href ? "" : " later");
      el.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' + p.svg + "</svg><span>" + p.label + "</span>";
      if (p.id === here) { el.type = "button"; el.setAttribute("aria-current", "page"); }
      else if (p.href) el.href = p.href;
      else {
        el.type = "button"; el.setAttribute("aria-disabled", "true");
        el.addEventListener("click", function () {
          tip.textContent = p.label + " isn't built yet. Its spot is saved here."; tip.hidden = false;
          clearTimeout(tip._t); tip._t = setTimeout(function () { tip.hidden = true; }, 2500);
        });
      }
      nav.appendChild(el);
    });
    nav.parentNode.insertBefore(tip, nav.nextSibling);
  }
  document.querySelectorAll("nav.lv-parts").forEach(draw);
  window.LVParts = PARTS;
})();
