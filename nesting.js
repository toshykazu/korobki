// Sheet layout engine for the layout page (layout.html): packs box pieces onto one
// rectangular sheet and turns the result into cut-ready SVG for CorelDRAW.
// Spec and the decisions behind it: docs/layout-spec.md. Tests: node test-nesting.js.
//
// Packing is by bounding rectangles (MaxRects, several orderings and scorings, best kept).
// Plywood pieces are never mirrored; a 90° turn is allowed only where the grain rule permits.
// Each placed top piece offers its window as extra free space. Acrylic lids of one size are
// packed as zero-gap grid blocks whose shared edges are cut once.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./box-geometry.js"));
  else root.Nesting = factory(root.BoxGeometry);
})(typeof self !== "undefined" ? self : this, function (BG) {
  "use strict";

  // Individual piece counters on a plywood card, in display order. "ins" uses the insert geometry.
  const PIECE_KINDS = [
    { kind: "bottom", geom: "bottom", name: "Дно" },
    { kind: "top", geom: "top", name: "Верх с окном" },
    { kind: "sideL", geom: "sideL", name: "Боковина левая" },
    { kind: "sideR", geom: "sideR", name: "Боковина правая" },
    { kind: "back", geom: "back", name: "Задняя" },
    { kind: "front", geom: "front", name: "Передняя" },
    { kind: "ins", geom: "ins1", name: "Вкладка" },
  ];
  const KIND = Object.fromEntries(PIECE_KINDS.map((k) => [k.kind, k]));
  const FULL_SET = ["bottom", "top", "sideL", "sideR", "back", "front", "ins", "ins"];

  // Grain rules per group of pieces. Each option names the piece's local axis that must run along
  // the sheet grain. Local axes (box-geometry.js): bottom/top x=W y=H; sides x=depth y=H;
  // front/back x=depth y=W; inserts x=H y=depth. "Horizontal" on a wall = parallel to the bottom.
  const GRAIN_GROUPS = [
    { id: "sides", name: "Боковины", kinds: ["sideL", "sideR"], def: "h",
      options: [{ id: "h", label: "горизонт.", axis: "y" }, { id: "v", label: "вертик.", axis: "x" }] },
    { id: "bottom", name: "Дно", kinds: ["bottom"], def: "fb",
      options: [{ id: "fb", label: "спереди назад", axis: "y" }, { id: "lr", label: "слева направо", axis: "x" }] },
    { id: "walls", name: "Передняя / задняя", kinds: ["front", "back"], def: "free",
      options: [{ id: "h", label: "горизонт.", axis: "y" }, { id: "v", label: "вертик.", axis: "x" }] },
    { id: "top", name: "Верх", kinds: ["top"], def: "free",
      options: [{ id: "fb", label: "спереди назад", axis: "y" }, { id: "lr", label: "слева направо", axis: "x" }] },
    { id: "inserts", name: "Вкладки", kinds: ["ins"], def: "free",
      options: [{ id: "h", label: "горизонт.", axis: "x" }, { id: "v", label: "вертик.", axis: "y" }] },
  ];
  const DEFAULT_GRAIN = Object.fromEntries(GRAIN_GROUPS.map((g) => [g.id, g.def]));

  const HAIR = 0.0762;
  const COLOR_CUT = "#1b1918";
  const COLOR_TOP = "#000000";
  const COLOR_ENGRAVE = "#ff0000";
  const COLOR_SHEET = "#0000ff";
  const WINDOW_CORNER = 0.47; // extra inset so a piece corner clears the window's rounded corner (r 1.6)
  const KAPPA = 0.5522847498;

  // ---------------------------------------------------------------- items

  function boxModel(size, sheet) {
    return BG.model({
      W: size.W, H: size.H, D: size.D, frame: size.frame, gap: size.gap, tornOff: size.tornOff,
      acr: size.acr, t: sheet.t, kerf: sheet.kerf, fit: sheet.fit,
    });
  }

  function axisFor(kind, grain) {
    const g = GRAIN_GROUPS.find((q) => q.kinds.includes(kind));
    const rule = (grain && grain[g.id]) || g.def;
    const opt = g.options.find((o) => o.id === rule);
    return opt ? opt.axis : null;
  }

  // rot=false keeps the piece's local x along the sheet's x (sheet width).
  function rotationsFor(axis, sheetGrain) {
    if (!axis || sheetGrain === "none") return [false, true];
    if (sheetGrain === "x") return [axis === "y"];
    return [axis === "x"];
  }

  function polyArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a) / 2;
  }
  const rrArea = (r) => r.w * r.h - (4 - Math.PI) * r.r * r.r;
  function pieceArea(pc) {
    if (!pc.pts) return rrArea(pc.rounded);
    return polyArea(pc.pts) - (pc.holes || []).reduce((s, h) => s + rrArea(h), 0);
  }

  function makePlyItem(ctx, ci, kind, unit, exact) {
    const pc = ctx.models[ci].pieces.find((p) => p.id === KIND[kind].geom);
    return {
      card: ci, kind, unit, exact, pc, w: pc.w, h: pc.h, area: pieceArea(pc),
      rots: rotationsFor(axisFor(kind, ctx.grain), ctx.sheet.grain),
      hole: kind === "top" && ctx.sheet.nest ? pc.holes[0] : null,
    };
  }

  // ---------------------------------------------------------------- packer

  const SORTS = [
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
    (a, b) => b.w * b.h - a.w * a.h,
    (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || b.w * b.h - a.w * a.h,
    (a, b) => b.h - a.h || b.w - a.w,
    (a, b) => b.w - a.w || b.h - a.h,
  ];
  const SCORES = 4;
  const STRATEGIES = [];
  for (let s = 0; s < SORTS.length; s++) for (let c = 0; c < SCORES; c++) STRATEGIES.push({ sort: SORTS[s], score: c });
  // Plywood also tries seeded random area orderings: deterministic, and they find denser layouts.
  const STRATEGIES_PLY = STRATEGIES.concat(Array.from({ length: 120 }, (_, k) => ({ seed: k + 1, score: k % SCORES })));

  function seededOrder(items, seed) {
    let st = seed * 7919 % 2147483647 || 1;
    const rnd = () => (st = st * 16807 % 2147483647) / 2147483647;
    const key = new Map(items.map((it) => [it, it.w * it.h * (0.6 + 0.8 * rnd())]));
    return items.slice().sort((a, b) => key.get(b) - key.get(a));
  }
  const weight = (list) => list.reduce((s, it) => s + (it.cols ? it.cols * it.rows : 1), 0);

  function holeRect(p) {
    // window of a placed top, in sheet coordinates
    const h = p.item.hole, pc = p.item.pc;
    if (!p.rot) return { x: p.x + h.x, y: p.y + h.y, w: h.w, h: h.h };
    return { x: p.x + pc.h - (h.y + h.h), y: p.y + h.x, w: h.h, h: h.w };
  }

  function packOnce(items, sheet, strategy) {
    const g = sheet.gap;
    let free = [{ x: sheet.edge, y: sheet.edge, w: sheet.W - 2 * sheet.edge + g, h: sheet.H - 2 * sheet.edge + g, win: false }];
    const placed = [], failed = [];
    const order = strategy.sort ? items.slice().sort(strategy.sort) : seededOrder(items, strategy.seed);
    for (const it of order) {
      let best = null;
      for (const rot of it.rots) {
        const w = (rot ? it.h : it.w) + g, h = (rot ? it.w : it.h) + g;
        for (const f of free) {
          if (w > f.w + 1e-9 || h > f.h + 1e-9) continue;
          let s, l;
          switch (strategy.score) {
            case 0: s = Math.min(f.w - w, f.h - h); l = Math.max(f.w - w, f.h - h); break;
            case 1: s = f.w * f.h - w * h; l = Math.min(f.w - w, f.h - h); break;
            case 2: s = f.y + h; l = f.x; break;
            default: s = f.x + w; l = f.y;
          }
          if (f.win) s -= 1e6; // windows first: their space is free anyway
          if (!best || s < best.s - 1e-9 || (Math.abs(s - best.s) <= 1e-9 && l < best.l)) best = { x: f.x, y: f.y, w, h, rot, s, l, win: f.win };
        }
      }
      if (!best) { failed.push(it); continue; }
      const p = { item: it, x: best.x, y: best.y, rot: best.rot, inWindow: best.win };
      placed.push(p);
      const nf = [];
      for (const f of free) {
        if (best.x >= f.x + f.w || best.x + best.w <= f.x || best.y >= f.y + f.h || best.y + best.h <= f.y) { nf.push(f); continue; }
        if (best.x > f.x) nf.push({ x: f.x, y: f.y, w: best.x - f.x, h: f.h, win: f.win });
        if (best.x + best.w < f.x + f.w) nf.push({ x: best.x + best.w, y: f.y, w: f.x + f.w - best.x - best.w, h: f.h, win: f.win });
        if (best.y > f.y) nf.push({ x: f.x, y: f.y, w: f.w, h: best.y - f.y, win: f.win });
        if (best.y + best.h < f.y + f.h) nf.push({ x: f.x, y: best.y + best.h, w: f.w, h: f.y + f.h - best.y - best.h, win: f.win });
      }
      free = prune(nf);
      if (it.hole) {
        const hr = holeRect(p), ins = g + WINDOW_CORNER;
        if (hr.w - 2 * ins > 0 && hr.h - 2 * ins > 0)
          free.push({ x: hr.x + ins, y: hr.y + ins, w: hr.w - 2 * ins + g, h: hr.h - 2 * ins + g, win: true });
      }
    }
    return { placed, failed };
  }

  function prune(list) {
    const keep = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.w <= 1e-9 || a.h <= 1e-9) continue;
      let contained = false;
      for (let j = 0; j < list.length && !contained; j++) {
        if (i === j) continue;
        const b = list[j];
        if (a.x >= b.x - 1e-9 && a.y >= b.y - 1e-9 && a.x + a.w <= b.x + b.w + 1e-9 && a.y + a.h <= b.y + b.h + 1e-9) {
          const equal = Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && Math.abs(a.w - b.w) < 1e-9 && Math.abs(a.h - b.h) < 1e-9;
          contained = !equal || j < i;
        }
      }
      if (!contained) keep.push(a);
    }
    return keep;
  }

  function extent(res) {
    let mx = 0, my = 0;
    for (const p of res.placed) {
      if (p.inWindow) continue;
      const w = p.rot ? p.item.h : p.item.w, h = p.rot ? p.item.w : p.item.h;
      mx = Math.max(mx, p.x + w); my = Math.max(my, p.y + h);
    }
    return mx * my;
  }

  // Accepted when every non-exact item is placed and no more exact pieces (or lids) fail than allowed.
  function acceptable(res, allowedFailed) {
    return weight(res.failed) <= allowedFailed && res.failed.every((it) => it.exact);
  }

  function firstFit(items, sheet, allowedFailed, strategies) {
    for (const st of strategies) {
      const r = packOnce(items, sheet, st);
      if (acceptable(r, allowedFailed)) return r;
    }
    return null;
  }

  function bestFit(items, sheet, allowedFailed, strategies) {
    let best = null, bestFailed = Infinity, bestExt = Infinity;
    for (const st of strategies) {
      const r = packOnce(items, sheet, st);
      if (allowedFailed != null && !acceptable(r, allowedFailed)) continue;
      const e = extent(r), fw = weight(r.failed);
      if (fw < bestFailed || (fw === bestFailed && e < bestExt - 1e-6)) {
        best = r; bestFailed = fw; bestExt = e;
      }
    }
    return best;
  }

  // Largest n for which tryN(n) succeeds: gallop up, then bisect.
  function growMax(cap, tryN) {
    let lo = 0, loRes = null, hi = null, n = 1;
    while (n <= cap) {
      const r = tryN(n);
      if (r) { lo = n; loRes = r; n *= 2; } else { hi = n; break; }
    }
    if (hi == null) hi = cap + 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const r = tryN(mid);
      if (r) { lo = mid; loRes = r; } else hi = mid;
    }
    return { n: lo, res: loRes };
  }

  // ---------------------------------------------------------------- plywood

  function maxEntries(cards) {
    const list = [];
    cards.forEach((c, ci) => {
      if (c.boxes && c.boxes.max) list.push({ ci, type: "set" });
      for (const k of PIECE_KINDS) {
        const e = c.pieces && c.pieces[k.kind];
        if (e && e.max) list.push({ ci, type: "piece", kind: k.kind });
      }
    });
    return list;
  }

  function solvePly(spec) {
    const sheet = spec.sheet, cards = spec.cards;
    const ctx = { sheet, grain: spec.grain || DEFAULT_GRAIN, models: cards.map((c) => boxModel(c.size, sheet)) };
    let setSeq = 0;
    const unitItems = (ci, type, kind, count, exact) => {
      const out = [];
      for (let k = 0; k < count; k++) {
        if (type === "set") {
          const unit = { type: "set", id: setSeq++ };
          for (const kd of FULL_SET) out.push(makePlyItem(ctx, ci, kd, unit, exact));
        } else out.push(makePlyItem(ctx, ci, kind, { type: "piece" }, exact));
      }
      return out;
    };

    let items = [];
    cards.forEach((c, ci) => {
      if (c.boxes && !c.boxes.max) items = items.concat(unitItems(ci, "set", null, c.boxes.n | 0, true));
      for (const k of PIECE_KINDS) {
        const e = c.pieces && c.pieces[k.kind];
        if (e && !e.max) items = items.concat(unitItems(ci, "piece", k.kind, e.n | 0, true));
      }
    });
    let res = items.length ? bestFit(items, sheet, null, STRATEGIES_PLY) : { placed: [], failed: [] };
    const allowed = weight(res.failed);
    const usable = Math.max(0, sheet.W - 2 * sheet.edge) * Math.max(0, sheet.H - 2 * sheet.edge);

    for (const me of maxEntries(cards)) {
      const probe = me.type === "set" ? unitItems(me.ci, "set", null, 1, false) : unitItems(me.ci, "piece", me.kind, 1, false);
      const winArea = (list) => list.reduce((s, it) => s + (it.hole ? it.hole.w * it.hole.h : 0), 0);
      const unitArea = probe.reduce((s, it) => s + it.w * it.h, 0) - winArea(probe);
      const cap = Math.min(5000, Math.floor((usable + winArea(items)) / Math.max(unitArea, 1)) + 1);
      const grown = growMax(cap, (n) => {
        const trial = items.concat(me.type === "set" ? unitItems(me.ci, "set", null, n, false) : unitItems(me.ci, "piece", me.kind, n, false));
        const r = firstFit(trial, sheet, allowed, STRATEGIES_PLY);
        return r ? { r, trial } : null;
      });
      if (grown.n > 0) { items = grown.res.trial; res = grown.res.r; }
    }
    if (maxEntries(cards).length) res = bestFit(items, sheet, allowed, STRATEGIES_PLY) || res;
    return finish(spec, res, ctx);
  }

  // ---------------------------------------------------------------- acrylic

  // On an acrylic sheet the sheet's kerf is the kerf in acrylic: the lid outline goes outward
  // by half of it. In a common-line grid the pitch is then the lid size plus one kerf, which
  // is exactly what one shared cut removes.
  function lidPiece(card, sheet) {
    const size = card.size;
    const params = { W: size.W, H: size.H, D: size.D, frame: size.frame, gap: size.gap, tornOff: size.tornOff, acr: size.acr, t: sheet.t };
    if (isFinite(sheet.kerf)) params.kerfAcr = sheet.kerf;
    return BG.model(params).pieces.find((p) => p.id === "acrylic");
  }

  // Ways to arrange n lids of one size as grid blocks: a full cols×rows block plus a one-row remainder.
  function decompositions(n, pc, sheet) {
    if (n <= 0) return [[]];
    if (!sheet.commonLine) return [Array.from({ length: n }, () => ({ cols: 1, rows: 1 }))];
    const uw = sheet.W - 2 * sheet.edge, uh = sheet.H - 2 * sheet.edge;
    const out = [], seen = new Set();
    for (const rot of [false, true]) {
      const cw = rot ? pc.h : pc.w;
      const maxCols = Math.max(1, Math.min(n, Math.floor(uw / cw) || 1));
      for (let cols = 1; cols <= maxCols; cols++) {
        const rows = Math.floor(n / cols), rem = n - rows * cols;
        const blocks = [];
        if (rows > 0) blocks.push(rot ? { cols: rows, rows: cols } : { cols, rows });
        if (rem > 0) blocks.push(rot ? { cols: 1, rows: rem } : { cols: rem, rows: 1 });
        const key = blocks.map((b) => b.cols + "x" + b.rows).sort().join(",");
        if (!seen.has(key)) { seen.add(key); out.push(blocks); }
      }
    }
    // favour compact blocks first
    out.sort((a, b) => a.length - b.length || Math.abs(a[0].cols - a[0].rows) - Math.abs(b[0].cols - b[0].rows));
    return out.slice(0, 24);
  }

  function blockItems(ci, pc, blocks, exact, unitBase) {
    return blocks.map((b, k) => ({
      card: ci, kind: "lids", exact, pc, cols: b.cols, rows: b.rows, unit: { type: "block", id: unitBase + k },
      w: pc.w * b.cols, h: pc.h * b.rows, area: pieceArea(pc) * b.cols * b.rows, rots: [false, true], hole: null,
    }));
  }

  // Up to `cap` combinations, one decomposition per card.
  function combos(lists, cap) {
    const out = [];
    const walk = (i, acc) => {
      if (out.length >= cap) return;
      if (i === lists.length) { out.push(acc.slice()); return; }
      for (const d of lists[i]) { acc.push(d); walk(i + 1, acc); acc.pop(); if (out.length >= cap) return; }
    };
    walk(0, []);
    return out;
  }

  function solveAcr(spec) {
    const sheet = spec.sheet, cards = spec.cards;
    const pcs = cards.map((c) => lidPiece(c, sheet));
    const exactN = cards.map((c) => (c.lids && !c.lids.max ? c.lids.n | 0 : 0));
    const isMax = cards.map((c) => !!(c.lids && c.lids.max));
    const blocksOf = (decs, exactFlags) => decs.flatMap((dec, ci) => blockItems(ci, pcs[ci], dec, exactFlags[ci], ci * 1000));
    const exactFlags = cards.map((_, ci) => !isMax[ci]);

    // exact counts: try a few decompositions per card jointly
    const exactCombos = combos(exactN.map((n, ci) => decompositions(n, pcs[ci], sheet).slice(0, 8)), 32);
    let res = { placed: [], failed: [] }, base = exactCombos[0] || cards.map(() => []), bestKey = null;
    for (const cb of exactCombos) {
      const r = bestFit(blocksOf(cb, exactFlags), sheet, null, STRATEGIES);
      const key = [weight(r.failed), extent(r)];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { bestKey = key; res = r; base = cb; }
    }
    const allowed = weight(res.failed);
    const nearBase = exactCombos.slice(0, 8);
    if (!nearBase.some((cb) => cb === base)) nearBase.unshift(base);

    // max cards in order; each keeps its chosen decomposition once grown
    const fixed = cards.map(() => []);
    const uw = sheet.W - 2 * sheet.edge, uh = sheet.H - 2 * sheet.edge;
    cards.forEach((c, ci) => {
      if (!isMax[ci]) return;
      const pc = pcs[ci];
      const cap = Math.min(5000, Math.floor(Math.max(0, uw) * Math.max(0, uh) / (pc.w * pc.h)) + 1);
      const grown = growMax(cap, (n) => {
        for (const dec of decompositions(n, pc, sheet).slice(0, 12)) {
          for (const cb of nearBase) {
            const decs = cb.map((d, k) => (isMax[k] ? fixed[k] : d));
            decs[ci] = dec;
            const r = firstFit(blocksOf(decs, exactFlags), sheet, allowed, STRATEGIES);
            if (r) return { r, decs };
          }
        }
        return null;
      });
      if (grown.n > 0) {
        res = grown.res.r;
        grown.res.decs.forEach((d, k) => { if (isMax[k]) fixed[k] = d; });
        base = grown.res.decs.map((d, k) => (isMax[k] ? base[k] : d));
        nearBase.unshift(base);
      }
    });
    const finalDecs = base.map((d, k) => (isMax[k] ? fixed[k] : d));
    const best = bestFit(blocksOf(finalDecs, exactFlags), sheet, allowed, STRATEGIES);
    if (best && isMax.some(Boolean)) res = best;
    return finish(spec, res, { sheet });
  }

  // ---------------------------------------------------------------- result

  function finish(spec, res, ctx) {
    const cards = spec.cards;
    const counts = cards.map(() => ({ boxes: 0, pieces: {}, lids: 0 }));
    const setDone = new Map();
    for (const p of res.placed) {
      const it = p.item, c = counts[it.card];
      if (it.kind === "lids") c.lids += it.cols * it.rows;
      else if (it.unit.type === "set") {
        if (!setDone.has(it.unit.id)) setDone.set(it.unit.id, { card: it.card, n: 0 });
        setDone.get(it.unit.id).n++;
      } else c.pieces[it.kind] = (c.pieces[it.kind] || 0) + 1;
    }
    for (const v of setDone.values()) if (v.n === FULL_SET.length) counts[v.card].boxes++;
    // pieces of incomplete sets count as loose pieces in the summary
    for (const p of res.placed) {
      const it = p.item;
      if (it.kind !== "lids" && it.unit.type === "set" && setDone.get(it.unit.id).n !== FULL_SET.length)
        counts[it.card].pieces[it.kind] = (counts[it.card].pieces[it.kind] || 0) + 1;
    }
    const unplaced = [];
    for (const it of res.failed) {
      const key = it.card + ":" + it.kind;
      const n = it.kind === "lids" ? it.cols * it.rows : 1;
      const u = unplaced.find((q) => q.key === key);
      if (u) u.n += n; else unplaced.push({ key, card: it.card, kind: it.kind, n });
    }
    const usedArea = res.placed.reduce((s, p) => s + p.item.area, 0);
    return {
      material: spec.material, sheet: spec.sheet, placed: res.placed, unplaced, counts,
      usedArea, sheetArea: spec.sheet.W * spec.sheet.H,
    };
  }

  function solve(spec) {
    const sheet = spec.sheet;
    if (!(sheet.W > 2 * sheet.edge && sheet.H > 2 * sheet.edge) || !spec.cards.length)
      return finish(spec, { placed: [], failed: [] }, { sheet });
    return spec.material === "acr" ? solveAcr(spec) : solvePly(spec);
  }

  // Totals used to compare two layouts of the same request.
  function totals(result) {
    let boxes = 0, pieces = 0, lids = 0;
    for (const c of result.counts) {
      boxes += c.boxes; lids += c.lids;
      for (const v of Object.values(c.pieces)) pieces += v;
    }
    const unplaced = result.unplaced.reduce((s, u) => s + u.n, 0);
    return { boxes, pieces, lids, unplaced };
  }

  // Alternative grain rules worth trying for the hint line: loosen each constrained group,
  // and constrain each free group with its first option.
  function grainAlternatives(spec) {
    if (spec.material !== "ply" || spec.sheet.grain === "none") return [];
    const grain = Object.assign({}, DEFAULT_GRAIN, spec.grain);
    const used = new Set();
    for (const c of spec.cards) {
      if (c.boxes && (c.boxes.max || c.boxes.n > 0)) FULL_SET.forEach((k) => used.add(k));
      for (const k of PIECE_KINDS) { const e = c.pieces && c.pieces[k.kind]; if (e && (e.max || e.n > 0)) used.add(k.kind); }
    }
    const out = [];
    for (const g of GRAIN_GROUPS) {
      if (!g.kinds.some((k) => used.has(k))) continue;
      const to = grain[g.id] === "free" ? (g.def !== "free" ? g.def : g.options[0].id) : "free";
      out.push({ group: g, from: grain[g.id], to, spec: Object.assign({}, spec, { grain: Object.assign({}, grain, { [g.id]: to }) }) });
    }
    return out;
  }

  // ---------------------------------------------------------------- geometry → paths

  // A path is a list of commands in local piece coordinates: M/L {p}, C {c1,c2,p}, Z.
  function polygonCmds(pts) {
    const out = pts.map((p, i) => ({ c: i ? "L" : "M", p }));
    out.push({ c: "Z" });
    return out;
  }
  function roundedRectCmds(x, y, w, h, r) {
    const k = r * KAPPA;
    return [
      { c: "M", p: [x + r, y] }, { c: "L", p: [x + w - r, y] },
      { c: "C", c1: [x + w - r + k, y], c2: [x + w, y + r - k], p: [x + w, y + r] },
      { c: "L", p: [x + w, y + h - r] },
      { c: "C", c1: [x + w, y + h - r + k], c2: [x + w - r + k, y + h], p: [x + w - r, y + h] },
      { c: "L", p: [x + r, y + h] },
      { c: "C", c1: [x + r - k, y + h], c2: [x, y + h - r + k], p: [x, y + h - r] },
      { c: "L", p: [x, y + r] },
      { c: "C", c1: [x, y + r - k], c2: [x + r - k, y], p: [x + r, y] },
      { c: "Z" },
    ];
  }

  // Absolute commands of an SVG path string (M L H V C Q Z, relative or absolute), mapped through f.
  function parsePath(d, f) {
    const tok = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    const out = [];
    let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0;
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
      if (/[a-zA-Z]/.test(tok[i])) {
        cmd = tok[i++];
        if (cmd === "z" || cmd === "Z") { out.push({ c: "Z" }); x = sx; y = sy; }
        continue;
      }
      const rel = cmd === cmd.toLowerCase();
      switch (cmd.toLowerCase()) {
        case "m": { const a = num(), b = num(); x = rel ? x + a : a; y = rel ? y + b : b; sx = x; sy = y; out.push({ c: "M", p: f([x, y]) }); cmd = rel ? "l" : "L"; break; }
        case "l": { const a = num(), b = num(); x = rel ? x + a : a; y = rel ? y + b : b; out.push({ c: "L", p: f([x, y]) }); break; }
        case "h": { const a = num(); x = rel ? x + a : a; out.push({ c: "L", p: f([x, y]) }); break; }
        case "v": { const a = num(); y = rel ? y + a : a; out.push({ c: "L", p: f([x, y]) }); break; }
        case "c": {
          const v = [num(), num(), num(), num(), num(), num()];
          const b = rel ? [x, y] : [0, 0];
          const c1 = [b[0] + v[0], b[1] + v[1]], c2 = [b[0] + v[2], b[1] + v[3]];
          x = b[0] + v[4]; y = b[1] + v[5];
          out.push({ c: "C", c1: f(c1), c2: f(c2), p: f([x, y]) });
          break;
        }
        case "q": {
          const v = [num(), num(), num(), num()];
          const b = rel ? [x, y] : [0, 0];
          const q = [b[0] + v[0], b[1] + v[1]], e = [b[0] + v[2], b[1] + v[3]];
          const c1 = [x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y)], c2 = [e[0] + 2 / 3 * (q[0] - e[0]), e[1] + 2 / 3 * (q[1] - e[1])];
          x = e[0]; y = e[1];
          out.push({ c: "C", c1: f(c1), c2: f(c2), p: f([x, y]) });
          break;
        }
        default: i++;
      }
    }
    return out;
  }

  // Maps local piece coordinates to the sheet: rot turns the piece 90° (never mirrors).
  function placer(x, y, rot, h) {
    return rot ? (q) => [x + h - q[1], y + q[0]] : (q) => [x + q[0], y + q[1]];
  }
  function mapCmds(cmds, f) {
    return cmds.map((c) => c.c === "Z" ? c : c.c === "C" ? { c: "C", c1: f(c.c1), c2: f(c.c2), p: f(c.p) } : { c: c.c, p: f(c.p) });
  }
  const fmtN = (v) => { const s = (+v).toFixed(4); return s.replace(/\.?0+$/, "") || "0"; };
  const P = (q) => fmtN(q[0]) + "," + fmtN(q[1]);
  function cmdsToD(cmds) {
    return cmds.map((c) => c.c === "Z" ? "Z" : c.c === "C" ? `C ${P(c.c1)} ${P(c.c2)} ${P(c.p)}` : `${c.c} ${P(c.p)}`).join(" ");
  }

  function engraveCmds(pc) {
    const s = pc.strip, t = pc.torn;
    const strip = polygonCmds([[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]]);
    const letters = parsePath(t.d, (q) => [t.x + q[0] * t.scale, t.y + q[1] * t.scale]);
    return strip.concat(letters);
  }

  // Cut segments of a zero-gap grid of rounded lids; shared straight edges appear once.
  function gridSegments(pc, cols, rows) {
    const w = pc.w, h = pc.h, r = pc.rounded.r, k = r * KAPPA;
    const lines = new Map(), arcs = [];
    const key = (a, b) => { const s = [P(a), P(b)].sort(); return s[0] + "|" + s[1]; };
    const line = (a, b) => { const kk = key(a, b); if (!lines.has(kk)) lines.set(kk, { a, b }); };
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = i * w, y = j * h;
      line([x + r, y], [x + w - r, y]);
      line([x + w, y + r], [x + w, y + h - r]);
      line([x + w - r, y + h], [x + r, y + h]);
      line([x, y + h - r], [x, y + r]);
      arcs.push({ a: [x + w - r, y], c1: [x + w - r + k, y], c2: [x + w, y + r - k], b: [x + w, y + r] });
      arcs.push({ a: [x + w, y + h - r], c1: [x + w, y + h - r + k], c2: [x + w - r + k, y + h], b: [x + w - r, y + h] });
      arcs.push({ a: [x + r, y + h], c1: [x + r - k, y + h], c2: [x, y + h - r + k], b: [x, y + h - r] });
      arcs.push({ a: [x, y + r], c1: [x, y + r - k], c2: [x + r - k, y], b: [x + r, y] });
    }
    return [...lines.values()].concat(arcs);
  }

  // Joins segments end to end into as few open/closed paths as possible.
  function chain(segs) {
    const byPt = new Map();
    const add = (q, i) => { const kk = P(q); if (!byPt.has(kk)) byPt.set(kk, []); byPt.get(kk).push(i); };
    segs.forEach((s, i) => { add(s.a, i); add(s.b, i); });
    const used = new Array(segs.length).fill(false);
    const rev = (s) => s.c1 ? { a: s.b, c1: s.c2, c2: s.c1, b: s.a } : { a: s.b, b: s.a };
    const paths = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      let path = [segs[i]];
      const extend = (atEnd) => {
        for (;;) {
          const end = atEnd ? path[path.length - 1].b : path[0].a;
          const next = (byPt.get(P(end)) || []).find((j) => !used[j]);
          if (next == null) return;
          used[next] = true;
          let s = segs[next];
          if (atEnd) { if (P(s.a) !== P(end)) s = rev(s); path.push(s); }
          else { if (P(s.b) !== P(end)) s = rev(s); path.unshift(s); }
        }
      };
      extend(true); extend(false);
      const cmds = [{ c: "M", p: path[0].a }];
      for (const s of path) cmds.push(s.c1 ? { c: "C", c1: s.c1, c2: s.c2, p: s.b } : { c: "L", p: s.b });
      if (P(path[path.length - 1].b) === P(path[0].a)) cmds.push({ c: "Z" });
      paths.push(cmds);
    }
    return paths;
  }

  // Everything drawn for each placement, in sheet coordinates; shared by the preview and the export.
  function shapes(result) {
    const out = [];
    result.placed.forEach((p, i) => {
      const it = p.item, pc = it.pc;
      const w = p.rot ? it.h : it.w, h = p.rot ? it.w : it.h;
      const base = { index: i, card: it.card, kind: it.kind, inWindow: p.inWindow, rot: p.rot, x: p.x, y: p.y, w, h };
      if (it.kind === "lids") {
        const f = placer(p.x, p.y, p.rot, it.h);
        const cut = chain(gridSegments(pc, it.cols, it.rows)).map((c) => cmdsToD(mapCmds(c, f)));
        const fills = [], engrave = [];
        for (let a = 0; a < it.cols; a++) for (let b = 0; b < it.rows; b++) {
          const ox = a * pc.w, oy = b * pc.h, g = (q) => f([ox + q[0], oy + q[1]]);
          fills.push(cmdsToD(mapCmds(roundedRectCmds(0, 0, pc.w, pc.h, pc.rounded.r), g)));
          engrave.push(cmdsToD(mapCmds(engraveCmds(pc), g)));
        }
        out.push(Object.assign(base, { cols: it.cols, rows: it.rows, cut, fills, engrave, color: COLOR_CUT }));
      } else {
        const f = placer(p.x, p.y, p.rot, pc.h);
        let cmds = polygonCmds(pc.pts);
        for (const hl of pc.holes || []) cmds = cmds.concat(roundedRectCmds(hl.x, hl.y, hl.w, hl.h, hl.r));
        const d = cmdsToD(mapCmds(cmds, f));
        out.push(Object.assign(base, { cut: [d], fills: [d], engrave: [], color: it.kind === "top" ? COLOR_TOP : COLOR_CUT }));
      }
    });
    return out;
  }

  function slug(s) {
    return String(s).replace(/[^0-9a-zA-Z.]+/g, "-");
  }

  // SVG for CorelDRAW: 1:1 mm, origin at the sheet corner, hairline cuts, one group per piece
  // (per grid block for lids), red filled engraving, and a blue sheet outline — nothing else.
  function toSVG(spec, result) {
    const S = spec.sheet;
    const stroke = (c) => `fill:none;stroke:${c};stroke-width:${HAIR};stroke-linecap:butt;stroke-linejoin:miter`;
    const lines = [
      `<?xml version="1.0" encoding="UTF-8" standalone="no"?>`,
      `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="${fmtN(S.W)}mm" height="${fmtN(S.H)}mm" viewBox="0 0 ${fmtN(S.W)} ${fmtN(S.H)}">`,
      `<rect id="sheet" x="0" y="0" width="${fmtN(S.W)}" height="${fmtN(S.H)}" style="${stroke(COLOR_SHEET)}"/>`,
    ];
    const seq = {};
    for (const sh of shapes(result)) {
      const size = spec.cards[sh.card].size;
      const name = `${sh.kind}-${fmtN(size.W)}x${fmtN(size.H)}x${fmtN(size.D)}`;
      seq[name] = (seq[name] || 0) + 1;
      lines.push(`<g id="${slug(name)}-${seq[name]}">`);
      for (const d of sh.cut) lines.push(`<path d="${d}" style="${stroke(sh.color)}"/>`);
      for (const d of sh.engrave) lines.push(`<path d="${d}" style="fill:${COLOR_ENGRAVE};fill-rule:evenodd;stroke:none"/>`);
      lines.push(`</g>`);
    }
    lines.push(`</svg>`, ``);
    return lines.join("\n");
  }

  return {
    PIECE_KINDS, FULL_SET, GRAIN_GROUPS, DEFAULT_GRAIN, COLOR_ENGRAVE, COLOR_SHEET,
    solve, totals, grainAlternatives, shapes, toSVG,
    // exposed for tests
    _internal: { rotationsFor, axisFor, packOnce, decompositions, gridSegments, chain, parsePath, holeRect },
  };
});
