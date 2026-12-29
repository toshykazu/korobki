# Layout page — specification

The layout page (`layout.html`) packs box pieces onto one sheet of material before cutting.
It was designed with the owner in a grilling session (December 2026); this file records what
was decided and why. Code: `nesting.js` (engine and SVG export), `sizes.js` (box size list),
`layout.html` (UI). Checks: `node test-nesting.js`.

## Model

- **No orders, no ledger.** Each layout is stateless: the sheet in the plotter right now plus
  what the owner wants cut from it. Nothing is tracked between sheets.
- **Sheet** = material (plywood or acrylic), a rectangle W × H typed every time (no list of
  recent sizes, no keep-out zones), thickness, kerf, fit. Every plywood piece on the sheet is
  computed with the sheet's thickness, kerf and fit.
  No separate rotate button: turning the whole sheet (swapping W and H with the grain) never
  changed how many pieces fit, and turning only the grain is what the sheet grain switch does.
- **Box size** = W, H, D, window frame, lid gap, TORN offset, acrylic thickness. Sizes live in a
  list in the browser (`localStorage`, key `korobki-sizes-v3`), shared with the configurator:
  the three built-in sizes use a 2.4 mm lid channel. Sizes saved in v2 with the temporary
  2.6 mm channel return to 2.4 mm. The configurator has "save size for layout", and a card
  on the layout page can add a size from W/H/D with the other fields at their defaults.
- **Card** = one box size. Plywood card: a "whole boxes" counter plus individual piece counters
  (bottom, top, side left, side right, back, front, insert). Individual pieces add to whole
  boxes. A whole box is all eight plywood pieces (both sides, two inserts). Acrylic card: lids.
- **Count** = an exact number or **max** ("as many as fit"). Exact items are placed first; then
  max entries fill what is left, top to bottom (per card: whole boxes, then pieces in list order).
  What does not fit is listed as "did not fit"; the layout never fails.

## Packing

- By **bounding rectangles** (MaxRects, several orderings and scorings plus seeded random
  orderings, the most compact accepted result kept). True-shape nesting was rejected: tabs of
  mating pieces cannot interlock and pieces fill ~94% of their rectangles anyway.
- **Gap** 1 mm between pieces, **margin** 5 mm from the sheet edge (both editable, remembered).
- **No common-line cutting on plywood**: tabs and kerf compensation make neighbouring edges
  differ.
- **Windows**: each placed top piece offers its window (inset by the gap plus 0.47 mm for the
  rounded corner) as free space. On by default, a checkbox turns it off. Cut order does not
  matter: everything stays on the bed supports.
- **No mirroring** (the face side of plywood matters). 180° turns are free; a 90° turn only where
  the grain rule allows.

## Grain

- Sheet grain: along the sheet width or along its height (asked every time — how an offcut lies
  in the plotter is not known in advance). A "doesn't matter" option existed and was removed
  (December 2026): plywood always has a grain, and pieces that may lie either way are set per
  group below. Saved "doesn't matter" reads as along the width. The engine still accepts
  `grain: "none"` (tests use it).
- Per piece group, editable on the page. Defaults: **sides horizontal and bottom front-to-back**
  (along box H); front/back, top and inserts free. An experiment showed the default rules cost no
  boxes on any tested sheet, while also fixing front/back costs at most one box on mid-size sheets.
- The summary shows a **hint** when changing one group's rule would gain or lose boxes: the page
  solves the alternatives itself after the main layout (loosen each constrained group, constrain
  each free one) and reports only real differences.
- Preview draws a light wood texture running along the sheet grain.

## Acrylic

- Same page, material switch. The sheet asks for the acrylic thickness, the **plywood
  thickness of the boxes** (lid length = H + t; shared with the plywood sheet) and the
  **kerf in acrylic** (its own value, not the plywood kerf).
- **Cut allowance**: as on plywood, the whole outline of a piece goes outward by half the
  sheet's kerf, so the piece comes out of the cut at its intended size. In a common-line grid
  the pitch is therefore the lid size plus one kerf — exactly what the one shared cut removes.
- **Common-line cutting**: lids of one size are packed as zero-gap grid blocks; each shared
  straight edge is cut once (large cut-time saving). Corner arcs (r 1.39) stay on every lid.
  Different sizes are separate blocks with the normal gap. A checkbox turns it off.
- **Engraving**: matte band with clear TORN letters — one filled even-odd object "band minus
  letters" per lid, red (`#ff0000`), no stroke.

## Export (for CorelDRAW, which drives the plotter)

- One SVG per sheet, 1:1 in mm, origin at the sheet corner, hairline strokes (0.0762 mm).
- One group per piece (per grid block for lids). Cut lines `#1b1918`, top pieces `#000000` as in
  the reference file, engraving red fill.
- Nothing else except a plain blue (`#0000ff`) sheet outline rectangle, easy to select and drop
  before cutting. No labels, no text, no layers.
- File name: `raskladka_fanera_<t>_<W>x<H>.svg` / `raskladka_akril_<acr>_<W>x<H>.svg`.
- No manual editing on the page: the owner adjusts in CorelDRAW if needed.

## Defaults chosen without the owner (change on request)

- Engraving colour red; lid corners rounded even in common-line grids.
