// 3D view of the lodgement page (lodgement.html): the box, the foam block with the seat cut
// out, the figure and a gyroscope that turns the whole view. Three.js (vendor/three.min.js,
// global THREE), browser only.
//
// The box is built from BoxGeometry.placements() of the chosen size, like the configurator,
// at nominal size (no cut allowance: the lodgement does not depend on the plywood kerf).
// Scene frame: three.js Y is the plan's +Y (the back of the box, away from the slot), so the
// box model's y (from the back wall towards the front) is flipped; Z is up, as in
// lodgement-geometry.js.
(function (root) {
  "use strict";
  const T = root.THREE;
  const deg = Math.PI / 180;

  function texture(wood) {
    const n = 512, c = document.createElement("canvas");
    c.width = c.height = n;
    const ctx = c.getContext("2d"), image = ctx.createImageData(n, n);
    let seed = 198;
    const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
    for (let y = 0; y < n; y++) {
      let grain = random() * 28;
      for (let x = 0; x < n; x++) {
        if (random() < 0.03) grain = random() * 28;
        const s = wood ? 193 + grain + random() * 28 : 115 + 135 * Math.pow(random(), 1.6);
        image.data.set([s, s, s, 255], (y * n + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
    const tex = new T.CanvasTexture(c);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.setScalar(1 / (wood ? 65 : 44));
    tex.anisotropy = 4;
    return tex;
  }
  const material = (color, opts) => new T.MeshStandardMaterial(Object.assign({ color, roughness: 0.84 }, opts));
  const points = (arr) => arr.map(([x, y]) => new T.Vector2(x, y));
  const polygon = (arr) => new T.Shape(points(arr));
  function rounded({ x, y, w, h, r }) {
    const s = new T.Shape();
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
    s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    return s;
  }
  const extrude = (shape, depth, mat) => new T.Mesh(new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8 }), mat);
  const edges = (mesh, mat) => mesh.add(new T.LineSegments(new T.EdgesGeometry(mesh.geometry, 25), mat));
  function dispose(group) {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    group.clear();
  }

  const woodMap = () => texture(true);
  function buildBox(frame, lid, box) {
    // The lid group lives inside the box group (hidden with it); clearing the box detaches it.
    dispose(frame); dispose(lid); frame.add(lid);
    const map = woodMap();
    const stained = material(0x3a3c42, { map, bumpMap: map, bumpScale: 0.15, side: T.DoubleSide });
    const edge = material(0x855e42, { map, side: T.DoubleSide });
    const trim = new T.LineBasicMaterial({ color: 0x161c24, transparent: true, opacity: 0.53 });
    const glass = new T.MeshBasicMaterial({ color: 0xdaf3ff, transparent: true, opacity: 0.042, depthWrite: false });
    for (const { piece, th, u, v, ext, origin } of box.places) {
      const { rounded: rect, pts, holes, strip, torn } = piece;
      const face = rect ? rounded(rect) : polygon(pts);
      if (holes) face.holes = holes.map(rounded);
      const part = extrude(face, th, rect ? glass : [stained, edge]);
      const basis = ([x, y, z]) => new T.Vector3(x, -y, z);
      part.applyMatrix4(new T.Matrix4().makeBasis(basis(u), basis(v), basis(ext)));
      part.position.copy(basis(origin)).add(new T.Vector3(-box.W / 2, box.H / 2, 0));
      edges(part, trim);
      if (!rect) { frame.add(part); continue; }
      lid.add(part);
      // The engraved band with the TORN letters, as a texture on the lid.
      const c = document.createElement("canvas");
      c.width = 1200; c.height = Math.round(1200 * strip.h / strip.w);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "rgba(174,184,192,.38)"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.scale(c.width / strip.w, c.height / strip.h);
      ctx.translate(torn.x - strip.x, torn.y - strip.y); ctx.scale(torn.scale, torn.scale);
      ctx.fillStyle = "rgba(34,40,46,.9)"; ctx.fill(new Path2D(torn.d), "evenodd");
      const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
      const label = new T.Mesh(new T.PlaneGeometry(strip.w, strip.h),
        new T.MeshBasicMaterial({ map: tex, transparent: true, side: T.DoubleSide, depthWrite: false }));
      // The lid's plane: its origin in the box frame, then the band's centre on it.
      const o = part.position;
      label.position.set(o.x + strip.x + strip.w / 2, o.y - (strip.y + strip.h / 2), o.z + th + 0.01);
      label.renderOrder = 8; lid.add(label);
    }
  }

  // The gyroscope: three rings aligned with the screen turn the whole view about one screen
  // axis each; the little box in the middle follows the display's orientation.
  const RINGS = {
    X: { radius: [25, 56], handle: [0, -56], cursor: "ns-resize", hint: "↕ тяните вверх-вниз" },
    Y: { radius: [56, 25], handle: [56, 0], cursor: "ew-resize", hint: "↔ тяните влево-вправо" },
    Z: { radius: [73, 73], handle: [-51.62, 51.62], cursor: "grab", hint: "↻ тяните по кругу" },
  };
  const CAPTION = "Повернуть вид";
  const cubeVerts = Array.from({ length: 8 }, (_, i) => new T.Vector3(i & 1 ? 13 : -13, i & 2 ? 13 : -13, i & 4 ? 9 : -9));
  const cubeFaces = [[0, 2, 3, 1], [0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [4, 5, 7, 6]];
  function createGyro(host, spin, home) {
    const rings = Object.entries(RINGS).map(([id, { radius: [rx, ry], handle: [x, y], cursor }]) => {
      const help = `${id}: тяните, клик — 15°, Shift-клик — обратно, стрелки — 1°`;
      return `<g data-axis="${id}" style="cursor:${cursor}" role="button" aria-label="${help}" tabindex="0">
        <title>${help}</title>
        <ellipse class="hit" rx="${rx}" ry="${ry}"/><ellipse class="track" rx="${rx}" ry="${ry}"/>
        <circle class="hit" cx="${x}" cy="${y}" r="13"/><circle class="knob" cx="${x}" cy="${y}" r="13"/>
        <text x="${x}" y="${y + 5}">${id}</text></g>`;
    });
    host.innerHTML = `<svg viewBox="-88 -88 176 176" role="group" aria-label="${CAPTION}">
      <circle class="plate" r="79"/>${rings.reverse().join("")}
      <g class="compass" role="button" tabindex="0" aria-label="Исходный вид"><title>Исходный вид</title>
      <circle r="20" fill="transparent"/><g class="model"></g></g></svg><span>${CAPTION}</span>`;
    const cube = host.querySelector(".model"), label = host.querySelector("span"), compass = host.querySelector(".compass");
    compass.onclick = home;
    compass.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); home(); } };
    function sync(q) {
      const v = cubeVerts.map((p) => p.clone().applyQuaternion(q));
      const pt = ({ x, y }) => `${x.toFixed(2)},${(-y).toFixed(2)}`;
      cube.innerHTML = cubeFaces.map((ids, id) => ({ id, p: ids.map((i) => v[i]) }))
        .filter(({ p: [a, b, c] }) => (b.x - a.x) * (c.y - a.y) > (b.y - a.y) * (c.x - a.x))
        .map(({ p, id }) => {
          const fill = ["#64747d", "#8b9ca2", "#8b9ca2", "#637580", "#c4d0d2", "#f5fbf9"][id];
          const win = id === 5 ? `<polygon fill="#c8451b" points="${p.map((q, i) => pt(q.clone().lerp(p[(i + 2) % 4], 0.17))).join(" ")}"/>` : "";
          return `<polygon points="${p.map(pt).join(" ")}" fill="${fill}"/>${win}`;
        }).join("");
    }
    let drag = null;
    for (const ring of host.querySelectorAll("[data-axis]")) {
      const axis = ring.dataset.axis;
      const step = (e) => spin(axis, (e.shiftKey ? -15 : 15) * deg);
      ring.onpointerenter = () => { if (!drag) label.textContent = RINGS[axis].hint; };
      ring.onpointerleave = () => { if (!drag) label.textContent = CAPTION; };
      ring.onkeydown = (e) => {
        const dir = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (dir) spin(axis, dir * (e.shiftKey ? 15 : 1) * deg);
        else if (e.key === " " || e.key === "Enter") step(e);
        else return;
        e.preventDefault();
      };
      ring.onclick = (e) => { if (e.detail === 0) step(e); };
      ring.onpointerdown = (e) => {
        if (drag || e.button !== 0) return;
        const rect = host.querySelector("svg").getBoundingClientRect();
        const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2, x = e.clientX - cx, y = e.clientY - cy;
        drag = { id: e.pointerId, cx, cy, x, y, angle: 0, active: false, sx: x, sy: y };
        ring.setPointerCapture(e.pointerId);
        ring.classList.add("held"); host.classList.add("turning");
        label.textContent = `${axis} · 0°`;
      };
      ring.onpointermove = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const x = e.clientX - drag.cx, y = e.clientY - drag.cy;
        if (!drag.active && Math.hypot(x - drag.sx, y - drag.sy) < 3) return;
        drag.active = true;
        let delta = 0;
        if (axis === "Z") {
          if (Math.min(Math.hypot(x, y), Math.hypot(drag.x, drag.y)) > 8) delta = Math.atan2(x * drag.y - y * drag.x, x * drag.x + y * drag.y);
        } else delta = (axis === "X" ? y - drag.y : x - drag.x) * deg * 0.75;
        drag.x = x; drag.y = y;
        if (e.shiftKey) delta *= 0.2;
        drag.angle += delta;
        spin(axis, delta);
        label.textContent = `${axis} · ${Math.round(drag.angle / deg)}°`;
      };
      const end = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const tap = !drag.active && e.type === "pointerup";
        drag = null;
        ring.classList.remove("held"); host.classList.remove("turning");
        label.textContent = CAPTION;
        if (tap) step(e);
      };
      ring.onlostpointercapture = ring.onpointercancel = ring.onpointerup = end;
    }
    return sync;
  }

  // canvas, gyroscope host, <svg> for the lid clearance dimension ->
  // { setBox, setFigure, update, layers, setView, magnify }.
  function create(canvas, gyroHost, measure) {
    const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new T.Scene();
    const perspective = new T.PerspectiveCamera(32, 1, 1, 1400);
    const camera = perspective;
    let dist = 290;
    const world = new T.Group(), root = new T.Group();
    scene.add(world); world.add(root);
    const frame = new T.Group(), lid = new T.Group();
    root.add(frame); frame.add(lid);
    scene.add(new T.HemisphereLight(0xf2f7ff, 0xffe9d6, 1.09));
    for (const [x, y, z, power, color] of [[-85, 95, 75, 2.85, 0xfff5e0], [50, -10, 60, 0.7, 0xe4f6ff], [40, 60, -50, 2, 0xe1fbff]]) {
      const light = new T.DirectionalLight(color, power);
      light.position.set(x, y, z); scene.add(light);
    }
    const figurine = new T.Mesh(new T.BufferGeometry(), material(0xc8451b, { roughness: 0.55 }));
    figurine.matrixAutoUpdate = false; root.add(figurine);
    const foamGroup = new T.Group(); root.add(foamGroup);
    const grain = texture(false);
    const surface = material(0x505863, { map: grain, bumpMap: grain, bumpScale: 0.45 });
    const wall = material(0x272e36, { map: grain });
    const padMat = material(0x66707b, { map: grain });
    const line = new T.LineBasicMaterial({ color: 0xff9a47, transparent: true, depthTest: false, opacity: 0.97 });
    const wire = new T.LineBasicMaterial({ color: 0x243a4d, transparent: true, opacity: 0.36 });
    const profile = new T.Group(); root.add(profile);

    let box = null, zoom = 1, span = 166, view = "assembly", options = {}, yaw = 0, pitch = 0, measured = null, last = null;
    const orbitBase = new T.Quaternion();
    const axes = { X: new T.Vector3(1, 0, 0), Y: new T.Vector3(0, 1, 0), Z: new T.Vector3(0, 0, 1) };
    const syncGyro = createGyro(gyroHost, spin, () => setView(view));
    const [dimension, marker, value] = measure.children;

    function setBox(next) {
      box = next;
      buildBox(frame, lid, box);
      drawProfile();
      root.position.z = -box.D / 2;
      dist = 290 * Math.max(1, Math.max(box.W, box.H, box.D) / 110);
      setView(view);
    }
    // Side-view outlines of the bottom, the foam surface and the lid plane.
    function drawProfile() {
      dispose(profile);
      for (const z of [0, box.foam, box.D]) {
        profile.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(
          [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new T.Vector3(x * box.W / 2, y * box.H / 2, z))), wire));
      }
    }
    function setFigure(mesh) {
      figurine.geometry.dispose();
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(mesh.positions, 3));
      geo.setIndex(new T.BufferAttribute(mesh.indices, 1));
      geo.computeVertexNormals();
      figurine.geometry = geo;
      draw();
    }

    function draw() {
      renderer.render(scene, camera);
      const show = view === "profile" && measured && figurine.visible;
      measure.style.visibility = show ? "visible" : "hidden";
      if (!show) return;
      const { peak, clearance } = measured;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      // The physical segment from the highest point up to the lid, projected.
      const screen = (z) => {
        const p = new T.Vector3(peak[0], peak[1], z).applyMatrix4(root.matrixWorld).project(camera);
        return [(1 + p.x) * w / 2, (1 - p.y) * h / 2];
      };
      const [x, y] = screen(peak[2]), [u, v] = screen(box.D);
      const len = Math.hypot(u - x, v - y);
      const dx = len ? 6 * (y - v) / len : 6, dy = len ? 6 * (u - x) / len : 0;
      dimension.setAttribute("d", `M${x} ${y}L${u} ${v}M${u - dx} ${v - dy}L${u + dx} ${v + dy}`);
      marker.setAttribute("cx", x); marker.setAttribute("cy", y);
      const mid = (x + u) / 2;
      value.setAttribute("x", Math.min(w - 43, Math.max(43, mid + (mid > w / 2 ? -49 : 49))));
      value.setAttribute("y", Math.min(h - 8, Math.max(18, (y + v) / 2 + 4)));
      value.textContent = `${clearance.toFixed(2).replace(".", ",")} мм`;
      measure.classList.toggle("overlap", clearance < 0);
    }
    function resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const unit = span / (2 * Math.min(w, h) * zoom);
      camera.position.z = dist;
      camera.far = dist * 4;
      camera.aspect = w / h;
      camera.fov = 2 * Math.atan(h * unit / dist) / deg;
      camera.updateProjectionMatrix(); renderer.setSize(w, h, false); draw();
    }
    new ResizeObserver(resize).observe(canvas);

    function layers(opts) {
      options = opts;
      const side = view === "profile", ghost = opts.xray || side;
      frame.visible = !side && opts.box; lid.visible = opts.lid;
      profile.visible = side; figurine.visible = opts.figure;
      for (const m of [surface, wall]) {
        m.transparent = ghost; m.opacity = ghost ? (m === wall ? 0.17 : 0.38) : 1;
        m.depthWrite = !ghost; m.needsUpdate = true;
      }
      line.visible = ghost || !opts.figure;
      draw();
    }
    function setView(mode) {
      view = mode; zoom = 1;
      const size = box ? Math.max(box.W, box.H) : 99.4;
      span = 166 * size / 99.4;
      pitch = mode === "assembly" ? -0.5 : 0;
      yaw = mode === "assembly" ? 0.3 : 0;
      orbitBase.setFromAxisAngle(axes.X, mode === "profile" ? -Math.PI / 2 : 0);
      orient();
      layers(options); resize();
    }
    // matrix: the 3×3 row-major rotation × scale of lodgement-geometry.js.
    // foam: the current foam thickness; it changes without a box change, so it comes here.
    function update(m, pose, paths, pad, foam) {
      measured = pose; last = [m, pose, paths, pad, foam];
      if (foam != null && foam !== box.foam) { box.foam = foam; drawProfile(); }
      figurine.matrix.set(m[0], m[1], m[2], pose.shift[0], m[3], m[4], m[5], pose.shift[1], m[6], m[7], m[8], pose.shift[2], 0, 0, 0, 1);
      figurine.matrixWorldNeedsUpdate = true;
      dispose(foamGroup);
      const hx = box.blank[0] / 2, hy = box.H / 2;
      foam = box.foam;
      const block = polygon([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]);
      const shapes = [block], cushions = [];
      for (const loop of paths) {
        const outline = points(loop);
        const cut = new T.LineLoop(new T.BufferGeometry().setFromPoints(outline), line);
        cut.position.z = foam + 0.035; cut.renderOrder = 5; foamGroup.add(cut);
        if (loop.some(([x, y]) => Math.abs(x) >= hx || Math.abs(y) >= hy)) continue;
        const path = new T.Shape(outline);
        if (T.ShapeUtils.area(outline) > 0) { block.holes.push(path); cushions.push(path); }
        else shapes.push(path);
      }
      foamGroup.add(extrude(shapes, foam, [surface, wall]));
      if (pad > 0 && cushions.length) foamGroup.add(extrude(cushions, pad, padMat));
      draw();
    }
    // Turntable like the configurator: a horizontal drag turns the assembly about its own
    // vertical axis (the box's Z), a vertical drag tilts it about the screen's horizontal axis.
    function orient() {
      world.quaternion.setFromAxisAngle(axes.X, pitch).multiply(orbitBase)
        .multiply(new T.Quaternion().setFromAxisAngle(axes.Z, yaw));
      syncGyro(world.quaternion);
    }
    function spin(axis, angle) {
      // A ring turns the assembly about one screen axis; later free orbits start from there.
      world.rotateOnWorldAxis(axes[axis], angle);
      orbitBase.copy(world.quaternion).normalize();
      yaw = pitch = 0;
      syncGyro(orbitBase);
      draw();
    }
    function rotate(dx, dy) {
      yaw += dx;
      pitch = Math.min(Math.PI / 2, Math.max(-Math.PI / 2, pitch + dy));
      orient(); draw();
    }
    function magnify(f) { zoom = Math.min(5, Math.max(0.55, zoom * f)); resize(); }
    const pointers = new Map();
    canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e); };
    canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId);
    canvas.onpointermove = (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      pointers.set(e.pointerId, e);
      if (pointers.size === 2) {
        const q = [...pointers.values()].find((p) => p.pointerId !== e.pointerId);
        const d = (p) => Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
        magnify(d(e) / Math.max(1, d(prev)));
      } else rotate((e.clientX - prev.clientX) * 0.009, (e.clientY - prev.clientY) * 0.009);
    };
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); magnify(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    canvas.onkeydown = (e) => {
      const dir = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
      if (dir) { e.preventDefault(); rotate(...dir); }
    };
    return { setBox, setFigure, update, layers, setView, magnify, redraw: () => last && update(...last) };
  }

  root.LodgementScene = { create };
})(typeof self !== "undefined" ? self : this);
