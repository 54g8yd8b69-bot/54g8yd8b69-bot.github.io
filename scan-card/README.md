# Scan Card

One app for everything that starts from a patient scan. The scans are loaded, oriented and tidied **once**; the tools
are tabs that all work on those scans.

| tab | what it is | address on the site |
|---|---|---|
| Scans | load, check orientation, tidy and trim, choose a tool; keeps the case file | `/scan-card/` (the hub) |
| Models | Model Card: scan to printable model (base, hollowing, label, bite hinge) | `/scan-card/model/` |
| Analysis | Analysis Card: tooth widths, Bolton, space, arch form, occlusion, restorative space, report | `/scan-card/analysis/` |
| Splint | Splint Card: splints and guards, canine and front guidance ramps, checked against the opposing arch and in simplified excursions | `/scan-card/splint/` |
| Compare | Compare Card: a later scan of the same arch lined up on the first (trimmed closest-point fit), coloured by the difference | `/scan-card/compare/` |
| Prep check | Prep Card: a marked preparation's undercuts, wall angles, total occlusal convergence, wall heights and occlusal clearance | `/scan-card/prep/` |
| Trays | the existing Tray Card page, as it is | `/tray-card/` |
| Wax-up | the existing Wax Card page, as it is | `/wax-card/` |

Each tool page is still a complete app when opened on its own address (with its own Load and Orient steps).

**Designing on the model.** Build a model with its base on the Models tab, then press "Use the models in the other tools"
(Models, Export step), or choose "Tools work on: Models with base" in the Scans tab's last step. Trays, Analysis, Splint,
Compare, Prep check and Wax-up are then given the model, base and all, in place of the raw scan. The model is kept in
the scan's own coordinates with the scan's matrix, so it sits exactly where the scan does, and the arches stay in their
bite. Tray Card and Wax Card get it as `upper-model.stl` / `lower-model.stl`. Models itself always starts from the scans.
An arch with no finished model goes on as the scan. Changing a model, or switching back to the scans, restarts the tools
that were working on it (Tray Card and Wax Card ask first). The choice is saved in the case file (`data.scanCard.source`).

**Analysis: retained primary and small teeth; Hypodontia Card.** In the Teeth step a tooth can also be marked *Retained primary*
(the permanent tooth is absent and a primary tooth stands in its place: its two contact points are clicked, it is named URE
for UR5, adds nothing to sums or Bolton, and the space it holds is listed with the missing teeth) or *Small / peg* (measured
as usual, then set against a target). Tooth numbers are Palmer by default (a case saved with FDI keeps FDI). The same page is
Hypodontia Card's 3D space analysis (`/hypodontia-card/space/`, built by `tools/build_scan_card.py` with
`window.ANALYSIS = { profile: 'hypodontia', planner: '../' }`): its steps run Teeth and widths → *Space for missing and small
teeth* (space now at contact level against a target per tooth: the same tooth on the other side, a textbook average —
Wheeler's — a Bolton share, or typed) → crest, vertical space and implant sum → Bolton, space, arch, measure, report. It takes
the planner's chart (*Use the planner's chart*) and sends its figures back (*Send to Hypodontia Card*), through the suite's
store on the device (`hypo:chart`, `hypo:space` in IndexedDB `notile-suite`, ignored after 12 hours). The planner itself is
`/hypodontia-card/index.html`, a plain page like Trauma Card. Targets are kept in the case (`data.analysis.hypo`).

**Prep check and the tooth's axis.** The prepared surface is everything on the tooth inside the margin and on the biting side
of it, judged along the tooth's own axis: an upper incisor leans forward, so from straight above its incisal part lies
outside its own margin. The axis is the direction (within 40° of the occlusal axis) along which the margin takes in the most
surface, scored against its tilt, then set along the side walls. The path of insertion starts there.

**Prep check: onlays and inlays.** Choose Crown, Onlay or Inlay / partial in "The prepared tooth". Crowns are measured
as before. For onlays and inlays it also reports occlusal room per quarter against an adjustable target (closest and
typical), the remaining wall thickness of each cavity wall (a note to consider cusp coverage below the target), the
isthmus at its narrowest, the total taper of facing walls, the gap from the margin to each neighbour, and occlusal
contacts near the margin when the opposing arch is in the bite. Targets are adjustable starting points, not rules.

**Survey.** A surveyor for partial dentures: tilt the path of insertion, see survey lines and undercut depth in gauge
bands (0.25 / 0.5 / 0.75 mm), tap abutment teeth for their buccal and lingual readings, and build a blocked-out model
(a closed solid, optional relief, optional clasp-tip undercut kept on chosen teeth) to download as STL or keep in the
case file (`survey-blockout`, `data.survey`).

**Shells.** A provisional crown, a shell to reline, or a matrix, from a second scan of the arch. Load a scan taken before
the preparation (or a wax-up): it is lined up on the unchanged teeth. For a crown or shell, mark the prepared tooth and
its margin (or use Prep check's marking). The crown is the material inside the "before" surface and outside the
preparation plus a cement space, up to the margin, worked out on a 0.1 mm grid. The margin is followed along the tooth's
surface between the tapped points, so a leaning incisor needs no axis. The shell keeps only a set thickness under the
outside. A thickness map flags anything under 0.5 mm. For a matrix, tap the teeth to cover: it is a slab over the wax-up
as seen from the biting side (no undercuts, so it prints rigid), with a space over the teeth, a set thickness, a reach
and height, and an optional injection hole over each tap. STL downloads in the scan's position; the case file keeps the
second scan and the result (`shell-shape`, `shell-part`, `data.shell`).

**Spaced model for a VFR injection stent (Shells).** Load the wax-up as the arch scan, build its model with a base on Models
and choose "Use the models in the other tools" (or load the based wax-up model in Shells on its own). Choose "Spaced model
(VFR)", tap the waxed-up teeth and set the spacer: its thickness (the clear silicone's), how far across the teeth, how far
past the first and last tapped teeth, and how far down from the tips. The spacer is joined to the model (Manifold), tapers
off at its edges, and leaves every other tooth and the base exactly as they were. Print the spaced model and the wax-up
model; the lab vacuum-forms a retainer on the spaced model, fills its spaced part with clear silicone (e.g. Exaclear) and
seats it on the wax-up model.

**Automatic tooth numbering (Shells, Analysis).** `findTeeth` in core.js finds the teeth on an arch scan or model and gives
each its FDI number, by geometry (no trained model): the arch seen from the biting side, the tooth row straightened out,
boundaries at the embrasures, and numbers from the midline by typical widths, allowing for missing teeth (hypodontia,
extractions, closed spaces) and part arches. Shells' Teeth step has "Tap for me 13 to 23"; Analysis has "Find the teeth",
which fills each tooth's contact points and marks skipped numbers missing. Tap a number on the scan to correct it. It is a
first pass to check: crowded incisors, splinted or bridged teeth and closed spaces can come out a tooth out.

**Splint: marked teeth.** The Margin step marks the teeth the appliance covers (the method of Tray Card's tooth-supported trays).
The first time it opens it finds the teeth itself (`findTeeth`) and marks them all; "Mark teeth" adds a tooth where you click and
drops one when you click its mark; "Clear" goes back to the whole-arch margin. With teeth marked, the margin is the set depth
below each marked tooth's own tip (the tips joined along a line through the teeth, which the rest of the design then follows),
and the appliance covers only what is joined to each tooth above that depth and within its own size (plus 1 mm; 7 mm for a
tooth tapped by hand). A flood that goes down a crown under its bulge stops where the surface turns out again (the gum). Beside
the teeth nothing is covered: where the gum stands above the depth, the margin rises to 0.3 mm above it at the tooth's edge. A
gap of 3–30 mm between marked teeth is bridged on the crest of the ridge (1 mm deep), so the appliance stays in one piece; a
flat table runs across it. The marks are kept in the case file (`data.splint.params.teeth`, in the scan's own coordinates); a
case saved before this keeps its whole-arch margin.

**Articulator.** An average-value articulator: the arches mounted in their bite on a Bonwill triangle (101.6 mm) and
Balkwill angle (26°, the values Splint uses), sagittal condylar guidance, Bennett angle and immediate side shift (left and
right separately if wanted). Forward, side and back movements are guided by the teeth: at each step the condyles run down
their paths and the jaw turns about the hinge axis until the teeth (or an appliance) touch. It shows the contacts, the
working and non-working sides, canine guidance or group function, non-working-side interferences, the paths of the
incisal point and canines and the opening. Either arch can be swapped for the Splint tab's splint, Shells' wax-up or an
STL. Recorded jaw motion is not read yet. Saves `articulator` in the case.

**Obturator.** On an upper scan of a maxillectomy defect: a path of insertion (or Survey's), the defect margin and the
plate outline tapped, then a plate of set thickness and a bulb with set relief off the defect walls, a flat or domed top,
and a closed hollow, an open top with a separate lid, or a solid bulb. The weight saved and the thinnest wall are shown.
A surgical obturator variant gives a plate up to and past a resection line on a pre-op scan. A closed hollow needs a vent
to print (not added); clasps are not added yet. Roles `obturator`, `obturator-lid`.

**CBCT.** Opens DICOM on the device (a folder, files, multi-frame files or a zip; uncompressed, deflated, RLE and JPEG
Lossless, and 12-bit lossy JPEG as i-CAT and other CBCT machines write it; JPEG 2000 and JPEG-LS are named as not read yet) with `dicom.js`, which keeps only technical tags: names, IDs,
dates of birth and the like are never decoded. A scan whose files give no slice positions (one file, every slice a
frame, as some CBCT units export) cannot say which way up it is: its first slice is taken as the top, the page says the
order was assumed, and "Flip top to bottom" turns it over. Axial, coronal and sagittal slices with windowing, and "Image" in
the bar above the slices — on every step — for Brightness and Contrast (the window's level and width under plain names,
in step with the Level and Width sliders, the presets and the Window tool) and Sharpness (each slice's picture moved away
from the average of its surroundings, about a voxel round each point; below 0 it is smoothed instead). Sharpening is for
the eye only: nothing is found or measured from the sharpened picture; the setting is kept on the device and in a saved
case. A 3D view (MIP or
surface) and a surface STL, a panoramic along a tapped or proposed arch with cross-sections and mm rulers, distance and
angle. The cross-hair can be turned: drag a round handle on its lines (or `[` / `]`) and the other two slices become
oblique slices at that angle, square to each other; taps, scrolling, measurements and the tooth overlay follow the turned
planes, and Straighten puts them back. Pick a tooth: tap it anywhere on the crown. Its outline is drawn in the slice where the crown is widest (rays from its
middle to the edge of the bright tissue, carried across where it touches the next tooth) and followed from slice to slice
both ways: at each slice the edge is looked for near where it was — a fall in grey from the tooth's own level there —
and where none can be seen (a root lying against bone as bright as dentine) the outline stays as it was. A root or cusp
that has split off only narrows; the biting side ends where the crown stops narrowing (the tooth above); a root ends at
its tip, or where what is followed stops narrowing in bone. Roots standing in bone are then drawn again: followed voxel by
voxel, bone as bright as the root comes out as bumps and spikes on it, so from the level where the tooth first stands in
bone (for 1½ mm running) each piece of it in a slice — hollows filled — becomes a smooth closed curve instead (a few
harmonics round its middle) and is followed down the root on its own. In each slice the root's edge is looked for afresh
along rays near the curve of the slice before — the nearest fall from tooth to something darker, put where the grey passes
the threshold — and the curve is fitted to the edges of that slice and of those just above and below. Where no edge shows
the root keeps its shape; it may widen only little by little, and only out to an edge it was already on; it ends where its
own edge stops showing, where it is no longer as bright as tooth, or where the curve lies open on two opposite sides onto a
plate of bone, and a thin tip is carried on tapering for at most 2 mm. Where the pieces part (a furcation) each part
starts its own curve; a curve that comes to hold two roots — pinched to a waist with no tooth across it — parts into two
by itself; two roots not yet parted (an outline with a deep waist) are left as followed. If the outline goes wrong from
where it was started (a tap by the biting surface, where the opposing tooth is met) and the older flood finds a tooth
standing upright, it is followed once more from the middle of that crown. A root that leans steeply away, or runs close
along a plate of bone, may still be followed only part of its length, and where root and bone cannot be told apart its end
is a guess: the eraser and "Not tooth" taps tidy it, and a tap on the neck of the tooth rather than its biting surface
gives the outline its best start. A tooth lying across
the slices (impacted, on its side) is outlined by the older flood from the taps instead.
"Outline by: Model" draws the outline with a trained network in place of those rules: ToothSeg's instance network
(Isensee, van Nistelrooij, Krämer, Vinayahalingam and others; weights CC BY 4.0, trained on the ToothFairy2 scans),
run on the device with ONNX Runtime Web in a worker of its own. Where its pack is beside the page it is the outline of
choice ("Rules" stays one press away, and is remembered). Nothing is fetched before the page has asked: the pack
(`cbct/toothseg/`, about 76 MB: the engine's WebAssembly and the weights) is downloaded once, checked (size and
SHA-256) and kept in the browser's store; the scan is never sent anywhere. The network is given a cube of 0.2 mm
voxels round the tap (centred on the rules' outline, 4½ mm to spare; about a minute on one processor thread) and
marks each voxel as background, the middle of a tooth or its rim. The middles are the teeth, each grown out into the
rim; the tapped one becomes the outline, and a tooth the network joined to the one it bites on is parted at the narrow
bridge between them (the page says when). Until the pack is downloaded a tapped tooth is outlined by the rules and the step says so; while the model is
fetched or working, the rules' outline is shown as a stand-in — amber in the slices and in 3D, marked "stand-in" — and
is replaced when the model's arrives (on the Root canals step the canals are then found again by themselves). The answer is kept with
the tap, so cuts with the eraser, "Not tooth" (a 1 mm ball) and going back to "Rules" do not run it again. The
replica's surface is set between voxels at the grey half way across the model's outline. On the two real scans it
was tried on (0.25 mm and 0.2 mm voxels, from two makes of scanner) its outlines followed the roots to their tips without
the bumps the rules leave, and the canal finder reached further inside them; it has no ground truth there, it was
trained on other scanners, and it is not certified medical-device software. In the single-file copy of the suite and in
the Claude artifact copy the pack is not there: “Model” says so, and the rules are used. Then a closed replica STL, optionally enlarged and
with a handle, for preparing the socket in autotransplantation. Root canals: the pulp chamber and canals of the picked
tooth. A canal narrower than the scan's blur is only a faint dip in the dentine's grey, so two things are done. The wide
hollows (chamber, wide canals) are cut where the grey is midway between pulp and dentine. Narrow canals are followed
as lines from slice to slice across the tooth's own axis: at each voxel the dip below the dentine walling it in (in at
least three of four directions, so the tooth's darker rim is not a canal) is measured, and the line along which that dip
adds up to more than noise does — moving at most one voxel sideways per slice, starting from the chamber or a canal
already found — is a canal; it ends where the dip ahead is lost in the noise. A dip within ⅓ mm of the tooth's own
outline scores nothing (the darker rim, or the ligament just outside). The noise floor is read from plain dentine, not
from within 1 mm of a wide hollow: a hollow's flank dips too, and counted as noise it raised the floor by a third in a
tooth with wide canals — enough to lose a faint second canal. A line leaves the chamber rootwards: it has no part at or
above the chamber's roof (horns do not count as the roof), a short line that leaves a hollow only to return to the same
hollow is that hollow's flank, and so is a line that keeps within 1.4 mm of a hollow or canal already found for half its
way or more with less than half that one's dip — a second canal (an MB2) runs apart and at most closes in at its end, and
two canals side by side in one narrow root (a lower incisor's, a millimetre apart) each dip about as deep as the other, so
each is a canal of its own if it runs 2 mm or more. Each is drawn as a tube as wide as its
dip says it is for the scan's blur. "Faint canals" (fewest … most, standard to begin with) sets how much dip a line
must add up to before it is drawn: towards "most" a faint second canal or the web between two canals is followed, and
now and then the grain of the dentine; "Canal threshold" only places the edge of the chamber and wide canals.

The grey levels the finder works from are the tooth's own (its voxels fall into dentine and enamel; soft tissue is read
just outside it). They used to be the rules' levels for the tap, read in the one slice the rules start from: those
differ from tap to tap, and the same molar gave three canals or four according to where it was tapped.

A canal goes on to the end of its root whether the scan shows it or not, so what is found is carried on. The roots are
read from the tooth's own outline (its pieces slice by slice: a piece with nothing below it, after 1½ mm of root of its
own, is a tip). A line that gives out short of its root's tip is taken on to ¾ mm from the tip along the likeliest
course — through what dip there is, otherwise down the middle of the root — or into the first canal or hollow it meets;
a root that no canal reached gets one from the chamber the same way. Such a stretch counts as seen only where its own
dip stands out as a found line's must; the rest is **presumed**, and is kept apart everywhere: yellow in the slices and
in 3D, its own line in the read-out, in the STL only while it is shown, and "Presumed course: Hidden" leaves what the
scan shows. It says where a canal should run, not that one was seen there.

In the slices the canals are a layer of their own, worked out four times as fine as the slice (the finder's answer is read
between the voxels: a hollow's smooth edge, and a narrow canal wherever the slice, one voxel thick, touches its tube) —
red where seen, yellow where presumed — and in 3D an orange solid inside a pale glass tooth,
with volume, length, canals side by side in the root, how much was followed by its faint dip alone and how much is
presumed, "Slices along the tooth" to walk down the root, and an STL. What a scan cannot show is not drawn as seen:
canals narrower than about a voxel, the last millimetres towards an apex, side canals and the webs between canals. Root
fillings (bright) are not canals. Needs voxels of about 0.4 mm or
smaller; 0.2 mm or finer shows far more. The case keeps the CBCT work, the turned planes and
the replica (`cbct-replica`), never the CBCT itself.

**Intraoral scans on the CBCT.** The CBCT tab's "Intraoral scans" step brings a surface scan of the upper or the lower
teeth (STL, PLY or OBJ: a file opened there, or the Scans tab's own scan, lent through `SCANHUB.scan(jaw)` — the surface
only) into the CBCT's coordinates, as implant-planning programs do before anything is planned, and then shows it with the
CBCT: an outline in each of the three slices (turned ones too) and in the cross-sections (`dicom.js: meshCut`), the scan
itself in 3D, and one switch per scan in the bar above the slices that takes it away and brings it back on every step.

Lining up, in `dicom.js: alignScan` against `scanReference` (the CBCT's own tooth surface, where its grey is half way
between soft tissue and enamel, with a coarse map of distances to enamel):
- *By itself.* The scan is stood up as an arch (`autoOrient`) and its arch line laid on the CBCT's (`proposeArch`). Round
  that place some 30,000 others are scored on the distance map — 18 mm up and down, because the arches may be apart in
  the CBCT, a few millimetres sideways, turned and nodded up to 12° — the best few are settled on the map in all six ways,
  and from the best three the scan's crowns (what lies within 7 mm of its biting plane) are drawn onto the CBCT's surface
  by trimmed closest points: each round only the nearest 60 % count, so the gum (which a CBCT's surface does not have),
  scatter from a restoration and a tooth that has moved do not pull the rest. A scan opened under the wrong arch is tried
  as the other and moved there when it fits.
- *By matching points.* The same spot tapped on the scan (which stands alone in the 3D view meanwhile) and in a slice,
  three or more times; the fine fit follows.
- *Fine fit.* The closest-point stage alone, from where the scan is.

The fit is reported as measured — the distance within which half of the crown points lie from the CBCT's surface, and the
share within 0.5 mm — and marked "check the fit" when that median is over 0.35 mm or fewer than 55 % are within 0.5 mm.
The CBCT's surface is itself only good to about a voxel, so the numbers say that the scan sits on the teeth, not how well
to a tenth; the outline in the slices is the check. Small fields of view, part arches and heavy metal scatter are where
"by itself" gives up and matching points are needed. The lined-up scan downloads as an STL in the CBCT's coordinates. A
scan's file name is never shown, stored or logged (it usually carries the patient's name); the case keeps a fingerprint
of the mesh and its motion, not the scan, and puts the same scan back where it was when it is opened again on the same
CBCT — the Scans tab's by itself.

**The ID canal.** The CBCT tab's "ID canal" step outlines the inferior dental canal on each side: a pink tube cut by
every slice and cross-section for its outline, a band along the panoramic, a tube in 3D, a switch in the bar above the
slices, and the distance from the cross-hair to its outline in the read-out. It is found in `dicom.js`
(`mandibleLine`, `idcPrepare`, `idcSolve`):
- *The jaw's own line.* Below the crowns (12 to 34 mm under the level where the teeth are brightest) the middle of the
  bone is traced along rays from the middle of the mouth, rami included as far as the scan has them. Each side is then
  straightened: cuts across the jaw every ½ mm, 24 mm wide on a 0.3 mm grid.
- *The ring in each cut.* In a CBCT the canal is a soft tube with a thin bright wall, often lying in marrow as dark as
  itself; so each cell inside the jaw is scored as the middle of a ring — eight sectors of a thin ring at 1.2 to 2.4 mm,
  each brighter than the middle (up to a ceiling, so thick cortex counts no more than a canal's own wall) and brighter
  than what lies outside it, the two weakest sectors left out. "Inside the jaw" asks for bone to both sides and the
  jaw's lower border below, inside the scan: a scan that ends above the lower border has no candidates, and says so.
- *The line.* The best line through the cuts — paid each cell's score less a fee, charged for moving, free to begin and
  end where the score carries it — is cut back to its smooth run (a canal does not kink; a line hopping between marrow
  spaces does) and ended at the mental foramen, found as a pit in the jaw's cheek-side surface near the line. A row of
  rings that leads to no such opening, or that wanders, is **not offered**: marrow spaces in spongy bone line up in the
  same way, and the made-up trabecular jaw without a canal showed it.
- *Guiding it.* "Canal point" taps (in any slice or cross-section) are points the line must pass, settling on the best
  ring within 0.6 mm of each; "Canal end" taps end it, in front or behind, whichever half of the line they lie in;
  "Straight" draws a smooth line through the taps whatever the scan shows. A side is told from where a tap lies. With no
  row of teeth to find the jaw by (an edentulous jaw), nothing is found by itself, but the canal can still be drawn.

It is a proposal to check against the slices, and the step says so: canals with no wall of their own, a second (bifid)
canal, a loop in front of the foramen and whatever lies outside the scan are not drawn. It has been tried on very few
real scans. The case keeps each line as drawn, the taps, the width and whether it shows; the tubes download as an STL.

**Models with a base are stood on their base.** When a scan has a large flat base (a printed or plaster model, solid or
hollow), orientation stands it on that base. If the base is tilted from the biting surfaces by more than about 9°
the cusp tips decide instead, and beyond 25° it warns. Raw scans are oriented exactly as before.

**Lining up with a bite scan.** Once both arches are loaded, the Load step offers "Line up with a bite scan…": load the
buccal bite registration (STL, PLY or OBJ) that the scanner exported with the arches. If the bite scan shares an arch's
file coordinates (most scanners export it that way), that arch is placed at once and the other arch is fitted to the
rest of the bite scan by trimmed closest points. If the bite scan matches neither arch, it asks for three spots on the
bite scan and the same three on the lower (cusp tips, far apart), then fits the upper. The result is baked into the
upper scan so that both arches share the lower's file coordinates, and it counts as "in the bite" from then on (case
file, every tool). The box reports how each arch was placed, the median gap of the bite scan on each arch, and how close
the arches come.

## Layout

```
scan-card/
  src/             the source: edit here
    index.html       the hub
    model.html  analysis.html  splint.html  compare.html  prep.html  survey.html  shell.html
    articulator.html  obturator.html  cbct.html
    core.js          shared engine: shell, 3D viewer, mesh tools, scan loading, orientation, trim, case file, hub hand-off
    solid.js         scan to watertight solid, booleans, hollowing, lettering (Manifold, WebAssembly)
    dicom.js         CBCT/DICOM reading (technical tags only), volume tools, the synthetic test phantom, and everything
                     round the trained tooth model (the cube given to it, the teeth made from its answer); lining a
                     surface scan up with the CBCT; the ID canal finder
    toothseg-worker.js   the worker that runs the tooth model (bundled with ONNX Runtime Web into cbct/toothseg/worker.js)
  cbct/toothseg/   the tooth model's pack: engine .wasm, weights in parts, manifest.json, NOTICE.txt (tools/toothseg/README.md)
  index.html  model/  analysis/  splint/  compare/  prep/  manifest.webmanifest     built for the site: do not edit
  dev/             test harness, tests and conventions (see dev/README.md)
tools/build_scan_card.py     builds the site pages (and the artifact copy) from src/
```

`src/` runs as it is from any static server, given `manifold-wasm.js` beside it (the build writes one) and access to
jsdelivr for three.js, three-mesh-bvh and manifold-3d. That is also exactly what the Claude artifact copy contains.

## Building

```
npm i three@0.160.0 three-mesh-bvh@0.7.8 manifold-3d@3.5.5 esbuild@0.24.0        # once, in any folder: the "deps" folder
python3 tools/build_scan_card.py --deps <deps>                                   # the four site pages + manifest
python3 tools/build_scan_card.py --deps <deps> --artifact <out> --tray <Tray Card artifact files> --wax <Wax Card artifact files>
```

The site build bundles the libraries (the site's CSP allows no CDN), inlines the WebAssembly engine into the two pages
that use it, and adds the site head. After a build: bump `CACHE` in `/sw.js` if a page was added, run `tests/smoke.js`,
and rebuild the offline single file (`tools/build_offline_suite.py`), which carries Scan Card and its tools too.

## How the hub and the tools talk

Everything is same-origin frames and plain function calls; nothing is posted or uploaded.

* The hub sets `window.SCANHUB` before any frame exists. `core.js` looks for `parent.SCANHUB` when a page starts
  (`N.HUB`, `N.EMBED`). A tool page that finds it:
  hides its own Load / Orient steps (Model Card also its Trim step) and its top bar, turns off its own autosave, sends
  dropped files, "Save case" and every download to the hub, and registers a small API with the hub:
  `importCase(blob)`, `exportPart()`, `clear()`, `hasScans()`, `step()`, `goto(id)`.
* **Into a tool:** when its tab is opened and it does not hold the current scans, the hub packs a case file (stored, not
  compressed) with the scans and that tool's own section, and the tool opens it like any saved case.
* **Out of a tool:** when its tab is left, and before the case is saved, the hub asks for `exportPart()` (the tool's
  `data.<key>` section and the meshes it made, without the scans) and merges that into the master case
  (`scans.dcase` on the hub). Items nobody opened travel as their original bytes (`CaseItem` in core.js).
* **Which scans is this work for?** The hub keeps a signature of the scans (CRC of vertices and triangles, plus the
  matrices). A tool's work counts only while it carries the signature of the current scans (`H.basis`, `valid()`), so
  work made on an earlier version of the scans is never saved, autosaved or handed back beside a later one
  (`buildCase()`).
* **The lock.** While any tool depends on the scans as they are, the Load / Orient / Trim steps on the Scans tab are
  inert behind a note with a "Change the scans anyway" button. After a change, a tool starts again on the new scans the
  next time its tab is opened, and the hub says so.
* **Tray Card and Wax Card** are not built on core.js. Their pages are loaded as they are and driven through what they
  already expose (`TC.loadScan / loadAnt / setArch`, `__wax.loadScan`). They get the scans as files in the **scanner's
  own coordinates** (tidied, not turned), so what they export still lines up with the original scan in other software.
  Tray Card's Maxilla / Mandible switch chooses which scan the tray is made on (the other goes in as the opposing arch).
  They are never emptied or overwritten without being asked: where they already hold a scan, an earlier autosaved case
  or work in progress, the hub shows a one-line offer above them instead. Their animation frames are held back while
  their tab is hidden (Tray Card redraws continuously). They keep their own project files; "Save case" does not
  include their work.
* **Memory.** Every open tool holds a copy of the scans. From 500,000 triangles (both scans together) only the tool in
  front and the one used before it stay open; others are closed and come back from the master case, at the step they
  were on. Tray Card and Wax Card are never closed this way.
* **Where files are saved from.** A tool's downloads go through the hub page (`SCANHUB.saveFile`). Inside a Claude
  artifact only the top page has `claude.use('downloads')`; the hub hands the two existing apps a stand-in
  (`SCANHUB.claude`) so their own save code works there too.
* **Offline single file.** There are no addresses to load inside `Notile-Suite.html`; the hub asks the suite for each
  tool's page (`SUITE.page(path)`) and puts it in the frame with `srcdoc`.
* **Artifact copy.** `window.SCAN_CARD = { frames: 'both', urls: {...} }` makes the hub try a frame address first and,
  if the page does not report in, fetch it and hand it over with `srcdoc`.

Settings a host page can give before the scripts run: `window.SCAN_CARD = { home, urls, tools, frames }` for the hub,
`window.NOTILE = { fonts, family, home, homeTitle }` for every page on core.js.

## Rules that must keep holding

* No box where a patient name, CHI or hospital number could be typed. The only text boxes are the 4-character model
  labels (the site build refuses to write a page with any other).
* Nothing leaves the device. No requests except the page's own files (and, in the artifact copy, the pinned libraries).
* Design aids, not certified medical-device software: every export says to check the result against the scan and the
  patient.

## What has been checked, and what has not

Checked in headless Chrome (see `dev/README.md` for the tests): each tool on its own and inside the hub gives the same
results; scans reach every tool byte for byte; work survives tab switches, the case file, the autosaved copy and a
tool being closed for memory; the lock and the "start again" path; Tray Card and Wax Card hand-off; the site pages
under the site CSP; the offline single file; the artifact layout under an artifact-like policy; phone and iPad sizes.

Bite-scan lining up was also checked against one patient's scanner export, privately (never in this repository): with the
upper moved 25° or 90° the upper teeth came back within 0.17–0.19 mm on average (worst 0.30 mm) of the scanner's own bite; with all three
files moved and three taps up to 2 mm out, mean 0.35 mm (worst 0.54 mm). That fit takes 8–14 s on a desktop.

Not checked: any other real patient scan (all repository tests use synthetic arches), bite scans from scanners other than that one, a real iPad or Apple Pencil, and the artifact copy
running inside Claude itself.
