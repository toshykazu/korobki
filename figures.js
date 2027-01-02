// Figures of the lodgement page (lodgement.html): the catalogue and the loader of the meshes
// built into figures/<id>.js by tools/pack-figures.py.
//
// A mesh file is a plain script that calls LodgementFigures.add(meta, base64). Loading it by
// a <script> tag rather than fetch keeps the page working from file://, and only the figure
// on screen is downloaded.
//
// Defaults per figure:
//   angles — the pose at "reset": its thinnest side down, its length along the box (Y);
//            Nessie (65, 3, 34), Melee Cache (zero angles) and Stingray (91, 0, 134.5: diagonal,
//            as cut in LOJEMENT_21.cdr) have poses the owner chose (2027-01).
//   foam   — foam thickness, mm, when not the usual 30: Nessie sits in 22 mm foam (owner).
//   pad    — pad under the figure, mm, when not the usual 2: Stingray 21.3 (owner).
//   length — the printed size of the longest side of the STL, mm. Prints are scaled before
//            printing, so the STL size is not the real one. Known measurements: Nessie 91,
//            Cesium-137 101.25, Stingray 87 (owner). Horse head, moonshine bottle, knife,
//            jackhammer, chainsaw, AK-47 and ArmaLite: fitted to the old cuts in Corel
//            (2027-01, lodgements/fit-*.pkl in torn-collectibles); the rest print at 100 %.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LodgementFigures = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const LIST = [
    { id: "stingray", name: "Stingray Plushie", angles: [91, 0, 134.5], length: 87, pad: 21.3 },
    { id: "horse-head", name: "Horse Head", angles: [0, 90, 90], length: 66.9 },
    // The id (and file name) is not "xxx": ad blockers refuse to load figures/xxx.js.
    { id: "moonshine", name: "XXX", note: "Bottle of Moonshine", angles: [0, 90, 0], length: 61.1 },
    { id: "first-aid-kit", name: "First Aid Kit", angles: [0, 90, 90] },
    { id: "melee-cache", name: "Melee Cache", angles: [0, 0, 0] },
    { id: "nessie", name: "Nessie", angles: [65, 3, 34], length: 91, foam: 22 },
    { id: "ak47", name: "AK-47", angles: [0, 90, 90], length: 140 },
    { id: "armalite", name: "ArmaLite", angles: [0, 90, 90], length: 138 },
    { id: "xanax", name: "XANAX", angles: [0, 90, 90] },
    { id: "cesium-137", name: "Cesium 137", angles: [0, 90, 0], length: 101.25 },
    { id: "jackhammer", name: "Jackhammer", angles: [0, 90, 90], length: 112.9 },
    { id: "chainsaw", name: "Chainsaw", angles: [90, 0, 0], length: 110.9 },
    { id: "donator-pack", name: "Donator Pack", angles: [90, 0, 90] },
    { id: "love-juice", name: "Love Juice", angles: [0, 90, 0] },
    { id: "armor-cache", name: "Armor Cache", angles: [90, 0, 90] },
    { id: "diamond-blade-knife", name: "Diamond Blade Knife", angles: [0, 90, 90], length: 112.7 },
  ];

  const loaded = new Map();  // id -> { meta, data }
  const waiting = new Map(); // id -> [resolve, reject][]

  function add(meta, data) {
    loaded.set(meta.id, { meta, data });
    for (const [resolve] of waiting.get(meta.id) || []) resolve(loaded.get(meta.id));
    waiting.delete(meta.id);
  }

  // Browser only: resolves to { meta, data (base64 of the gzipped mesh) }.
  function load(id, base = "figures/") {
    if (loaded.has(id)) return Promise.resolve(loaded.get(id));
    return new Promise((resolve, reject) => {
      if (waiting.has(id)) { waiting.get(id).push([resolve, reject]); return; }
      waiting.set(id, [[resolve, reject]]);
      const s = document.createElement("script");
      s.src = base + id + ".js";
      s.onerror = () => {
        for (const [, fail] of waiting.get(id) || []) fail(new Error("Could not load " + s.src));
        waiting.delete(id);
        s.remove();
      };
      document.head.appendChild(s);
    });
  }

  const get = (id) => LIST.find((f) => f.id === id) || null;

  return { LIST, add, load, get };
});
