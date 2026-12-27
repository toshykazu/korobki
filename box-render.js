// 3D preview of the box: turns the pieces of box-geometry.js into triangle meshes and draws
// them with WebGL. buildMesh / pick are pure (node: require), createRenderer needs a canvas.
//
// Visibility is decided per pixel by the depth buffer. Until 2026-12 the preview was SVG:
// whole polygons were sorted by their mean depth and painted back to front. No such order
// is right for large faces that overlap in depth, so it jumped as the box turned: the TORN
// letters landed under or over the engraved band one by one, hidden edges and the end of
// the lid showed through the walls. Do not bring polygon sorting back in any form.
//
// Draw order (see draw()): plywood faces, opaque, writing depth -> plywood edge lines ->
// the lid, blended, tested against depth but not writing it: far faces, band, letters, near
// faces, lines. The lid is convex, so that order is exact from any side.
//
// The mesh is built from the model as drawn, cut allowance included, the same one the piece
// card and the export use: every parameter of the panel must change the picture. With an
// ordinary kerf the pieces therefore sink into each other by kerf/2 and the lines of a tab
// and its slot run as a pair 0.1-0.2 mm apart; that is the drawing, not a rendering fault.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/earcut.min.js"));
  else root.BoxRender = factory(root.earcut);
})(typeof self !== "undefined" ? self : this, function (earcutLib) {
  "use strict";

  const earcut = earcutLib.default || earcutLib;

  // A corner sharper than this gets its own edge line and flat shading; a gentler one is
  // part of a curve (rounded corner, letter outline) and is shaded smoothly.
  const SHARP_COS = Math.cos(35 * Math.PI / 180);
  const FACE_STRIDE = 7; // x y z, nx ny nz, kind (0 = flat face of the sheet, 1 = cut edge)
  const LINE_STRIDE = 7; // x y z of this end, x y z of the other end, side

  function roundedRectPts(rr, seg = 8) {
    const { x, y, w, h, r } = rr;
    const pts = [];
    const corner = (cx, cy, a0) => {
      for (let i = 0; i <= seg; i++) {
        const a = a0 + (i / seg) * Math.PI / 2;
        pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    };
    corner(x + w - r, y + r, -Math.PI / 2);
    corner(x + w - r, y + h - r, 0);
    corner(x + r, y + h - r, Math.PI / 2);
    corner(x + r, y + r, Math.PI);
    return pts;
  }

  // SVG path data (the subset the TORN lettering uses) -> closed rings of points.
  function flattenPathD(d, scale, ox, oy, curveSeg = 8) {
    const tok = d.match(/[a-zA-Z]|-?[\d.]+(?:e-?\d+)?/g);
    const subs = [];
    let cur = [], x = 0, y = 0, sx = 0, sy = 0, cmd = null, i = 0;
    const num = () => parseFloat(tok[i++]);
    const pt = () => cur.push([ox + x * scale, oy + y * scale]);
    const bez = (c) => {
      for (let k = 1; k <= curveSeg; k++) {
        const u = k / curveSeg, w = 1 - u;
        let px, py;
        if (c.length === 4) {
          px = w * w * w * c[0][0] + 3 * w * w * u * c[1][0] + 3 * w * u * u * c[2][0] + u * u * u * c[3][0];
          py = w * w * w * c[0][1] + 3 * w * w * u * c[1][1] + 3 * w * u * u * c[2][1] + u * u * u * c[3][1];
        } else {
          px = w * w * c[0][0] + 2 * w * u * c[1][0] + u * u * c[2][0];
          py = w * w * c[0][1] + 2 * w * u * c[1][1] + u * u * c[2][1];
        }
        cur.push([ox + px * scale, oy + py * scale]);
      }
    };
    while (i < tok.length) {
      if (/[a-zA-Z]/.test(tok[i])) {
        cmd = tok[i++];
        if (cmd === "z" || cmd === "Z") {
          if (cur.length) subs.push(cur);
          cur = []; x = sx; y = sy;
        }
        continue;
      }
      switch (cmd) {
        case "m": x += num(); y += num(); if (cur.length) subs.push(cur); cur = []; sx = x; sy = y; pt(); cmd = "l"; break;
        case "M": x = num(); y = num(); if (cur.length) subs.push(cur); cur = []; sx = x; sy = y; pt(); cmd = "L"; break;
        case "l": x += num(); y += num(); pt(); break;
        case "L": x = num(); y = num(); pt(); break;
        case "h": x += num(); pt(); break;
        case "H": x = num(); pt(); break;
        case "v": y += num(); pt(); break;
        case "V": y = num(); pt(); break;
        case "c": { const a = [[x, y], [x + num(), y + num()], [x + num(), y + num()], null]; x += num(); y += num(); a[3] = [x, y]; bez(a); break; }
        case "q": { const a = [[x, y], [x + num(), y + num()], null]; x += num(); y += num(); a[2] = [x, y]; bez(a); break; }
        default: i++;
      }
    }
    if (cur.length) subs.push(cur);
    // A subpath closed by "z" may repeat its first point: drop the duplicate.
    for (const s of subs) {
      const a = s[0], b = s[s.length - 1];
      if (s.length > 1 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) s.pop();
    }
    return subs;
  }

  function ringArea(ring) {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }

  function pointInRing(pt, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) &&
          pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  // Sorts the subpaths of a glyph outline into shapes: a ring nested in an odd number of
  // other rings is a hole (the counter of O or R) of the smallest ring around it.
  function groupRings(rings) {
    const info = rings.map((ring, i) => {
      const around = [];
      rings.forEach((other, k) => { if (k !== i && pointInRing(ring[0], other)) around.push(k); });
      return { ring, around };
    });
    const shapes = new Map();
    info.forEach((it, i) => { if (it.around.length % 2 === 0) shapes.set(i, { outer: it.ring, holes: [] }); });
    info.forEach((it) => {
      if (it.around.length % 2 === 0) return;
      let parent = -1, best = Infinity;
      for (const k of it.around) {
        const a = Math.abs(ringArea(rings[k]));
        if (shapes.has(k) && a < best) { best = a; parent = k; }
      }
      if (parent >= 0) shapes.get(parent).holes.push(it.ring);
    });
    return [...shapes.values()];
  }

  // Triangulates a flat shape with holes; returns triples of [x, y] points.
  function triangulate(outer, holes) {
    const flat = [], holeIdx = [], pts = [];
    const add = (ring) => { for (const q of ring) { flat.push(q[0], q[1]); pts.push(q); } };
    add(outer);
    for (const h of holes || []) { holeIdx.push(pts.length); add(h); }
    const idx = earcut(flat, holeIdx);
    return idx.map((k) => pts[k]);
  }

  // Unit normals of a ring's edges and corners, pointing away from the material:
  // out of an outline, into a hole. corner[i] is null where the corner is sharp.
  function ringNormals(ring, isHole) {
    const n = ring.length;
    const s = (ringArea(ring) >= 0 ? 1 : -1) * (isHole ? -1 : 1);
    const edge = ring.map((a, i) => {
      const b = ring[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      return [s * dy / len, -s * dx / len];
    });
    const corner = ring.map((a, i) => {
      const n1 = edge[(i + n - 1) % n], n2 = edge[i];
      if (n1[0] * n2[0] + n1[1] * n2[1] < SHARP_COS) return null;
      const mx = n1[0] + n2[0], my = n1[1] + n2[1], len = Math.hypot(mx, my) || 1;
      return [mx / len, my / len];
    });
    return { edge, corner };
  }

  // model + placements of box-geometry.js -> meshes in world coordinates (mm).
  // Per piece: faces (triangles), edges (line segments), and for the lid its engraving.
  function buildMesh(m, places) {
    const pieces = [];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];

    for (const pl of places) {
      const pc = pl.piece, th = pl.th;
      const map = (q, d) => {
        const p = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          p[k] = pl.origin[k] + pl.u[k] * q[0] + pl.v[k] * q[1] + pl.ext[k] * d + pl.offset[k];
          if (p[k] < lo[k]) lo[k] = p[k];
          if (p[k] > hi[k]) hi[k] = p[k];
        }
        return p;
      };
      const dir = (n2) => [0, 1, 2].map((k) => pl.u[k] * n2[0] + pl.v[k] * n2[1]);
      const faces = [], edges = [];
      const vert = (p, n, kind) => faces.push(p[0], p[1], p[2], n[0], n[1], n[2], kind);
      const seg = (a, b, to = edges) => to.push(a[0], a[1], a[2], b[0], b[1], b[2]);

      const outline = pc.pts ? pc.pts : roundedRectPts(pc.rounded);
      const holes = (pc.holes || []).map((h) => roundedRectPts(h));
      const tris = triangulate(outline, holes);
      const up = pl.ext, down = pl.ext.map((c) => -c);
      for (const q of tris) vert(map(q, 0), down, 0);
      for (const q of tris) vert(map(q, th), up, 0);

      const rim = (ring, isHole) => {
        const nr = ringNormals(ring, isHole);
        const n = ring.length;
        for (let i = 0; i < n; i++) {
          const k = (i + 1) % n;
          const a0 = map(ring[i], 0), a1 = map(ring[i], th), b0 = map(ring[k], 0), b1 = map(ring[k], th);
          const na = dir(nr.corner[i] || nr.edge[i]), nb = dir(nr.corner[k] || nr.edge[i]);
          vert(a0, na, 1); vert(b0, nb, 1); vert(b1, nb, 1);
          vert(a0, na, 1); vert(b1, nb, 1); vert(a1, na, 1);
          seg(a0, b0); seg(a1, b1);
          if (!nr.corner[i]) seg(a0, a1);
        }
      };
      rim(outline, false);
      holes.forEach((h) => rim(h, true));

      const piece = { id: pc.id, material: pc.material, faces: new Float32Array(faces), edges: segmentsToQuads(edges) };

      if (pc.strip) {
        // The engraving lies exactly in the lid's upper surface; the lid's own faces write no
        // depth, so nothing fights with it.
        const flat = (shapes) => {
          const f = [], e = [];
          for (const sh of shapes) {
            for (const q of triangulate(sh.outer, sh.holes)) { const p = map(q, th); f.push(p[0], p[1], p[2], up[0], up[1], up[2], 0); }
            for (const ring of [sh.outer, ...sh.holes])
              ring.forEach((q, i) => seg(map(q, th), map(ring[(i + 1) % ring.length], th), e));
          }
          return { faces: new Float32Array(f), edges: segmentsToQuads(e) };
        };
        const s = pc.strip;
        piece.strip = flat([{ outer: [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]], holes: [] }]);
        piece.letters = flat(groupRings(flattenPathD(pc.torn.d, pc.torn.scale, pc.torn.x, pc.torn.y)));
      }
      pieces.push(piece);
    }

    const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    return { pieces, center, radius };
  }

  // Each segment becomes a quad that the vertex shader widens on screen (WebGL draws lines
  // one pixel wide whatever lineWidth says): both ends are
  // sent with the opposite end attached, plus the side of the line the vertex is on.
  function segmentsToQuads(segs) {
    const out = new Float32Array(segs.length / 6 * 6 * LINE_STRIDE);
    let o = 0;
    const put = (s, a, b, side) => {
      out[o++] = segs[s + a]; out[o++] = segs[s + a + 1]; out[o++] = segs[s + a + 2];
      out[o++] = segs[s + b]; out[o++] = segs[s + b + 1]; out[o++] = segs[s + b + 2];
      out[o++] = side;
    };
    for (let s = 0; s < segs.length; s += 6) {
      put(s, 0, 3, 1); put(s, 0, 3, -1); put(s, 3, 0, -1);
      put(s, 0, 3, -1); put(s, 3, 0, 1); put(s, 3, 0, -1);
    }
    return out;
  }

  // Nearest piece hit by a ray, or null. The engraving is part of the lid.
  function pick(mesh, origin, direction) {
    let best = Infinity, id = null;
    const [ox, oy, oz] = origin, [dx, dy, dz] = direction;
    for (const piece of mesh.pieces) {
      const f = piece.faces;
      for (let i = 0; i < f.length; i += 3 * FACE_STRIDE) {
        const ax = f[i], ay = f[i + 1], az = f[i + 2];
        const e1x = f[i + 7] - ax, e1y = f[i + 8] - ay, e1z = f[i + 9] - az;
        const e2x = f[i + 14] - ax, e2y = f[i + 15] - ay, e2z = f[i + 16] - az;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (t > 1e-6 && t < best) { best = t; id = piece.id; }
      }
    }
    return id;
  }

  const FACE_VS = `
    attribute vec3 aPos;
    attribute vec3 aNormal;
    attribute float aKind;
    uniform mat4 uMVP;
    uniform vec3 uEye;
    uniform vec3 uLight;
    varying float vLam;
    varying float vAway;
    varying float vKind;
    void main() {
      gl_Position = uMVP * vec4(aPos, 1.0);
      vLam = abs(dot(aNormal, uLight));
      vAway = dot(aNormal, aPos - uEye);
      vKind = aKind;
    }`;
  const FACE_FS = `
    precision mediump float;
    uniform vec4 uColor;      // rgb, alpha of the flat faces
    uniform float uEdgeAlpha; // alpha of the cut edges
    uniform float uShade;     // how much the light direction darkens the colour
    uniform float uSide;      // 0 = everything, 1 = only faces turned away from the eye, -1 = only towards
    varying float vLam;
    varying float vAway;
    varying float vKind;
    void main() {
      if (uSide * vAway < 0.0) discard;
      float l = 1.0 - uShade * (1.0 - vLam);
      gl_FragColor = vec4(uColor.rgb * l, mix(uColor.a, uEdgeAlpha, step(0.5, vKind)));
    }`;
  const LINE_VS = `
    attribute vec3 aPos;
    attribute vec3 aOther;
    attribute float aSide;
    uniform mat4 uMVP;
    uniform vec2 uHalfView; // half of the viewport, device px
    uniform float uHalfWidth; // device px
    uniform float uNear;
    void main() {
      vec4 p = uMVP * vec4(aPos, 1.0);
      vec4 q = uMVP * vec4(aOther, 1.0);
      // w is the distance in front of the eye: cut the segment at the near plane, otherwise
      // its direction on screen is meaningless once one end is behind the eye.
      if (p.w < uNear && q.w > uNear) p = mix(p, q, (uNear - p.w) / (q.w - p.w));
      else if (q.w < uNear && p.w > uNear) q = mix(q, p, (uNear - q.w) / (p.w - q.w));
      vec2 d = p.xy / p.w * uHalfView - q.xy / q.w * uHalfView;
      float len = length(d);
      d = len > 1e-5 ? d / len : vec2(1.0, 0.0);
      vec2 off = (vec2(-d.y, d.x) * aSide + d) * uHalfWidth; // sideways, and a square cap past the end
      p.xy += off / uHalfView * p.w;
      gl_Position = p;
    }`;
  const LINE_FS = `
    precision mediump float;
    uniform vec4 uColor;
    void main() { gl_FragColor = uColor; }`;

  const rgb = (r, g, b, a = 1) => [r / 255, g / 255, b / 255, a];
  const LOOK = {
    paper: rgb(246, 242, 234),
    ply: rgb(217, 195, 154), plyHot: rgb(214, 152, 108),
    plyLine: rgb(74, 63, 51), plyLineHot: rgb(163, 54, 18),
    acrylic: rgb(126, 178, 188, 0.32), acrylicEdgeAlpha: 0.55,
    acrylicLine: rgb(23, 72, 82, 0.65), acrylicLineHot: rgb(200, 69, 27, 0.9),
    strip: rgb(255, 255, 255, 0.42), stripLine: rgb(23, 72, 82, 0.5),
    letters: rgb(20, 50, 58, 0.5), lettersLine: rgb(20, 50, 58, 0.8),
    light: [0.45, -0.6, 0.75],
  };

  // canvas -> { setMesh(mesh), draw(view, hot), onrestore }.
  // view = { eye, right, up, fwd (unit vectors), f (focal length, CSS px), width, height (CSS px) }.
  function createRenderer(canvas) {
    const opts = { alpha: false, antialias: true, depth: true, stencil: false };
    const gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts);
    if (!gl) return null;

    let faceProg, lineProg, mesh = null, buffers = [];
    const api = { setMesh, draw, onrestore: null };

    function program(vs, fs, attribs, uniforms) {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
        return sh;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
      attribs.forEach((name, i) => gl.bindAttribLocation(prog, i, name));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(prog));
      const u = {};
      for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
      return { prog, u };
    }

    function init() {
      faceProg = program(FACE_VS, FACE_FS, ["aPos", "aNormal", "aKind"],
        ["uMVP", "uEye", "uLight", "uColor", "uEdgeAlpha", "uShade", "uSide"]);
      lineProg = program(LINE_VS, LINE_FS, ["aPos", "aOther", "aSide"],
        ["uMVP", "uHalfView", "uHalfWidth", "uNear", "uColor"]);
      for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
      buffers = [];
      if (mesh) upload();
    }

    function upload() {
      for (const b of buffers) gl.deleteBuffer(b);
      buffers = [];
      const buf = (data, stride) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        buffers.push(b);
        return { b, n: data.length / stride };
      };
      const part = (src) => ({ faces: buf(src.faces, FACE_STRIDE), edges: buf(src.edges, LINE_STRIDE) });
      mesh.gpu = mesh.pieces.map((pc) => Object.assign(part(pc), {
        id: pc.id, material: pc.material,
        strip: pc.strip && part(pc.strip), letters: pc.letters && part(pc.letters),
      }));
    }

    function setMesh(next) {
      mesh = next;
      if (!gl.isContextLost()) upload();
    }

    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => { init(); if (api.onrestore) api.onrestore(); });
    init();

    function draw(view, hot) {
      if (!mesh || gl.isContextLost()) return;
      const dpr = window.devicePixelRatio || 1;
      const pw = Math.max(1, Math.round(view.width * dpr)), ph = Math.max(1, Math.round(view.height * dpr));
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

      // Depth range: just around the scene, so the depth buffer keeps its precision.
      const { eye, right, up, fwd } = view;
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const zc = dot(fwd, mesh.center) - dot(fwd, eye);
      const near = Math.max(zc - mesh.radius, mesh.radius / 400), far = Math.max(zc + mesh.radius, near * 2);
      const A = (far + near) / (far - near), B = -2 * far * near / (far - near);
      const sx = 2 * view.f / view.width, sy = 2 * view.f / view.height;
      const er = dot(right, eye), eu = dot(up, eye), ef = dot(fwd, eye);
      // The same camera as project() in index.html, which places the dimension lines in the
      // SVG above the canvas: change both together.
      const mvp = new Float32Array([
        sx * right[0], sy * up[0], A * fwd[0], fwd[0],
        sx * right[1], sy * up[1], A * fwd[1], fwd[1],
        sx * right[2], sy * up[2], A * fwd[2], fwd[2],
        -sx * er, -sy * eu, -A * ef + B, -ef,
      ]);
      const ll = Math.hypot(...LOOK.light);

      gl.viewport(0, 0, pw, ph);
      gl.clearColor(LOOK.paper[0], LOOK.paper[1], LOOK.paper[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      // Faces sit a little behind their own outline, so the lines on them are never half-buried.
      gl.polygonOffset(2, 2);

      const faces = (part, color, shade, side, edgeAlpha) => {
        if (!part.faces.n) return;
        gl.useProgram(faceProg.prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, part.faces.b);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FACE_STRIDE * 4, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, FACE_STRIDE * 4, 12);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, FACE_STRIDE * 4, 24);
        gl.uniformMatrix4fv(faceProg.u.uMVP, false, mvp);
        gl.uniform3fv(faceProg.u.uEye, eye);
        gl.uniform3f(faceProg.u.uLight, LOOK.light[0] / ll, LOOK.light[1] / ll, LOOK.light[2] / ll);
        gl.uniform4fv(faceProg.u.uColor, color);
        gl.uniform1f(faceProg.u.uEdgeAlpha, edgeAlpha == null ? color[3] : edgeAlpha);
        gl.uniform1f(faceProg.u.uShade, shade);
        gl.uniform1f(faceProg.u.uSide, side);
        gl.drawArrays(gl.TRIANGLES, 0, part.faces.n);
      };
      const lines = (part, color, width) => {
        if (!part.edges.n) return;
        gl.useProgram(lineProg.prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, part.edges.b);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, LINE_STRIDE * 4, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, LINE_STRIDE * 4, 12);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, LINE_STRIDE * 4, 24);
        gl.uniformMatrix4fv(lineProg.u.uMVP, false, mvp);
        gl.uniform2f(lineProg.u.uHalfView, pw / 2, ph / 2);
        gl.uniform1f(lineProg.u.uHalfWidth, Math.max(1, width * dpr) / 2);
        gl.uniform1f(lineProg.u.uNear, near);
        gl.uniform4fv(lineProg.u.uColor, color);
        gl.drawArrays(gl.TRIANGLES, 0, part.edges.n);
      };
      const isHot = (pc) => hot && hot.has(pc.id);

      // 1. Plywood: opaque, writes depth.
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      for (const pc of mesh.gpu) if (pc.material !== "acrylic") faces(pc, isHot(pc) ? LOOK.plyHot : LOOK.ply, 0.38, 0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      for (const pc of mesh.gpu)
        if (pc.material !== "acrylic") lines(pc, isHot(pc) ? LOOK.plyLineHot : LOOK.plyLine, isHot(pc) ? 1.1 : 0.8);

      // 2. Acrylic: blended over the plywood, hidden by it through the depth test, but writes
      // no depth itself. The lid is convex, so far faces, engraving, near faces is the exact
      // back-to-front order from any side.
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      for (const pc of mesh.gpu) {
        if (pc.material !== "acrylic") continue;
        faces(pc, LOOK.acrylic, 0, 1, LOOK.acrylicEdgeAlpha);
        if (pc.strip) { faces(pc.strip, LOOK.strip, 0, 0); lines(pc.strip, LOOK.stripLine, 0.6); }
        if (pc.letters) { faces(pc.letters, LOOK.letters, 0, 0); lines(pc.letters, LOOK.lettersLine, 0.6); }
        faces(pc, LOOK.acrylic, 0, -1, LOOK.acrylicEdgeAlpha);
        lines(pc, isHot(pc) ? LOOK.acrylicLineHot : LOOK.acrylicLine, isHot(pc) ? 1.3 : 0.8);
      }
      gl.depthMask(true);
    }

    return api;
  }

  return { buildMesh, pick, createRenderer, groupRings, flattenPathD, roundedRectPts, ringArea, FACE_STRIDE };
});
