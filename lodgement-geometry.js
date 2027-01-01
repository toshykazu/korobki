// Geometry of the foam lodgement (lodgement.html): a figure posed in a box, sunk into a foam
// block, and the laser path that cuts its seat. Pure functions, browser and node (UMD).
//
// Coordinates are those of the box cavity in mm: origin in the middle of the bottom, +Z up
// towards the lid, X across the box (W, between the inserts), Y along it (H). The cut plan
// looks down -Z, so a plan point (x, y) is the same x, y.
//
// How the seat is found: the figure is turned (angles X, Y, Z applied in that order about the
// box axes), scaled, centred over the bottom by its rotated bounding box and lifted so its
// lowest point rests on the pad (the 2 mm slice cut off the plug and laid back in the seat).
// Only the part below the foam surface holds the figure, so every triangle is clipped at
// z = foam and the rest is rasterised onto the bottom plane. The outline of that footprint,
// moved inward by the inset (the laser removes a wide kerf in foam and the seat must grip),
// is the laser path. Rasterising the clipped surface, not a single section, keeps overhangs:
// the plug must come out through the widest part below the surface.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/clipper.min.js"));
  else root.LodgementGeometry = factory(root.ClipperLib);
})(typeof self !== "undefined" ? self : this, function (C) {
  "use strict";

  const UNITS = 1000; // Clipper works in integers: µm
  const DEFAULTS = { foam: 22, pad: 2, inset: 0.75 }; // foam: the 22 mm sheet in use (owner, 2027-01)
  const LIMITS = { scale: [20, 300], angle: [-180, 180], foam: [5, 60], pad: [0, 29], inset: [0, 3] };

  // Foam blank for a box: the width between the inserts less 0.46 mm, the inside length plus
  // 0.4 mm (the foam is squeezed in along its length). Matches the 92.6 × 99.8 mm blank of the
  // deep box in LOJEMENT_21.cdr (t = 3.17).
  function blankFor(box) {
    return [round(box.W - 2 * box.t - 0.46, 2), round(box.H + 0.4, 2)];
  }
  function round(n, d) { const k = 10 ** d; return Math.round(n * k) / k; }

  // Rotation about X, then Y, then Z (fixed box axes), times the uniform scale. Row-major 3×3.
  function matrix(x, y, z, scale) {
    const r = Math.PI / 180;
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * r), Math.sin(x * r), Math.cos(y * r), Math.sin(y * r), Math.cos(z * r), Math.sin(z * r)];
    const s = scale;
    return [
      s * cz * cy, s * (cz * sy * sx - sz * cx), s * (cz * sy * cx + sz * sx),
      s * sz * cy, s * (sz * sy * sx + cz * cx), s * (sz * sy * cx - cz * sx),
      s * -sy, s * cy * sx, s * cy * cx,
    ];
  }

  // Bytes of a figures/<id>.js mesh, already gunzipped -> { positions, indices }.
  // size = the model's bounding box; positions are centred on it. See tools/pack-figures.py.
  function decodeMesh(buf, size) {
    const [count, length] = new Uint32Array(buf.slice(0, 8));
    const bytes = new Uint8Array(buf, 8);
    const positions = new Float32Array(count * 3);
    const indices = new Uint32Array(length);
    const prev = new Uint16Array(3);
    const n = positions.length;
    for (let i = 0; i < n; i++) {
      const q = bytes[i] | (bytes[i + n] << 8);
      prev[i % 3] += (q >>> 1) ^ -(q & 1);
      positions[i] = (prev[i % 3] / 65535 - 0.5) * size[i % 3];
    }
    let k = n * 2, high = 0;
    for (let i = 0; i < length; i++) {
      let diff = 0, shift = 0, byte;
      do { byte = bytes[k++]; diff |= (byte & 127) << shift; shift += 7; } while (byte & 128);
      indices[i] = high - diff;
      if (!diff) high++;
    }
    if (high !== count || k !== bytes.length) throw new Error("Mesh data is incomplete");
    return { positions, indices };
  }

  // Binary or ASCII STL -> { positions, indices, size }, vertices welded and centred on the
  // bounding box (the same frame as the packed meshes, so saved poses carry over).
  function parseSTL(buf) {
    const dv = new DataView(buf);
    let soup;
    const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(5, buf.byteLength)));
    if (buf.byteLength >= 84 && (84 + 50 * n === buf.byteLength || (84 + 50 * n <= buf.byteLength && head !== "solid"))) {
      soup = new Float32Array(n * 9);
      for (let t = 0; t < n; t++) for (let j = 0; j < 9; j++) soup[t * 9 + j] = dv.getFloat32(84 + t * 50 + 12 + j * 4, true);
    } else {
      const text = new TextDecoder().decode(buf);
      const out = [];
      const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
      let m;
      while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
      soup = new Float32Array(out.length - out.length % 9);
      soup.set(out.slice(0, soup.length));
    }
    if (!soup.length) throw new Error("No triangles in the file");
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < soup.length; i++) { const a = i % 3; if (soup[i] < lo[a]) lo[a] = soup[i]; if (soup[i] > hi[a]) hi[a] = soup[i]; }
    const centre = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2);
    const size = [0, 1, 2].map((a) => hi[a] - lo[a]);
    const map = new Map(), pos = [], idx = new Uint32Array(soup.length / 3);
    for (let v = 0; v < soup.length / 3; v++) {
      const x = soup[v * 3], y = soup[v * 3 + 1], z = soup[v * 3 + 2];
      const key = Math.round(x * 1e4) + "," + Math.round(y * 1e4) + "," + Math.round(z * 1e4);
      let id = map.get(key);
      if (id === undefined) { id = pos.length / 3; map.set(key, id); pos.push(x - centre[0], y - centre[1], z - centre[2]); }
      idx[v] = id;
    }
    return { positions: new Float32Array(pos), indices: idx, size };
  }

  // Turns the mesh (m = matrix()) into mesh.xyz and finds its place in the box.
  // depth = box D, the underside of the lid. Returns the shift that centres the rotated figure
  // over the bottom and rests its lowest point on the pad, its plan size w × h, its top
  // (height over the bottom), the highest point and the clearance under the lid.
  function place(mesh, m, pad, depth) {
    const p = mesh.positions;
    const v = mesh.xyz && mesh.xyz.length === p.length ? mesh.xyz : (mesh.xyz = new Float32Array(p.length));
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity, low = Infinity, high = -Infinity, peakIndex = 0;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const X = v[i] = m[0] * x + m[1] * y + m[2] * z;
      const Y = v[i + 1] = m[3] * x + m[4] * y + m[5] * z;
      const Z = v[i + 2] = m[6] * x + m[7] * y + m[8] * z;
      if (X < l) l = X; if (X > r) r = X; if (Y < b) b = Y; if (Y > t) t = Y;
      if (Z < low) low = Z;
      if (Z > high) { high = Z; peakIndex = i; }
    }
    const shift = [-(l + r) / 2, -(b + t) / 2, pad - low];
    const height = high - low + pad;
    const peak = [v[peakIndex] + shift[0], v[peakIndex + 1] + shift[1], height];
    return { shift, w: r - l, h: t - b, height, peak, clearance: depth - height };
  }

  // Exact size of the turned mesh (w across the box, h along it, height). Overwrites mesh.xyz.
  function meshExtent(mesh, m) {
    const p = place(mesh, m, 0, 0);
    return [p.w, p.h, p.height];
  }

  // Footprint of the part of the placed figure below the foam surface, as Clipper paths (µm).
  // fine: 50 px/mm (export), otherwise 12 px/mm (while a slider moves). Overwrites mesh.xyz.
  function project(mesh, pose, foam, fine) {
    const v = mesh.xyz, f = mesh.indices;
    const res = fine ? 50 : 12;
    const w = 2 * Math.ceil(pose.w * res / 2) + 8, h = 2 * Math.ceil(pose.h * res / 2) + 8;
    const mask = new Uint8Array(w * h);
    const [dx, dy, dz] = pose.shift;
    for (let i = 0; i < v.length; i += 3) {
      v[i] = (v[i] + dx) * res + w / 2 - 0.5;
      v[i + 1] = (v[i + 1] + dy) * res + h / 2 - 0.5;
      v[i + 2] += dz - foam;
    }
    function triangle(x, y, X, Y, u, s) {
      let a, b;
      if (Y < y) { a = x; x = X; X = a; b = y; y = Y; Y = b; }
      if (s < Y) { a = u; u = X; X = a; b = s; s = Y; Y = b; }
      if (Y < y) { a = x; x = X; X = a; b = y; y = Y; Y = b; }
      if (s === y) return;
      const slope = (u - x) / (s - y), top = (X - x) / (Y - y), bottom = (u - X) / (s - Y);
      for (let row = Math.max(0, Math.ceil(y)); row < s && row < h; row++) {
        const x1 = x + (row - y) * slope, x2 = row < Y ? x + (row - y) * top : X + (row - Y) * bottom;
        const start = Math.max(0, Math.ceil(Math.min(x1, x2))), end = Math.min(w, Math.ceil(Math.max(x1, x2))), base = row * w;
        for (let col = start; col < end; col++) mask[base + col] = 1;
      }
    }
    for (let i = 0; i < f.length; i += 3) {
      let a = f[i] * 3, b = f[i + 1] * 3, c = f[i + 2] * 3;
      const A = v[a + 2] <= 0, B = v[b + 2] <= 0, D = v[c + 2] <= 0;
      if (!A && !B && !D) continue;
      if (A && B && D) { triangle(v[a], v[a + 1], v[b], v[b + 1], v[c], v[c + 1]); continue; }
      // a becomes the vertex alone on its side of the foam surface.
      if (A === B) { const tmp = a; a = c; c = tmp; }
      else if (A === D) { const tmp = a; a = b; b = tmp; }
      const z = v[a + 2], tb = z / (z - v[b + 2]), tc = z / (z - v[c + 2]);
      const x = v[a] + (v[b] - v[a]) * tb, y = v[a + 1] + (v[b + 1] - v[a + 1]) * tb;
      const X = v[a] + (v[c] - v[a]) * tc, Y = v[a + 1] + (v[c + 1] - v[a + 1]) * tc;
      if (z <= 0) triangle(v[a], v[a + 1], x, y, X, Y);
      else { triangle(v[b], v[b + 1], v[c], v[c + 1], X, Y); triangle(v[b], v[b + 1], x, y, X, Y); }
    }
    fillHoles(mask, w, h);
    return trace(mask, w, h, res);
  }

  // The seat is only ever the outer outline: foam enclosed by the figure (the gap between a
  // handle and a bottle) can never stay in place, so every background pixel the border cannot
  // reach becomes solid. The mask has an empty margin, so pixel 0 is outside.
  function fillHoles(mask, w, h) {
    const stack = new Int32Array(w * h);
    let top = 0;
    mask[0] = 2; stack[top++] = 0;
    while (top) {
      const p = stack[--top], x = p % w;
      if (x > 0 && !mask[p - 1]) { mask[p - 1] = 2; stack[top++] = p - 1; }
      if (x < w - 1 && !mask[p + 1]) { mask[p + 1] = 2; stack[top++] = p + 1; }
      if (p >= w && !mask[p - w]) { mask[p - w] = 2; stack[top++] = p - w; }
      if (p < w * (h - 1) && !mask[p + w]) { mask[p + w] = 2; stack[top++] = p + w; }
    }
    for (let i = 0; i < mask.length; i++) mask[i] = mask[i] === 2 ? 0 : 1;
  }

  // Walks every pixel boundary keeping solid on the right. At diagonal contacts it takes the
  // right turn, so lobes that only touch at a corner stay separate.
  function trace(mask, w, h, res) {
    const step = [1, w, -1, -w], right = [0, -1, -w - 1, -w], seen = new Set(), rings = [];
    const factor = UNITS / res;
    let pixel = mask.indexOf(1);
    while (pixel !== -1) {
      const start = pixel + w;
      if (!seen.has(start)) {
        let p = start, d = 3;
        const ring = [];
        do {
          if (d === 3) seen.add(p);
          p += step[d];
          const turn = (d + 1) % 4, left = (d + 3) % 4;
          const next = !mask[p + right[d]] ? turn : mask[p + right[left]] ? left : d;
          if (next !== d) ring.push({ X: Math.round((p % w - w / 2) * factor), Y: Math.round((Math.floor(p / w) - h / 2) * factor) });
          d = next;
        } while (p !== start || d !== 3);
        if (Math.abs(C.Clipper.Area(ring)) > 0.01 * UNITS * UNITS) rings.push(simplify(ring, 1.45 * factor));
      }
      const gap = mask.indexOf(0, pixel);
      pixel = gap === -1 ? -1 : mask.indexOf(1, gap);
    }
    return C.Clipper.SimplifyPolygons(rings.filter((p) => p.length >= 3), C.PolyFillType.pftNonZero);
  }

  // Ramer–Douglas–Peucker over a closed outline.
  function simplify(path, tol) {
    const keep = [], points = [...path, path[0]];
    function arc(i, j) {
      const a = points[i], b = points[j], dx = b.X - a.X, dy = b.Y - a.Y, len = dx * dx + dy * dy || 1;
      let best = tol * tol, split = -1;
      for (let k = i + 1; k < j; k++) {
        const x = points[k].X - a.X, y = points[k].Y - a.Y;
        const t = Math.min(1, Math.max(0, (x * dx + y * dy) / len));
        const dist = (x - t * dx) ** 2 + (y - t * dy) ** 2;
        if (dist > best) { split = k; best = dist; }
      }
      if (split < 0) keep.push(a);
      else { arc(i, split); arc(split, j); }
    }
    arc(0, path.length);
    return keep;
  }

  // The laser path: the footprint moved inward by inset mm on every side.
  function toolpath(raw, inset) {
    if (!inset) return raw;
    const offset = new C.ClipperOffset(2, 12), out = [];
    offset.AddPaths(raw.map((p) => p.slice()), C.JoinType.jtRound, C.EndType.etClosedPolygon);
    offset.Execute(out, -Math.round(inset * UNITS));
    return out.filter((p) => Math.abs(C.Clipper.Area(p)) > 0.01 * UNITS * UNITS);
  }

  const loops = (paths) => paths.map((ring) => ring.map((p) => [p.X / UNITS, p.Y / UNITS]));
  function bounds(paths) {
    if (!paths.length) return [0, 0];
    const b = C.Clipper.GetBounds(paths);
    return [(b.right - b.left) / UNITS, (b.bottom - b.top) / UNITS];
  }
  const area = (ring) => C.Clipper.Area(ring) / UNITS / UNITS;
  const inside = (paths, blank) =>
    paths.every((p) => p.every(({ X, Y }) => Math.abs(X) < UNITS * blank[0] / 2 && Math.abs(Y) < UNITS * blank[1] / 2));

  // Plan coordinates (y up) -> SVG coordinates of the blank (origin in its top left corner).
  function pathData(paths, blank) {
    return loops(paths).map((p) => "M" + p.map(([x, y]) => `${+(x + blank[0] / 2).toFixed(3)},${+(blank[1] / 2 - y).toFixed(3)}`).join("L") + "Z").join("");
  }

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // 1:1 SVG in mm: one group, the seat first, then the outline of the blank. No labels.
  function svg(paths, blank, meta) {
    const [w, h] = blank;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
  <title>${esc(meta.title)}</title>
  <desc>${esc(meta.desc)}</desc>
  <g id="lodgement" fill="none" stroke="#000000" stroke-width="0.0762">
    <path id="seat" d="${pathData(paths, blank)}"/>
    <rect id="blank" width="${w}" height="${h}"/>
  </g>
</svg>`;
  }

  // Plan size of the figure's bounding box at the given angles (w across the box, h along it,
  // height). Only a bound: a turned figure is often much smaller than its turned bounding box.
  function extent(size, m) {
    const e = [0, 0, 0];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) e[r] += Math.abs(m[r * 3 + c]) * size[c];
    return e;
  }

  // Whether a figure of this plan size and height fits a box (width between the inserts).
  const fits = (e, pad, box) => e[0] <= box.W - 2 * box.t && e[1] <= box.H && e[2] + pad <= box.D;

  return { UNITS, DEFAULTS, LIMITS, blankFor, matrix, decodeMesh, parseSTL, place, project, toolpath, loops, bounds, area,
    inside, pathData, svg, extent, meshExtent, fits };
});
