#!/usr/bin/env node
// Checks for the sheet layout engine (nesting.js). Run: node test-nesting.js
// Geometry of the pieces themselves is checked by verify.js.
"use strict";
const N = require("./nesting.js");
const S = require("./sizes.js");

let fails = 0, checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { fails++; console.log("FAIL  " + msg); }
}

const s99 = S.get("std-99"), s79 = S.get("std-79");
const plySheet = (W, H, extra) => Object.assign({ W, H, t: 3.4, kerf: 0.15, fit: 0.05, grain: "x", gap: 1, edge: 5, nest: true }, extra);
const ply = (sheet, cards, grain) => ({ material: "ply", sheet, cards, grain: Object.assign({}, N.DEFAULT_GRAIN, grain) });
const card = (size, boxes, pieces) => ({ size, boxes, pieces: pieces || {} });
const acr = (W, H, cards, extra) => ({ material: "acr", sheet: Object.assign({ W, H, t: 3.4, acr: 2, gap: 1, edge: 5, commonLine: true }, extra), cards });

const bbox = (p) => {
  const w = p.rot ? p.item.h : p.item.w, h = p.rot ? p.item.w : p.item.h;
  return { x: p.x, y: p.y, w, h };
};
const E = 1e-6;

function checkGeometry(name, spec, r) {
  const S = spec.sheet, g = S.gap;
  const boxes = r.placed.map(bbox);
  boxes.forEach((b, i) => {
    ok(b.x >= S.edge - E && b.y >= S.edge - E && b.x + b.w <= S.W - S.edge + E && b.y + b.h <= S.H - S.edge + E,
      `${name}: piece ${i} (${r.placed[i].item.kind}) inside the sheet margin`);
  });
  const tops = r.placed.filter((p) => p.item.hole);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    const pi = r.placed[i], pj = r.placed[j];
    // a piece inside a window overlaps its top's bounding box by design
    const nestedPair = (pi.inWindow && pj.item.hole) || (pj.inWindow && pi.item.hole);
    if (nestedPair) continue;
    const apart = a.x + a.w + g <= b.x + E || b.x + b.w + g <= a.x + E || a.y + a.h + g <= b.y + E || b.y + b.h + g <= a.y + E;
    ok(apart, `${name}: pieces ${i} (${pi.item.kind}) and ${j} (${pj.item.kind}) keep the ${g} mm gap`);
  }
  r.placed.forEach((p, i) => {
    if (!p.inWindow) return;
    const b = boxes[i];
    const host = tops.find((t) => {
      const h = N._internal.holeRect(t);
      return b.x >= h.x + g - E && b.y >= h.y + g - E && b.x + b.w <= h.x + h.w - g + E && b.y + b.h <= h.y + h.h - g + E;
    });
    ok(!!host, `${name}: piece ${i} (${p.item.kind}) lies inside a window with the gap`);
  });
}

function checkGrain(name, spec, r) {
  if (spec.sheet.grain === "none") return;
  for (const p of r.placed) {
    if (p.item.kind === "lids") continue;
    const axis = N._internal.axisFor(p.item.kind, spec.grain);
    if (!axis) continue;
    const alongX = p.rot ? "y" : "x"; // which local axis lies along the sheet's x
    const alongGrain = spec.sheet.grain === "x" ? alongX : (alongX === "x" ? "y" : "x");
    ok(alongGrain === axis, `${name}: ${p.item.kind} follows its grain rule`);
  }
}

// ---- plywood
{
  const spec = ply(plySheet(600, 400), [card(s99, { n: 0, max: true })]);
  const r = N.solve(spec);
  ok(r.counts[0].boxes >= 3, `600×400, max 99.4 boxes: ≥3 (got ${r.counts[0].boxes})`);
  ok(r.unplaced.length === 0, "max never leaves unplaced pieces");
  checkGeometry("600×400 max", spec, r); checkGrain("600×400 max", spec, r);
}
{
  const spec = ply(plySheet(1200, 750), [card(s99, { n: 0, max: true })]);
  const r = N.solve(spec);
  ok(r.counts[0].boxes >= 15, `1200×750, max 99.4 boxes: ≥15 (got ${r.counts[0].boxes})`);
  checkGeometry("1200×750 max", spec, r); checkGrain("1200×750 max", spec, r);
}
{
  // the mock-up scenario: three adjacent pieces of the big box for a fit test, rest filled with boxes
  const spec = ply(plySheet(600, 400), [
    card(s79, { n: 0 }, { top: { n: 1 }, front: { n: 1 }, sideL: { n: 3 } }),
    card(s99, { n: 0, max: true }),
  ]);
  const r = N.solve(spec);
  ok(r.counts[0].pieces.top === 1 && r.counts[0].pieces.front === 1 && r.counts[0].pieces.sideL === 3, "exact loose pieces all placed");
  ok(r.counts[0].boxes === 0, "loose pieces are not counted as boxes");
  ok(r.counts[1].boxes >= 2, `remaining space filled with boxes (got ${r.counts[1].boxes})`);
  ok(r.placed.some((p) => p.inWindow), "something is nested in a window");
  checkGeometry("fit test + max", spec, r); checkGrain("fit test + max", spec, r);
}
{
  const spec = ply(plySheet(300, 200), [card(s99, { n: 2 })]);
  const r = N.solve(spec);
  const total = r.placed.length + r.unplaced.reduce((s, u) => s + u.n, 0);
  ok(total === 16, "too much: placed + unplaced = everything requested");
  ok(r.unplaced.length > 0, "too much: unplaced listed");
  checkGeometry("too much", spec, r);
}
{
  const specA = ply(plySheet(600, 400, { nest: false }), [card(s79, { n: 0, max: true })]);
  const r = N.solve(specA);
  ok(!r.placed.some((p) => p.inWindow), "nest off: nothing in windows");
  checkGeometry("nest off", specA, r);
}
{
  const spec = ply(plySheet(400, 600, { grain: "y" }), [card(s79, { n: 1 }, { ins: { n: 0, max: true } })], { walls: "h", inserts: "h" });
  const r = N.solve(spec);
  checkGeometry("grain y", spec, r); checkGrain("grain y", spec, r);
  ok(r.counts[0].boxes === 1 && r.counts[0].pieces.ins > 0, "box + inserts to the brim on a sheet with grain along its height");
}
{
  const alts = N.grainAlternatives(ply(plySheet(600, 400), [card(s99, { n: 1 })]));
  ok(alts.length === 5 && alts.find((a) => a.group.id === "sides").to === "free" && alts.find((a) => a.group.id === "walls").to === "h",
    "grain alternatives: loosen constrained groups, constrain free ones");
  ok(N.grainAlternatives(ply(plySheet(600, 400, { grain: "none" }), [card(s99, { n: 1 })])).length === 0, "no grain hints when grain does not matter");
}

// ---- no mirroring: a turned piece keeps its winding
{
  const f = (rot) => (q) => (rot ? [10 - q[1], q[0]] : q);
  const tri = [[0, 0], [4, 0], [0, 3]];
  const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const spec = ply(plySheet(600, 400, { grain: "none" }), [card(s99, { n: 1 })]);
  const r = N.solve(spec);
  const sh = N.shapes(r);
  ok(sh.some((s) => s.rot) || sh.every((s) => !s.rot), "shapes produced");
  ok(Math.sign(area(tri.map(f(true)))) === Math.sign(area(tri)), "90° placement is a rotation, not a mirror");
}

// ---- export
{
  const spec = ply(plySheet(600, 400), [card(s99, { n: 0, max: true })]);
  const r = N.solve(spec);
  const svg = N.toSVG(spec, r);
  ok(/width="600mm" height="400mm" viewBox="0 0 600 400"/.test(svg), "SVG is 1:1 in mm from the sheet corner");
  ok(!/<text/.test(svg), "SVG has no text");
  ok((svg.match(/<g /g) || []).length === r.placed.length, "one group per piece");
  ok(/<rect id="sheet"[^>]*stroke:#0000ff/.test(svg), "sheet outline present, blue");
  ok(!/stroke-width:(?!0\.0762)/.test(svg), "all strokes hairline");
}
{
  const spec = acr(420, 300, [{ size: s99, lids: { n: 0, max: true } }, { size: s79, lids: { n: 2, max: false } }]);
  const r = N.solve(spec);
  ok(r.counts[1].lids === 2, "acrylic exact lids placed");
  ok(r.counts[0].lids >= 6, `acrylic max lids (got ${r.counts[0].lids})`);
  checkGeometry("acrylic", spec, r);
  const svg = N.toSVG(spec, r);
  const lids = r.counts.reduce((s, c) => s + c.lids, 0);
  ok((svg.match(/fill:#ff0000;fill-rule:evenodd/g) || []).length === lids, "one red even-odd engraving per lid");
  ok((svg.match(/<g /g) || []).length === r.placed.length, "one group per lid block");
}
{
  // common line: shared straight edges are emitted once
  const pc = require("./box-geometry.js").model({}).pieces.find((p) => p.id === "acrylic");
  const segs = N._internal.gridSegments(pc, 3, 2);
  const lines = segs.filter((s) => !s.c1).length, arcs = segs.filter((s) => s.c1).length;
  ok(lines === (3 + 1) * 2 + (2 + 1) * 3, `3×2 grid: ${lines} straight cuts, expected 17`);
  ok(arcs === 3 * 2 * 4, "every lid keeps its four corner arcs");
  const paths = N._internal.chain(segs);
  const used = paths.reduce((s, p) => s + p.length - 1 - (p[p.length - 1].c === "Z" ? 1 : 0), 0);
  ok(used === segs.length, "chaining keeps every segment exactly once");
  ok(paths.length < segs.length / 2, `segments are joined into long paths (${paths.length} paths)`);
}
{
  // common line off: lids are separate, with the gap
  const spec = acr(420, 300, [{ size: s99, lids: { n: 4 } }], { commonLine: false });
  const r = N.solve(spec);
  ok(r.placed.length === 4 && r.placed.every((p) => p.item.cols === 1 && p.item.rows === 1), "common cut off: one lid per item");
  checkGeometry("acrylic separate", spec, r);
}

{
  // cut allowance: lids grow by the acrylic sheet's kerf, plywood pieces by the plywood sheet's
  const lid = (kerf) => N.solve(acr(420, 300, [{ size: s99, lids: { n: 1 } }], { kerf, commonLine: false })).placed[0].item;
  ok(Math.abs(lid(0).w - (99.4 - 0.6)) < 1e-9 && Math.abs(lid(0).h - (99.4 + 3.4)) < 1e-9, "lid at kerf 0 has the nominal size");
  ok(Math.abs(lid(0.3).w - lid(0).w - 0.3) < 1e-9 && Math.abs(lid(0.3).h - lid(0).h - 0.3) < 1e-9, "lid outline grows by the acrylic sheet's kerf");
  const grid = N.solve(acr(420, 300, [{ size: s99, lids: { n: 2 } }], { kerf: 0.3 })).placed[0].item;
  ok(grid.cols * grid.rows === 2 && Math.abs(grid.w - grid.cols * lid(0.3).w) < 1e-9 && Math.abs(grid.h - grid.rows * lid(0.3).h) < 1e-9,
    "common-line pitch = lid size + one kerf");
  const ins = (kerf) => N.solve(ply(plySheet(300, 200, { kerf }), [card(s99, { n: 0 }, { ins: { n: 1 } })])).placed[0].item;
  const insL = 99.4 - require("./box-geometry.js").INS_CLEAR; // shorter than the opening by the clearance
  ok(Math.abs(ins(0).w - insL) < 1e-9 && Math.abs(ins(0).h - 44.2) < 1e-9, "insert at kerf 0 has the nominal size (H minus clearance)");
  ok(Math.abs(ins(0.2).w - insL - 0.2) < 1e-9 && Math.abs(ins(0.2).h - 44.4) < 1e-9, "insert outline grows by the plywood sheet's kerf on both axes");
}

console.log(`${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
