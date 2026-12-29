#!/usr/bin/env node
// Повершинная сверка box-geometry.js с эталоном korobka.svg (раскладка 3 мм).
// Запуск: node verify.js
// Допустимые расхождения задокументированы в CLAUDE.md (задняя стенка: +0.4 аномалия эталона).

const fs = require("fs");
const path = require("path");
const BG = require("./box-geometry.js");

const PT = 25.4 / 72;
const svg = fs.readFileSync(path.join(__dirname, "korobka.svg"), "utf8");

// D — глубина под крышкой (Dfull = D + gap). В CDR-исходнике та же полость 46.6
// задавалась как 44.2 + оргстекло 2.1 + техзазор 0.3 (параметр tech удалён 2026-07).
// fit:0 — в эталоне натяга сверх компенсации реза не было (посадки ±kerf).
const ETALON = { W: 99.4, H: 99.4, D: 44.4, t: 3.0, acr: 2.1, gap: 2.2, kerf: 0.2, fit: 0, frame: 4.2, lip: 0.6 };

const REF_IDS = {
  path291: "top", path292: "sideR", path293: "sideL",
  path294: "back", path295: "bottom", path296: "front",
  path286: "acr_panel", path288: "acr_strip",
};

function parseVertices(d) {
  const tok = d.match(/[a-zA-Z]|-?[\d.]+(?:[eE]-?\d+)?/g);
  let x = 0, y = 0, i = 0, cmd = null;
  const pts = [];
  const num = () => parseFloat(tok[i++]);
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) { cmd = tok[i++]; continue; }
    switch (cmd) {
      case "m": x += num(); y += num(); cmd = "l"; break;
      case "M": x = num(); y = num(); cmd = "L"; break;
      case "l": x += num(); y += num(); break;
      case "L": x = num(); y = num(); break;
      case "h": x += num(); break;
      case "H": x = num(); break;
      case "v": y += num(); break;
      case "V": y = num(); break;
      case "q": i += 2; x += num(); y += num(); break;
      case "c": i += 4; x += num(); y += num(); break;
      default: i++;
    }
    pts.push([x * PT, y * PT]);
  }
  return pts;
}

function normSet(pts) {
  const x0 = Math.min(...pts.map((p) => p[0]));
  const y0 = Math.min(...pts.map((p) => p[1]));
  const seen = new Set();
  const out = [];
  for (const p of pts) {
    const q = [+(p[0] - x0).toFixed(3), +(p[1] - y0).toFixed(3)];
    const k = q.join(",");
    if (!seen.has(k)) { seen.add(k); out.push(q); }
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function maxDiff(a, b) {
  if (a.length !== b.length) return `кол-во вершин ${a.length} vs ${b.length}`;
  let mx = 0;
  for (let i = 0; i < a.length; i++)
    mx = Math.max(mx, Math.abs(a[i][0] - b[i][0]), Math.abs(a[i][1] - b[i][1]));
  return +mx.toFixed(4);
}

const refs = {};
for (const m of svg.matchAll(/<path\s+d="([^"]+)"[\s\S]*?id="(path\d+)"/g)) {
  const name = REF_IDS[m[2]];
  if (name) refs[name] = normSet(parseVertices(m[1]));
}

// В эталоне рез учитывался только в ширине шипов (+kerf) и пазов (−kerf), остальные
// кромки стояли в номинале — этот режим движка называется etalonKerf. Обычный режим
// (припуск kerf/2 по всему контуру) проверяется ниже.
const model = BG.model(Object.assign({}, ETALON, { etalonKerf: true }));
const get = (id) => model.pieces.find((p) => p.id === id);

const CHECKS = [
  ["bottom", "bottom", 0],
  ["top", "top", 0],
  ["sideL", "sideL", 0],
  ["sideR", "sideR", 0],
  ["front", "front", 0],
  ["back", "back", 0.4],
];

let fail = 0;
for (const [id, ref, allow] of CHECKS) {
  const d = maxDiff(normSet(get(id).pts), refs[ref]);
  const ok = typeof d === "number" && d <= allow + 1e-9;
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "FAIL"} ${id.padEnd(8)} maxdiff=${d}${allow ? ` (допуск ${allow} — норм. аномалии эталона)` : ""}`);
}

const win = get("top").holes[0];
const winOk = Math.abs(win.w - 91) < 1e-9 && Math.abs(win.x - 7.2) < 1e-9;
console.log(`${winOk ? "OK  " : "FAIL"} окно     ${win.w}x${win.h} at ${win.x},${win.y} (ожид. 91x91 at 7.2,7.2)`);
if (!winOk) fail++;

const acr = get("acrylic");
const acrOk = Math.abs(acr.w - 98.8) < 1e-9 && Math.abs(acr.h - 103) < 1e-9 &&
  Math.abs(acr.strip.y - 74.4768) < 0.001 && Math.abs(acr.strip.h - 22.0232) < 1e-9;
console.log(`${acrOk ? "OK  " : "FAIL"} оргстекло ${acr.w}x${acr.h}, полоса y=${acr.strip.y.toFixed(4)} h=${acr.strip.h}`);
if (!acrOk) fail++;

const ins = get("ins1");
const insOk = Math.abs(ins.w - 99.4) < 1e-9 && Math.abs(ins.h - 44.4) < 1e-9;
console.log(`${insOk ? "OK  " : "FAIL"} вкладка  ${ins.w}x${ins.h} (ожид. 99.4x44.4)`);
if (!insOk) fail++;

// Припуск на рез: лазер снимает kerf/2 с каждой кромки, поэтому весь наружный контур
// каждой детали должен стоять на kerf/2 снаружи контура «после реза» (тот же движок при
// kerf = 0), окно — на kerf/2 внутри, крышка — на kerfAcr/2 снаружи. Проверяется каждая
// кромка: сдвиг ровно kerf/2 и именно наружу.
const KERF = 0.2, KERF_ACR = 0.3;
const cut = BG.model({ kerf: KERF, kerfAcr: KERF_ACR });
const nominal = BG.model({ kerf: 0, kerfAcr: 0 });
const raw = (pc) => pc.pts.map(([x, y]) => [x + pc.off[0], y + pc.off[1]]);
function inside(q, poly) {
  let inn = false;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const [xi, yi] = poly[i], [xk, yk] = poly[k];
    if ((yi > q[1]) !== (yk > q[1]) && q[0] < ((xk - xi) * (q[1] - yi)) / (yk - yi) + xi) inn = !inn;
  }
  return inn;
}
for (const pn of nominal.pieces) {
  const pk = cut.pieces.find((q) => q.id === pn.id);
  let ok, note;
  if (pn.pts) {
    const A = raw(pn), B = raw(pk), e = KERF / 2;
    let bad = A.length === B.length ? 0 : 1;
    for (let i = 0; !bad && i < A.length; i++) {
      const n = (i + 1) % A.length;
      const vertical = Math.abs(A[i][0] - A[n][0]) < 1e-9;
      const shift = vertical ? B[i][0] - A[i][0] : B[i][1] - A[i][1];
      const parallel = vertical ? Math.abs(B[i][0] - B[n][0]) : Math.abs(B[i][1] - B[n][1]);
      const mid = [(A[i][0] + A[n][0]) / 2, (A[i][1] + A[n][1]) / 2];
      if (Math.abs(Math.abs(shift) - e) > 1e-9 || parallel > 1e-9 || !inside(mid, B)) bad++;
    }
    ok = !bad && Math.abs(pk.w - pn.w - KERF) < 1e-9 && Math.abs(pk.h - pn.h - KERF) < 1e-9;
    note = `${A.length} кромок, ${pn.w.toFixed(2)}x${pn.h.toFixed(2)} -> ${pk.w.toFixed(2)}x${pk.h.toFixed(2)}`;
    if (pn.holes) {
      const hn = pn.holes[0], hk = pk.holes[0];
      const frame = (h, pc) => h.x + pc.off[0];
      ok = ok && Math.abs(hk.w - hn.w + KERF) < 1e-9 && Math.abs(hk.h - hn.h + KERF) < 1e-9 &&
        Math.abs(hk.r - hn.r + e) < 1e-9 && Math.abs(frame(hk, pk) - frame(hn, pn) - e) < 1e-9;
      note += `, окно ${hn.w}x${hn.h} -> ${hk.w.toFixed(2)}x${hk.h.toFixed(2)}`;
    }
  } else {
    const ea = KERF_ACR / 2, rn = pn.rounded, rk = pk.rounded;
    ok = Math.abs(rk.w - rn.w - KERF_ACR) < 1e-9 && Math.abs(rk.h - rn.h - KERF_ACR) < 1e-9 &&
      Math.abs(rk.r - rn.r - ea) < 1e-9 && Math.abs(pk.off[0] + ea) < 1e-9 && Math.abs(pk.off[1] + ea) < 1e-9 &&
      // полоса и буквы остаются на месте относительно кромки после реза
      Math.abs(pk.strip.y - pn.strip.y - ea) < 1e-9 && Math.abs(pk.strip.h - pn.strip.h) < 1e-9 &&
      Math.abs(pk.torn.x - pn.torn.x - ea) < 1e-9 && Math.abs(pk.torn.y - pn.torn.y - ea) < 1e-9 &&
      pk.strip.x === 0 && Math.abs(pk.strip.w - rk.w) < 1e-9;
    note = `${rn.w.toFixed(2)}x${rn.h.toFixed(2)} -> ${rk.w.toFixed(2)}x${rk.h.toFixed(2)}`;
  }
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "FAIL"} рез ${pn.id.padEnd(8)} ${note}`);
}

// Посадки после реза: шип шире паза ровно на натяг fit, от kerf это не зависит.
{
  const jn = nominal.j, fit = nominal.p.fit;
  const pairs = [["большой W", jn.tabW[1] - jn.tabW[0], jn.slotW[1] - jn.slotW[0]],
    ["большой H", jn.tabH[1] - jn.tabH[0], jn.slotH[1] - jn.slotH[0]], ["малый", jn.smallTab, jn.smallSlot]];
  for (const [name, tab, slot] of pairs) {
    const ok = Math.abs(tab - slot - fit) < 1e-9;
    if (!ok) fail++;
    console.log(`${ok ? "OK  " : "FAIL"} натяг ${name}: шип ${tab.toFixed(3)} − паз ${slot.toFixed(3)} = ${(tab - slot).toFixed(3)} (ожид. ${fit})`);
  }
}

// Зазор вкладок по длине: вкладка встаёт последней между передней и задней стенками (проём
// ровно H), поэтому после реза она короче H на INS_CLEAR, высота ровно D. Проверяется для
// каждого встроенного размера и нескольких kerf; в 3D вкладка стоит по центру проёма.
{
  const sizes = require("./sizes.js").list();
  for (const s of sizes) for (const kerf of [0, 0.15, 0.3]) {
    const m = BG.model({ W: s.W, H: s.H, D: s.D, frame: s.frame, gap: s.gap, tornOff: s.tornOff, acr: s.acr, kerf });
    for (const id of ["ins1", "ins2"]) {
      const pc = m.pieces.find((q) => q.id === id);
      const len = pc.w - kerf, hgt = pc.h - kerf;
      const pl = BG.placements(m).find((q) => q.piece === pc);
      const start = pl.origin[1] + kerf / 2; // кромка после реза вдоль H
      const ok = Math.abs(len - (s.H - BG.INS_CLEAR)) < 1e-9 && Math.abs(hgt - s.D) < 1e-9 &&
        Math.abs(start - BG.INS_CLEAR / 2) < 1e-9;
      if (!ok) fail++;
      if (!ok || id === "ins1" && kerf === 0.15)
        console.log(`${ok ? "OK  " : "FAIL"} вкладка ${s.W}x${s.H}x${s.D} kerf ${kerf}: ${len.toFixed(3)}x${hgt.toFixed(3)} в проёме ${s.H} (зазор ${(s.H - len).toFixed(3)}, по ${start.toFixed(3)} с торца)`);
    }
  }
}

// Check the physical channel between the front wall and frame after cutting,
// independently of the SVG kerf allowances and the sheet's part spacing.
for (const size of require("./sizes.js").list().filter(s => s.builtin)) {
  const m = BG.model({ ...size, kerf: 0, kerfAcr: 0, acr: 2.2 });
  const piece = id => m.pieces.find(pc => pc.id === id);
  const channel = piece("sideL").w - m.p.t - piece("front").w;
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  const ok = close(channel, 2.4) && close(channel - m.p.acr, 0.2) &&
    close(piece("ins1").h, size.D) && close(piece("front").w, size.D + m.p.t) &&
    close(piece("acrylic").w, size.W - 0.6) && close(piece("acrylic").h, size.H + m.p.t);
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "FAIL"} ${size.id}: lid channel ${channel.toFixed(2)} mm`);
}

console.log(fail ? `\n${fail} FAIL` : "\nВсё сходится с эталоном.");
process.exit(fail ? 1 : 0);
