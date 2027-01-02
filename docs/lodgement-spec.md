# Lodgement page (lodgement.html)

A foam insert ("ложемент") holds a printed Torn figure in a display box. The page poses the
figure in the box, shows it sunk into the foam, and exports the laser path of its seat as a
1:1 SVG for CorelDRAW. It started as a one-off tool for Nessie in torn-collectibles
(2027-01-01) and became the third tab of korobki for every figure.

## Figures

- 16 figures are built in: Stingray Plushie, Horse Head, XXX (the Bottle of Moonshine model),
  First Aid Kit, Melee Cache, Nessie, AK-47, ArmaLite, XANAX, Cesium 137, Jackhammer,
  Chainsaw, Donator Pack, Love Juice, Armor Cache, Diamond Blade Knife. The catalogue is
  `figures.js`; where a model had several STL versions, the newest was taken.
- The meshes live in `figures/<id>.js`, made by `tools/pack-figures.py` from the STL files in
  `~/Downloads/ddx models/` and `~/Downloads/3D Printing/!Torn Items/`. Each model is welded,
  decimated to 250,000 triangles and quantised to 14 bits per axis, about 1.3 MB per figure.
  Measured on Nessie and Stingray, the cut from the decimated mesh differs from the cut from
  the full STL by 0.005 mm on average. A file is loaded by a `<script>` tag only when its
  figure is chosen, so the page works from `file://` and stays light.
- **Own STL**: "Загрузить свою STL…" replaces the model of the current figure with any binary
  or ASCII STL, at full resolution. The file is kept in IndexedDB (`korobki-lodgement`)
  until "Вернуть встроенную". Both switches keep the printed length of the longest side, so
  the pose and the physical size carry over.

## Settings

All are remembered per figure (`korobki-lodgement-v3` in localStorage).

- **Rotation** X, Y, Z in degrees, applied in that order about the box axes. The gyroscope in
  the corner turns the view only, never the figure or the cut. Dragging the view works like the
  configurator's turntable: a horizontal drag turns the box about its own vertical axis (Z), a
  vertical drag tilts it about the screen's horizontal axis.
  The assembly, top and side views share one perspective camera; they differ only in the
  starting angle.
- **Print size**: a scale in % of the STL and the three sizes of the figure at zero angles.
  Typing any one size sets the scale; rotation never changes these numbers, so one caliper
  measurement of the print is enough. Defaults: Nessie 91 mm long, Cesium 137 101.25 mm,
  Stingray 87 mm (measured); Horse Head 66.9, the bottle 61.1, Diamond Blade Knife 112.7,
  Jackhammer 112.9, Chainsaw 110.9, AK-47 140, ArmaLite 138 mm (fitted to the old Corel cuts);
  the rest 100 %.
- **Box**: any size of the shared list (`sizes.js`). The default is the first built-in box the
  figure fits at its default pose, so long figures get 79.4 × 174.4. The box is drawn from
  `BoxGeometry.placements()` at nominal size (the plywood thickness of the configurator,
  no kerf).
- **Foam**: thickness (30 mm; Nessie 22 mm), pad (2 mm, the slice cut off the plug and laid back under the
  figure) and inset (0.75 mm: the path moves inward on every side; the laser burns a wide
  groove in foam, and the old lodgements were cut 0.75–1.0 mm inside the figure).
- **Blank**: width between the inserts less 0.46 mm × inside length plus 0.4 mm. That is the
  92.6 × 99.8 mm blank of the deep box in `LOJEMENT_21.cdr`.
- The default pose puts the thinnest side down and the length along the box. Nessie starts at
  X 65°, Y 3°, Z 34°, Melee Cache at zero angles, and Stingray at X 91°, Y 0°, Z 134.5° on a 21.3 mm pad:
  diagonal in the blank, tail towards the front left corner, as it was cut in `LOJEMENT_21.cdr`
  (owner, 2027-01). Saved Stingray values still at an old default (pose 90 / 0 / 0 or 90 / 0 / 134.5, pad 2) move to it.

## The seat

The figure is turned and scaled, centred over the bottom by its rotated bounding box, and
lifted until its lowest point rests on the pad. Every triangle is clipped at the foam
surface, and what lies below is rasterised onto the bottom plane: 12 px/mm while a control
moves, 50 px/mm for the export. The outline is traced, simplified and moved inward by the
inset with Clipper (`vendor/clipper.min.js`). Rasterising the clipped surface rather than one
section keeps overhangs: the plug must come out through the widest part below the surface.
The seat is only ever the outer outline: holes in the footprint (the gap between a handle and
a bottle, a trigger guard) are filled before tracing, because an island of foam inside the cut
could not stay in place (owner's decision, 2027-01).

Warnings: the figure touches the lid or the walls, the cut crosses the blank edge, or there is
no cut at all. These block the export. Also reported, without blocking: the inset removed an
outer part of the footprint, there are several closed paths, or the figure is fully sunk.
The lid clearance opens the side view with a dimension line from the highest point up to the
lid.

## Export

One SVG per seat, 1:1 in mm, origin in the top left corner of the blank, hairline 0.0762 mm,
black. It contains one group: the seat path first, then the outline of the blank. The front
wall is at the bottom. The title and description record the figure, the STL, scale, angles,
pad and inset. The file name is
`lodgement-<id>-<length>mm-X..-Y..-Z..-pad..-in...svg`.

## Files

- `lodgement.html`: the page.
- `lodgement-geometry.js`: pose, footprint, inset, SVG, STL parsing and mesh decoding
  (UMD, tested in node).
- `lodgement-scene.js`: the Three.js view and the gyroscope.
- `figures.js`: the catalogue, default poses and sizes, and the loader.
- `figures/*.js`: the built-in meshes, generated.
- `tools/pack-figures.py`: rebuilds `figures/`. It needs numpy and fast-simplification.
- `vendor/three.min.js`: Three.js r180 bundled as the global `THREE`
  (esbuild IIFE of `three.module.js`).
- `vendor/clipper.min.js`: clipper-lib 6.4.2.
- `test-lodgement.js`: checks of the geometry and of every built-in figure.
