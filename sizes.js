// Box size list shared by the configurator (index.html) and the layout page (layout.html).
// A size is everything that belongs to the box itself: W, H, D, frame, gap, tornOff, acr.
// Sheet properties (plywood thickness, kerf, fit) live on the sheet, not here.
// Stored in the browser (localStorage); the reference boxes are built in.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./box-geometry.js"));
  else root.BoxSizes = factory(root.BoxGeometry);
})(typeof self !== "undefined" ? self : this, function (BG) {
  "use strict";

  const KEY = "korobki-sizes-v1";
  const FIELDS = ["W", "H", "D", "frame", "gap", "tornOff", "acr"];
  const BUILTIN = [
    { id: "std-99", W: 99.4, H: 99.4, D: 44.2, builtin: true },
    { id: "std-99-deep", W: 99.4, H: 99.4, D: 54.2, builtin: true },
    { id: "std-79", W: 79.4, H: 174.4, D: 44.2, builtin: true },
  ];

  let memory = null; // fallback when localStorage is unavailable (node, privacy mode)
  function read() {
    try {
      if (typeof localStorage !== "undefined") return JSON.parse(localStorage.getItem(KEY) || "[]");
    } catch (e) { /* fall through */ }
    return memory || [];
  }
  function write(list) {
    memory = list;
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
  }

  function complete(s) {
    const out = { id: s.id, builtin: !!s.builtin };
    for (const f of FIELDS) out[f] = s[f] != null ? +s[f] : BG.DEFAULTS[f];
    return out;
  }

  function list() {
    return BUILTIN.map(complete).concat(read().map(complete));
  }

  function get(id) {
    return list().find((s) => s.id === id) || null;
  }

  function same(a, b) {
    return FIELDS.every((f) => Math.abs((+a[f]) - (+b[f])) < 1e-9);
  }

  // Adds a size (missing fields take the defaults) and returns its id; an identical size is reused.
  function add(size) {
    const s = complete(Object.assign({}, size, { id: null, builtin: false }));
    const existing = list().find((q) => same(q, s));
    if (existing) return existing.id;
    s.id = "u" + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    const stored = {};
    for (const f of FIELDS) stored[f] = s[f];
    stored.id = s.id;
    write(read().concat([stored]));
    return s.id;
  }

  function remove(id) {
    write(read().filter((s) => s.id !== id));
  }

  const num = (v) => String(+(+v).toFixed(2)).replace(".", ",");
  function label(s) {
    return `${num(s.W)} × ${num(s.H)} × ${num(s.D)}`;
  }
  function shortLabel(s) {
    return `${num(s.W)}×${num(s.H)}`;
  }

  return { FIELDS, list, get, add, remove, label, shortLabel, same };
});
