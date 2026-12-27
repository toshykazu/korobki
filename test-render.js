#!/usr/bin/env node
// Checks for the 3D preview meshes (box-render.js). Run: node test-render.js
// The drawing itself needs a browser; here we check what it is given: every piece is a
// closed solid of the right volume with normals pointing out, the lettering has its
// counters cut out, and a ray finds the piece it should.
"use strict";
const BG = require("./box-geometry.js");
const BR = require("./box-render.js");

let fails = 0, checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { fails++; console.log("FAIL  " + msg); }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const S = BR.FACE_STRIDE;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function triangles(faces) {
  const out = [];
  for (let i = 0; i < faces.length; i += 3 * S) {
    const v = [0, 1, 2].map((k) => Array.from(faces.subarray(i + k * S, i + k * S + 3)));
    const n = [0, 1, 2].map((k) => Array.from(faces.subarray(i + k * S + 3, i + k * S + 6)));
    out.push({ v, n });
  }
  return out;
}

function checkScene(name, params, opts) {
  const m = BG.model(params);
  const mesh = BR.buildMesh(m, BG.placements(m, opts));
  ok(mesh.pieces.length === 9, `${name}: nine pieces`);
  for (const piece of mesh.pieces) {
    const pc = m.pieces.find((q) => q.id === piece.id);
    const th = pc.material === "ply" ? m.p.t : m.p.acr;
    const outline = pc.pts || BR.roundedRectPts(pc.rounded);
    const holes = (pc.holes || []).map((h) => BR.roundedRectPts(h));
    const area2d = Math.abs(BR.ringArea(outline)) - holes.reduce((s, h) => s + Math.abs(BR.ringArea(h)), 0);
    const perimeter = [outline, ...holes].reduce((s, ring) =>
      s + ring.reduce((p, q, i) => { const r = ring[(i + 1) % ring.length]; return p + Math.hypot(r[0] - q[0], r[1] - q[1]); }, 0), 0);

    const tris = triangles(piece.faces);
    ok(piece.faces.length % (3 * S) === 0 && tris.length > 0 && piece.faces.every(Number.isFinite), `${name}/${piece.id}: face buffer is whole and finite`);
    ok(piece.edges.length % (6 * 7) === 0 && piece.edges.length > 0 && piece.edges.every(Number.isFinite), `${name}/${piece.id}: line buffer is whole and finite`);

    // Divergence theorem with each triangle turned the way its stored normal points:
    // the result is the volume only if the surface is closed and every normal points out.
    let volume = 0, surface = 0;
    const edgeUse = new Map();
    for (const t of tris) {
      let g = cross(sub(t.v[1], t.v[0]), sub(t.v[2], t.v[0]));
      const a = Math.hypot(...g) / 2;
      const avgN = [0, 1, 2].map((k) => t.n[0][k] + t.n[1][k] + t.n[2][k]);
      if (dot(g, avgN) < 0) g = g.map((c) => -c);
      volume += dot(t.v[0], g) / 6;
      surface += a;
      ok(t.n.every((n) => near(Math.hypot(...n), 1, 1e-4)), `${name}/${piece.id}: unit normals`);
      for (let k = 0; k < 3; k++) {
        const key = [t.v[k], t.v[(k + 1) % 3]].map((p) => p.map((c) => c.toFixed(4)).join(",")).sort().join("|");
        edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
      }
    }
    ok(near(volume, area2d * th, 1e-4), `${name}/${piece.id}: volume ${volume.toFixed(3)} = outline area × thickness ${(area2d * th).toFixed(3)}`);
    ok(near(surface, 2 * area2d + perimeter * th, 1e-4), `${name}/${piece.id}: surface area`);
    ok([...edgeUse.values()].every((n) => n === 2), `${name}/${piece.id}: closed surface (every edge shared by two triangles)`);

    if (piece.id === "acrylic") {
      const lid = BG.placements(m, opts).find((pl) => pl.piece.id === "acrylic");
      const zTop = lid.origin[2] + lid.offset[2] + m.p.acr;
      const shapes = BR.groupRings(BR.flattenPathD(pc.torn.d, pc.torn.scale, pc.torn.x, pc.torn.y));
      ok(shapes.length === 4 && shapes.map((s) => s.holes.length).join("") === "0110", `${name}: lettering is T, O with a counter, R with a counter, N`);
      const ink = shapes.reduce((s, sh) => s + Math.abs(BR.ringArea(sh.outer)) - sh.holes.reduce((h, r) => h + Math.abs(BR.ringArea(r)), 0), 0);
      const flatArea = (faces) => triangles(faces).reduce((s, t) => s + Math.hypot(...cross(sub(t.v[1], t.v[0]), sub(t.v[2], t.v[0]))) / 2, 0);
      ok(near(flatArea(piece.letters.faces), ink, 1e-4), `${name}: lettering area excludes the counters`);
      ok(near(flatArea(piece.strip.faces), pc.strip.w * pc.strip.h, 1e-4), `${name}: engraved band area`);
      for (const part of [piece.letters, piece.strip])
        ok(triangles(part.faces).every((t) => t.v.every((p) => Math.abs(p[2] - zTop) < 1e-4)), `${name}: engraving lies in the lid's upper surface`);
    }
  }
  return { m, mesh };
}

checkScene("default", {}, {});
checkScene("tall", { W: 79.4, H: 174.4, D: 44.2 }, {});
checkScene("as cut (no kerf)", { kerf: 0, kerfAcr: 0 }, {});
checkScene("exploded, lid out", {}, { explode: 30, slide: 0.7 });
checkScene("thin stock, big kerf", { t: 3, acr: 1.5, gap: 1.8, kerf: 0.3, kerfAcr: 0.3, frame: 8 }, {});

{
  const { m, mesh } = checkScene("pick", { kerf: 0, kerfAcr: 0 }, {});
  const p = m.p, Df = m.Dfull, down = [0, 0, -1];
  ok(BR.pick(mesh, [p.W / 2, p.H / 2, 500], down) === "acrylic", "ray through the window hits the lid first");
  ok(BR.pick(mesh, [p.frame / 2, p.H / 2, 500], down) === "top", "ray onto the frame hits the top piece");
  ok(BR.pick(mesh, [p.W / 2, p.H / 2, -500], [0, 0, 1]) === "bottom", "ray from below hits the bottom");
  ok(BR.pick(mesh, [p.W / 2, 500, Df / 3], [0, -1, 0]) === "front", "ray from the front hits the front wall");
  ok(BR.pick(mesh, [p.W / 2, -500, Df / 3], [0, 1, 0]) === "back", "ray from behind hits the back wall");
  ok(BR.pick(mesh, [-500, p.H / 2, Df / 3], [1, 0, 0]) === "sideL", "ray from the left hits the left wall");
  ok(BR.pick(mesh, [p.W / 2, p.H / 2, 500], [0, 0, 1]) === null, "ray pointing away hits nothing");
  ok(BR.pick(mesh, [p.W * 3, p.H / 2, 500], down) === null, "ray beside the box hits nothing");
  // Inside the box, looking sideways just above the bottom: the insert stands in front of the wall.
  ok(BR.pick(mesh, [p.W / 2, p.H / 2, 5], [-1, 0, 0]) === "ins1", "ray from inside hits the insert, not the wall behind it");
}

console.log(`${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
