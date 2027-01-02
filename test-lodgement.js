// Checks of the lodgement page geometry (lodgement-geometry.js, figures.js, figures/*.js).
// node test-lodgement.js
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const vm = require("vm");
const GEO = require("./lodgement-geometry.js");
const FIG = require("./figures.js");
const BG = require("./box-geometry.js");
const SZ = require("./sizes.js");

let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log("FAIL", msg); } }
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// ---- blank of the deep box = LOJEMENT_21.cdr
{
  const b = GEO.blankFor({ W: 99.4, H: 99.4, t: 3.17 });
  near(b[0], 92.6, 1e-9, "blank width of the deep box");
  near(b[1], 99.8, 1e-9, "blank length of the deep box");
}

// ---- rotation: X, then Y, then Z about the box axes
{
  const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]);
  const eq = (a, b, msg) => a.forEach((x, i) => near(x, b[i], 1e-12, msg + "[" + i + "]"));
  eq(apply(GEO.matrix(0, 90, 0, 1), [1, 0, 0]), [0, 0, -1], "Y 90 turns X down");
  eq(apply(GEO.matrix(90, 0, 0, 1), [0, 1, 0]), [0, 0, 1], "X 90 turns Y up");
  eq(apply(GEO.matrix(0, 90, 90, 1), [0, 0, 1]), [0, 1, 0], "Y 90 then Z 90 lays Z along the box");
  eq(apply(GEO.matrix(90, 0, 90, 1), [1, 0, 0]), [0, 1, 0], "X 90 then Z 90 lays X along the box");
  eq(apply(GEO.matrix(0, 0, 0, 2), [1, 2, 3]), [2, 4, 6], "scale");
}

// ---- a test solid: an axis-aligned box mesh, optionally with a wider top part (overhang)
function boxMesh(parts) {
  const pos = [], idx = [];
  for (const [x0, y0, z0, x1, y1, z1] of parts) {
    const b = pos.length / 3;
    for (let i = 0; i < 8; i++) pos.push(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
    for (const f of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
      idx.push(b + f[0], b + f[1], b + f[2], b + f[0], b + f[2], b + f[3]);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
const footprint = (mesh, foam, pad, inset, fine = true) => {
  const pose = GEO.place(mesh, GEO.matrix(0, 0, 0, 1), pad, 64.2);
  const raw = GEO.project(mesh, pose, foam, fine);
  return { pose, raw, cut: GEO.toolpath(raw, inset) };
};
{
  const m = boxMesh([[-20, -10, -5, 20, 10, 5]]);
  const { pose, raw, cut } = footprint(m, 30, 2, 0.75);
  near(pose.height, 12, 1e-6, "height of a 10 mm block on a 2 mm pad");
  near(pose.clearance, 64.2 - 12, 1e-6, "lid clearance");
  const [w, h] = GEO.bounds(raw);
  near(w, 40, 0.05, "footprint width"); near(h, 20, 0.05, "footprint length");
  const [cw, ch] = GEO.bounds(cut);
  near(cw, 40 - 1.5, 0.05, "cut width = footprint − 2 × inset"); near(ch, 20 - 1.5, 0.05, "cut length = footprint − 2 × inset");
  ok(cut.length === 1, "one contour");
  ok(GEO.inside(cut, [92.6, 99.8]), "inside the blank");
  ok(!GEO.inside(footprint(boxMesh([[-50, -10, -5, 50, 10, 5]]), 30, 2, 0).cut, [92.6, 99.8]), "a 100 mm block leaves the 92.6 mm blank");
}
{
  // A narrow stem 10 mm high with a wide cap from 10 to 14 mm over the pad: with 30 mm foam
  // the cap is below the surface and the seat must let it through; with 8 mm foam it is above.
  const m = boxMesh([[-5, -5, 0, 5, 5, 10], [-20, -5, 10, 20, 5, 14]]);
  const deep = footprint(m, 30, 0, 0), shallow = footprint(m, 8, 0, 0);
  near(GEO.bounds(deep.raw)[0], 40, 0.05, "overhang below the surface widens the seat");
  near(GEO.bounds(shallow.raw)[0], 10, 0.05, "only the part below the surface counts");
}
{
  // Two separate blocks give two contours; the coarse preview agrees with the fine one.
  const m = boxMesh([[-30, -5, 0, -10, 5, 10], [10, -5, 0, 30, 5, 10]]);
  const f = footprint(m, 30, 0, 0.5), c = footprint(m, 30, 0, 0.5, false);
  ok(f.cut.length === 2, "two blocks, two contours");
  near(GEO.bounds(c.cut)[0], GEO.bounds(f.cut)[0], 0.2, "preview within 0.2 mm of the export");
}

{
  // A frame (a handle lying flat): the foam inside it could never stay, so the seat is one
  // outline with no island, at the raw footprint and after the inset.
  const m = boxMesh([[-20, -20, 0, 20, -15, 10], [-20, 15, 0, 20, 20, 10], [-20, -15, 0, -15, 15, 10], [15, -15, 0, 20, 15, 10]]);
  const f = footprint(m, 30, 0, 0.75);
  ok(f.raw.length === 1 && f.cut.length === 1, "a frame gives one contour, no inner island");
  near(GEO.area(f.raw[0]) * Math.sign(GEO.area(f.raw[0])), 1600, 20, "the hole is filled");
}

// ---- STL parsing: binary and ASCII give the same welded, centred mesh
{
  const m = boxMesh([[0, 0, 0, 10, 20, 30]]);
  const tris = m.indices.length / 3;
  const bin = Buffer.alloc(84 + 50 * tris);
  bin.writeUInt32LE(tris, 80);
  let ascii = "solid t\n";
  for (let t = 0; t < tris; t++) {
    ascii += " facet normal 0 0 0\n  outer loop\n";
    for (let k = 0; k < 3; k++) {
      const v = m.indices[t * 3 + k];
      for (let a = 0; a < 3; a++) bin.writeFloatLE(m.positions[v * 3 + a], 84 + t * 50 + 12 + (k * 3 + a) * 4);
      ascii += `   vertex ${m.positions[v * 3]} ${m.positions[v * 3 + 1]} ${m.positions[v * 3 + 2]}\n`;
    }
    ascii += "  endloop\n endfacet\n";
  }
  ascii += "endsolid t\n";
  const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  for (const [name, buf] of [["binary", bin], ["ascii", Buffer.from(ascii)]]) {
    const s = GEO.parseSTL(ab(buf));
    ok(s.positions.length === 8 * 3, `${name} STL welds to 8 vertices`);
    ok(s.indices.length === 36, `${name} STL keeps 12 triangles`);
    [10, 20, 30].forEach((v, i) => near(s.size[i], v, 1e-6, `${name} STL size ${i}`));
    near(Math.max(...s.positions), 15, 1e-6, `${name} STL is centred`);
  }
}

// ---- the built-in figures
const dir = path.join(__dirname, "figures");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();
ok(JSON.stringify(files) === JSON.stringify(FIG.LIST.map((f) => f.id).sort()), "figures/ holds exactly the catalogue: " + files.join(","));
ok(FIG.LIST.length === 16, "16 figures in the catalogue");
const t = BG.DEFAULTS.t;
for (const fig of FIG.LIST) {
  const file = path.join(dir, fig.id + ".js");
  if (!fs.existsSync(file)) continue;
  let got = null;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { LodgementFigures: { add: (meta, data) => { got = { meta, data }; } } });
  ok(got && got.meta.id === fig.id, `${fig.id}: registers itself`);
  const buf = zlib.gunzipSync(Buffer.from(got.data, "base64"));
  const mesh = GEO.decodeMesh(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), got.meta.size);
  ok(mesh.indices.length / 3 === got.meta.triangles, `${fig.id}: triangle count`);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i++) { const a = i % 3; lo[a] = Math.min(lo[a], mesh.positions[i]); hi[a] = Math.max(hi[a], mesh.positions[i]); }
  got.meta.size.forEach((s, a) => near(hi[a] - lo[a], s, 0.02, `${fig.id}: decoded size ${a}`));

  // Defaults: the chosen box takes the figure, the seat is a closed cut inside the blank.
  const scale = fig.length ? fig.length / Math.max(...got.meta.size) : 1;
  const m = GEO.matrix(...fig.angles, scale);
  const e = GEO.meshExtent(mesh, m);
  // Nessie (65, 3, 34), Melee Cache (zero angles) and Stingray (diagonal, 91, 0, 134.5, as cut
  // in LOJEMENT_21.cdr) keep poses the owner chose (2027-01).
  if (!["nessie", "melee-cache", "stingray"].includes(fig.id)) {
    ok(e[1] >= e[0] - 0.05, `${fig.id}: default pose lays the length along the box (${e[0].toFixed(1)} × ${e[1].toFixed(1)})`);
    ok(e[2] <= Math.min(e[0], e[1]) + 0.05, `${fig.id}: default pose puts the thinnest side down`);
  }
  const pad = fig.pad != null ? fig.pad : GEO.DEFAULTS.pad;
  const size = SZ.list().find((b) => GEO.fits(e, pad, Object.assign({ t }, b)));
  ok(!!size, `${fig.id}: fits one of the built-in boxes (${e.map((v) => v.toFixed(1)).join(" × ")})`);
  if (!size) continue;
  const box = { W: size.W, H: size.H, D: size.D, t };
  const pose = GEO.place(mesh, m, pad, box.D);
  ok(pose.clearance >= 0, `${fig.id}: under the lid`);
  const raw = GEO.project(mesh, pose, Math.min(fig.foam || GEO.DEFAULTS.foam, box.D), true);
  const cut = GEO.toolpath(raw, GEO.DEFAULTS.inset);
  ok(cut.length >= 1, `${fig.id}: has a cut`);
  const sign = Math.sign(GEO.area(raw[0]));
  ok(raw.concat(cut).every((p) => Math.sign(GEO.area(p)) === sign), `${fig.id}: outer outlines only, no islands`);
  ok(GEO.inside(cut, GEO.blankFor(box)), `${fig.id}: cut inside the blank`);
  const [w, h] = GEO.bounds(raw);
  ok(w <= pose.w + 0.05 && h <= pose.h + 0.05, `${fig.id}: footprint within the figure's plan size`);
  if (fig.id === "nessie") {
    near(Math.max(...got.meta.size) * scale, 91, 1e-9, "Nessie prints 91 mm long");
    ok(size.id === "std-99-deep", "Nessie goes to the deep box");
    ok(fig.foam === 22, "Nessie sits in 22 mm foam");
  }
  if (fig.id === "cesium-137") ok(size.id === "std-79", "Cesium 137 (101 mm) needs the long box");
  // The SVG: 1:1, the blank outline and one path.
  const svg = GEO.svg(cut, GEO.blankFor(box), { title: fig.name, desc: "test" });
  ok(svg.includes(`width="${GEO.blankFor(box)[0]}mm"`) && (svg.match(/<path /g) || []).length === 1, `${fig.id}: SVG`);
}

console.log(`${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
