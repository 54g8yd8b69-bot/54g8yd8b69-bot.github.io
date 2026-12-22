# Scan Card: working on it

`../src/` is the source and `../README.md` says how the pieces fit. This folder holds what is needed to change the code
and prove the change: the test harness, the tests, and the conventions every page keeps.

## The working folder

The tests were written against a working folder at `/home/claude/suite` and use that path (harness, test data, output).
`setup.sh` builds it from `../src/`; `sync.sh` copies edited pages back.

```
sh scan-card/dev/setup.sh            # src/ -> /home/claude/suite  (npm packages, Manifold engine file, test scans)
…edit /home/claude/suite/{shared,scan-card,model-card,analysis-card,splint-card}…
sh scan-card/dev/sync.sh             # /home/claude/suite -> src/
python3 tools/build_scan_card.py --deps /home/claude/suite
```

| working folder | source file |
|---|---|
| `shared/core.js`, `shared/solid.js` | `src/core.js`, `src/solid.js` |
| `scan-card/index.html` | `src/index.html` (the hub) |
| `compare-card/index.html` | `src/compare.html` |
| `prep-card/index.html` | `src/prep.html` |
| `model-card/index.html` | `src/model.html` |
| `analysis-card/index.html` | `src/analysis.html` |
| `splint-card/index.html` | `src/splint.html` |

`pw.cjs` is the harness: `openApp('<folder>')` serves the working folder to headless Chrome under a content security
policy close to a Claude artifact's, maps the jsdelivr imports to `node_modules`, blocks every other outside request and
collects page errors. It needs Playwright (`PLAYWRIGHT=playwright` to take it from `NODE_PATH`) and Chrome
(`CHROME_PATH`). `NO_CSP=1` switches the policy off (needed for the hub tests that open the site's Tray Card and Wax
Card pages, which bring their own policy and fonts).

## The tests

Run one with `node dev/tests/<folder>/<file>` from the working folder. A script prints what it measured; lines marked ✗
or FAIL, or a non-empty `errors`, mean it failed.

| folder | what it proves |
|---|---|
| `tests/core.test.mjs`, `tests/solid.test.mjs`, `tests/coretest.cjs` | the engine in Node and in the browser: mesh clean-up, orientation, case file, scan to solid, hollowing |
| `tests/model-card/` | Model Card on its own: every option, trim, file types, iPad and phone, exports re-read and measured (`verify.cjs` then `verify.mjs`, `verify-hinge.mjs`) |
| `tests/analysis-card/` | Analysis Card on its own: `t1` … `t11` (widths against the designed teeth, Bolton by hand calculation, arch, sections, touch); `NOTES.md` has the numbers |
| `tests/splint-card/` | Splint Card on its own: `f1` … `f5` in the browser, `verify.mjs` / `accuracy.mjs` and the kernel tests in Node; `NOTES.md` has the pipeline and its limits |
| `tests/suite/` | one case file through all three stand-alone pages and back (`roundtrip.cjs` then `roundtrip.mjs`); an independent check of exported splints |
| `tests/splint-card/t19-guide.mjs`, `f6-guide.cjs` | guidance ramps: opposing canine tips found against the designed teeth (within 0.25 mm), files watertight, fit unchanged, nothing through the opposing arch, back teeth clear in all three excursions with ramps and touching without — the excursions checked again independently by sliding the opposing mesh |
| `tests/splint-card/t20-teeth.mjs`, `f7-teeth.cjs` | marked teeth: on the demo lower every tooth found and marked, the fit as good as with the whole-arch margin and no part of the fit surface more than 1.5 mm from a marked tooth, also with a deep margin (cheek 6, tongue 8 mm) where the whole-arch margin reaches 3.5 mm; three teeth marked cover nothing past them; a missing 46 bridged (one piece; without the bridge it falls in two); an upper with 12 and 22 missing. In the browser: found by themselves in the Margin step, a mark dropped and a tooth added by real clicks, Clear and Find the teeth, built, kept in a case and reopened, an old case keeps its whole-arch margin |
| `tests/hypodontia/h1-space.cjs` | Hypodontia Card's 3D space analysis (`/home/claude/suite/hypo-space/`, the Analysis page with the hypodontia profile, written by `setup.sh`): its step list and Palmer default; the missing-laterals demo's two spaces against the average 6.5 mm and against the truth contact points; a typed target; the Bolton share; the hand-over to the planner; on the standard demo the planner's chart applied (small UL2 against UR2, URE in UR5's place holding its own width, LL5 absent), Bolton and “required” leaving the primary tooth out, the chart, report, CSV and a case round trip |
| `tests/compare-card/c1.cjs` | made-up wear and a real second STL file (other triangles, turned 125°, moved 40 mm) lined up to < 0.003 mm; 0.5 / 0.3 mm wear measured within 0.02 mm; loss only where it was made |
| `tests/prep-card/mkprep.mjs`, `p1.cjs` | a demo arch with 46 as an exact preparation (`makeDemoArch({ prep })`: walls 6°, lingual −6°, 2 mm reduction, shoulder); marked by real taps; wall angles within 0.1°, convergence, wall height, the lingual undercut, “Fewest undercuts” clearing it, clearance checked the other way round |
| `tests/bite/mkbite.mjs`, `b1.cjs` | lining up with a bite scan: a made-up buccal registration of the demo pair, arches and key moved; already in the bite, upper fitted automatically, and the three-tap path with real taps (upper teeth mean 0.35 mm, worst 0.9 mm — the made-up teeth are smooth and alike, so allow 1 mm here) |
| `tests/hub/h11-models.cjs` | designing on the model: models built, “Use the models in the other tools”, Analysis and Tray Card given the models (same vertices, same place, 5 mm of base past the scans), a tray generated on the model, back to the scans, the choice saved and reopened |
| `tests/hub/h12-prep-on-model.cjs` | Prep check on a model with a base: the same figures as on the scan, and a margin drawn 4× too wide does not run down the base (it did before: 2,405 mm², a −90° wall) |
| `tests/prep-card/p2-lean.cjs` | a preparation that leans (the 46 stump tipped 25°, `LEAN=25 node tests/prep-card/mkprep.mjs`): the tooth's own axis found as on the upright one, the whole stump counted, convergence as built (MD 12°, BL 0°). The old straight-down rule gives an axis 25° out and MD 21° |
| `tests/prep-card/mkpartial.mjs`, `p3-onlay.cjs`, `p4-inlay.cjs` | onlay and MOD inlay preparations of exactly known shape on 46 (`KIND=onlay` / `KIND=inlay`): occlusal room per quarter, wall angles and taper, isthmus, remaining wall thickness, gap from the margin to the neighbours, occlusal contacts near the margin, saved and reopened |
| `tests/hub/h14-inlay-on-model.cjs` | the inlay checks on a model with a base give the same figures as on the scan |
| `tests/core-orient/mkbased.mjs`, `o1-orient.test.mjs`, `o2-model-card.cjs` | orientation of models with a base (solid, hollow, tall, tilted 3–30°) in random poses, and raw scans unchanged; Models' own file input and Auto-orient with no warning |
| `tests/survey-card/t1-shapes.cjs`, `t2-demo.cjs` | Survey on an ellipsoid with exact answers (survey line, gauge depths, tilt, block-out walls, clasp tip kept) and on the demo arches (taps, tooth numbers, block-out closed, relief, STL positions, case round trip, phone layout) |
| `tests/hub/h13-survey.cjs` | the Survey tab inside Scan Card: the hub's scans, abutment taps, block-out with a clasp tip, STL, case saved and reopened |
| `tests/shell-card/mkshell.mjs`, `t1-shell.cjs` | Shells with exact data: the scan before preparation (moved) lined up; the crown's outside on it (95% within 0.01 mm), its inside the cement space off the preparation, nothing below the margin, occlusal thickness right to 0.01 mm; the same on a preparation leaning 25°; a shell to reline no thicker than set; a matrix over a wax-up of 31–42 following the wax-up plus its space, with a hole through at each tap; all closed; case round trip |
| `tests/shell-card/t2-spacer.cjs` | the spaced model (VFR) on the based wax-up model from `mkshell.mjs`: a scan without a base refused with directions, closed solid, 1.500 mm over the waxed incisors, the other teeth (and the canines beside them) and the base unchanged, both STLs; starts at 3 mm |
| `tests/shell-card/t3-spacer-upper.cjs` | the spaced model on an upper model with a sharp-edged base (`mkshell.mjs`), solid and hollowed, canine to canine, defaults: closed, nothing further off the model than the spacer (no sheets running off the base's edges), the first premolars untouched, and the hollow model takes no more spacer than the solid one (none in its cavity); drawn with sharp creases so the join doesn't look ragged |
| `tests/hub/h16-spacer.cjs` | the VFR route in Scan Card with the defaults: wax-up scan → Models' base → “Use the models” → Shells' spaced model, 3 mm over the central incisors, the canines untouched → both STLs |
| `tests/hub/h17-waxparts.cjs` | a wax-up saved the way Wax Card and most CAD save it (the scan plus each waxed tooth as its own closed piece, `shell-waxparts-lower.stl` from `mkshell.mjs`) through the stent route: the pieces survive loading (they were dropped as specks) and an open scrap does not; Models joins them onto the model (they were left out) and says so; Shells' spacer stands 3 mm off the wax-up, not the teeth under it |
| `tests/hub/h18-obturator.cjs` | the Obturator tab inside Scan Card: the hub's scans, Survey's path offered and used, real clicks on the outline, a hollow-bulb obturator made, downloaded, kept in the case and reopened |
| `tests/hub/h19-autoteeth.cjs` | automatic tooth numbering inside Scan Card: Shells' "Tap for me" and Analysis's "Find the teeth" in their tabs; the case keeps the taps and the auto marks |
| `tests/hub/h20-cbct.cjs` | the CBCT tab inside Scan Card with no intraoral scans: a DICOM folder opened, panoramic measurement and a replica downloaded through the hub, the Scans tab not locked, the case without the CBCT or any identifier, the work put back when the same CBCT is opened again |
| `tests/hub/h21-cbct-scans.cjs` | the CBCT tab borrowing the Scans tab's scan: `SCANHUB.scan` hands over the surface and nothing else; the offer appears on the CBCT tab once a scan is loaded; lined up by itself within 0.05 mm, outline and switch inside the hub, the Scans tab not locked; the case holds the scan once and where it was put, and a fresh Scan Card puts it back by itself once the same CBCT is opened |
| `tests/hub/h22-case-switch.cjs` | opening another case is a case boundary (audit F01, F05, F06, F07): every tab's state from the last case is reset, a case file missing a declared scan is refused and says which, the CBCT tab's pending items stay with their own case, an older background build cannot write into the new case, and a parked case can be brought back |
| `tests/core-teeth/t1-find.test.mjs` (node) | `findTeeth` on 19 synthetic arches: full upper and lower, missing 12+22 and 35 (spaces kept and closed), spaced, turned and crowded teeth, scanner coordinates, models with three kinds of base, part arches; every tooth numbered right, tips within 1 mm, widths within 0.5 mm (more on crowded arches), gaps, pins |
| `tests/shell-card/t4-autotap.cjs` | Shells' "Tap for me": six taps on 13–23 within 1.5 mm of the tips, undo as a group, renumber from the scan, missing laterals named, the lower 43–33 matrix built from the taps |
| `tests/analysis-card/t12-autoteeth.cjs` | Analysis's "Find the teeth": all 24 widths with one press, points on the scan, hand points kept, auto marks cleared by dragging, renumbering, undo, missing laterals marked |
| `tests/articulator-card/mkshapes.mjs`, `t1-kinematics.cjs` | the articulator's geometry: Bonwill triangle and Balkwill angle, condylar path angles, Bennett angle and side shift exact for five settings, rigid positions, incisal table |
| `tests/articulator-card/t2-guidance.cjs` | guidance on shapes with known answers: flat teeth separate with the condylar guidance; 45° canine ramps give canine guidance on the working side only (slides at 44.99°); a 35° front ramp; a non-working-side ramp flagged; group function recognised; never crossing |
| `tests/articulator-card/t3-demo.cjs`, `h1-hub.cjs` | the demo arches (auto points, contacts named by tooth and side), the UI, download, STL swap, case round trip; in the hub with a guided splint from Splint swapped in, and with models with base and bite hinge |
| `tests/obturator-card/mkobt.mjs`, `t1-hollow.cjs` | a synthetic maxillectomy defect of known shape: the hollow-bulb obturator closed and Manifold-valid, bulb 0.5 mm off the walls, hollow walls at least 2 mm, plate 2 mm on the palate, nothing caught along the path, weight saved right |
| `tests/obturator-card/t2-variants.cjs`, `t3-surgical.cjs` | open top with lid, domed top, allowed undercut, solid bulb, a tilted path over the cingula; the surgical plate 4 mm past the resection line |
| `tests/obturator-card/t4-collapse.cjs` (data: `NARROW=1 node tests/obturator-card/mkobt.mjs`) | whether the bulb is hollow is measured (audit F10): a narrow synthetic defect 6.9 mm across with 2 mm walls closes up and is called a solid bulb everywhere (Design step, note with the narrowest width against what the walls need, Download step, file name, STL header, case file) with no wall figures or saving; thinner walls give a small hollow, flagged; the wider defect keeps a measurable cavity, walls ≥ 2 mm and the right saving; a solid bulb chosen is plain solid |
| `tests/cbct-card/dcmwrite.mjs`, `mkcbct.mjs`, `u1-reader.mjs`, `u2-volume.mjs` (node) | a synthetic CBCT phantom written as 12+ DICOM variants (implicit/explicit, big endian, deflated, RLE, JPEG Lossless, 12-bit lossy JPEG with restarts, multi-frame, multi-frame with no slice positions, zip; checked by pydicom with `validate_pydicom.py`; the 12-bit JPEG reader is held to ±1 of the encoder's own reconstruction): exact voxel values, spacing, origin, series told apart, no identifiers kept; arch, panoramic, cross-section widths and replicas against the phantom's true teeth |
| `tests/cbct-card/t1-load.cjs` … `t7-touch.cjs` | the CBCT page: every variant through the real inputs with no identifier in the page; windowing, linked cross-hair, zoom, distance and angle measured on rendered pixels; panoramic and cross-section scales; surface STL on the true boundaries; replica of 45 and 35 within 1% of the true volume, leak fixed with not-tooth taps, eraser and undo; a 600×600×500 volume; touch |
| `tests/cbct-card/t8-oblique.cjs` | turning the cross-hair: a handle dragged 30° turns the other two planes by 30° and leaves the cross-hair still; the turned slices equal a trilinear look-up pixel by pixel; taps, wheel and slider on a turned slice; a jaw width measured on a turned slice against the phantom; keys; a second turn; the tooth tint and region on turned slices; the planes kept in a case; settling on straight; Straighten; a finger |
| `tests/cbct-card/u3-canal.mjs` (node), `t9-canal.cjs` | root canals against the phantom's true pulp: volume, length, canals side by side and surface distance for a premolar, incisor, molar and canine; an open apex; a scan as a clinical machine makes it (`makePhantom({ clinical: true })`: blurred by ⅓ mm, noisy, bone as bright as dentine, canals tapering to ¼ mm) where the tooth is checked against its true shape, its roots for being drawn without bumps (outline length against a bump-free outline, redrawn and as followed) and each canal line against the true canal; a tooth on its side; a fine scan with the tooth found on a coarser copy; through the page: a molar picked from an off-centre tap, the red layer against the true pulp on straight and turned slices, the glass tooth and orange canals in the rendered 3D picture, the presumed stretches (inside the true tooth, yellow in the slices and 3D, counted apart, off with one press, in the STL only while shown), “Faint canals” (five steps, kept in a case), threshold, STL, case. `u3` also: the presumed course against the true canals of the clinical phantom, the two-part field, `reach: false`, “faint canals” 1 … 5 (never fewer lines for a lower bar, all on true canals), the roof and flank rules taking nothing true away. `u4`: the tooth’s own grey levels against the phantom’s, and the same canals to the voxel whatever the rules read for the tap |
| `tests/cbct-card/t11-image.cjs` | “Image” above the slices: the row opens and closes; Brightness and Contrast are the window (level, width, presets and the Slices step’s sliders in step); Sharpness steepens edges in all three slices and a turned one, smooths below 0, leaves the scan’s values alone, is kept on the device and in a case; the sharpening itself on a made-up edge; Reset; on the Root canals step; a tooth picked with the picture sharpened is the same tooth |
| `tests/cbct-card/u4-model.mjs` (node), `t10-model.cjs` | the trained tooth model's surroundings, without its weights. `u4`: the cube given to the network (sizes, an exact copy of a 0.2 mm scan, read between the voxels of any other, shift and grey-scale stretch) and, with the network's answer made up from the phantom's true teeth, what is made of it: the tapped tooth's volume, axis, crown end, replica surface and canals against the truth; two joined teeth parted, a two-rooted tooth not, a speck dropped, a tap beside a tooth, a tooth that runs out of the cube. `t10`: through the page with a stand-in network (`toothseg-test/fake.onnx`, 548 bytes, right on a made-up scan of solid teeth in air) run by the real engine in the real worker: Model as the outline of choice, asking before the download (the rules' outline labelled “by the rules” until then), the rules' stand-in in amber while the network is held back and teal again after, the canals found again by themselves when the outline changes, the device's store, the read-out and controls, the replica, eraser and Undo, back to the rules, a second tooth, two teeth in contact parted, the pack found again after a reload, and a copy with no pack (Model switched off, the rules in use); and a multi-frame file with no slice positions, opened the right way up and flipped. The real weights are tried by hand on real scans only |
| `tests/cbct-card/u5-scans.mjs` (node), `t12-scans.cjs` | an intraoral scan lined up with the CBCT, on the phantom's own lower teeth handed over in "scanner" coordinates (so the answer is known). `u5`: found by itself from four random poses within 0.05 mm, and with the head nodded, rolled and turned in the CBCT; on five matching points marked 0.6 mm off, on three, and by the fine fit from 2.5 mm out; taken for the wrong arch it is not passed as a fit; a CBCT with no teeth refuses plainly; the outline of a slice (`meshCut`) lies in the slice's plane and on the scan's surface. `t12`: the step in the page — the demo scan lined up, its green outline in all three slices on the CBCT's own crown edge and in the cross-sections, the switch in the bar on every step, the fine fit, four matching points by real taps in 3D and in the axial slice bringing a scan home from 21 mm out, the lined-up STL, a file with a patient's name in its name opened under the wrong arch (it finds the right one; the name is nowhere in the page, the case or the browser's storage), the case putting the same file back where it was, another CBCT leaving the scan loaded but not lined up, a dropped scan file, a file that is no scan |
| `tests/cbct-card/u6-idc.mjs` (node), `t13-idc.cjs` | the ID canal, on a deeper phantom jaw with two canals whose middle lines are known (a soft tube in a thin wall, out at the mental foramen, a narrow incisive canal going on). `u6`: each found by itself within 0.2 mm on average, ended at the foramen and not in the incisive canal, on the blurred, noisy, trabecular jaw too; nothing offered on a jaw with no canal — nor in spongy bone whose marrow spaces can be followed for 57 mm like one (no foramen); a tap pulls the line to within 0.6 mm; tapped ends; “Straight”; no jaw line; the tube closed and the right size, cut by a slice into its circle. `t13`: the step in the page — the plain demo jaw offers none and offers the jaw with canals; both found on reaching the step; the pink outline on the canal's own wall in the three slices, in the cross-sections and as a band on the panoramic; the switch; the distance from the cross-hair; the width; “Canal point” and “Canal end” by real taps in the slices; Undo; Straight; the STL; the case bringing both back as drawn without a new search; another CBCT clearing them |
| `tests/cbct-card/u7-values-copies.mjs` (node), `t14-values-copies.cjs` | the scan's values (audit F04, F11): per-frame rescale slope and intercept and a modality LUT are applied frame by frame, with a warning when calibration is missing or odd; two copies of one series (same frames under another name or folder) are offered once, with a line saying the copy was set aside |
| `tests/cbct-card/u8-canal-shape.mjs` (node) | each canal drawn the shape of the darker patch round it (`outline: 'seen'`): on the clinical phantom with a ribbon-shaped canal (`makePhantom({ clinical: true, ribbon: [41] })`), the cross-section is long from cheek to tongue, its long axis within 20° of the true band's, covering most of it — where the old round tubes came out round; a round canal stays round; the same lines whichever way it is drawn; a closed surface |
| `tests/cbct-card/u9-bone.mjs` (node), `t15-bone.cjs` | the bone model. `u9`: on the clinical phantom's jaw (marrow below the threshold inside a whole cortex) a tap gives one closed, solid piece whose surface lies on the jaw's true bottom and sides; filling makes it solid; a cut across the front keeps the side tapped; a limit keeps one half; a tap with Leave out parts the jaw between the two taps; the biting plane is found through one arch's crowns (and changes nothing) and between two jaws biting together (the phantom and its mirror image), and parts them exactly, as does a Leave out tap on the other jaw; a scan too big for the grid is found coarse first, then fine round the jaw kept. `t15`: the step on the demo CBCT — yellow over the threshold, a tap makes the same model as the library, orange in the slices, in 3D; a setting change marks it out of date; Patient’s right keeps the right half; Leave out across the jaw; undo; `bone-model.stl` closed, in the scan's coordinates; the case keeps the taps |
| `tests/cbct-card/nrrdwrite.mjs`, `u10-nrrd.mjs` (node), `t16-nrrd.cjs` | NRRD. `nrrdwrite` writes a volume as NRRD in any of the ways the format allows. `u10`: the phantom written raw, gzip, big-endian, in RAS (axes forwards and backwards), with its slices top-down, its axes in another order, as 32/64-bit floats and 32-bit integers, with a size-1 axis before the three, detached (in a folder named in the header, gzip, with a byte skip, byte skip −1, a line skip) all open as the same volume — values, voxel size, position; 16/32-bit unsigned (one shift where needed), narrow floats stretched with a warning, text encoding, spacings only (with a warning); comments and key/value pairs holding a name never reach the volume; bzip2, a missing data file (unnamed), colour and a short file are refused plainly. `t16`: through the page's inputs, an attached gzip RAS file and a .nhdr with its data file as a folder open as the phantom; “Stored” says NRRD; no file name or header text in the page. (Checked once by hand too: NRRD written by ITK 5.4 from the DICOM test scans — axial, flipped, coronal, unsigned — opened identical to the DICOM.) |
| `tests/cbct-card/u11-measure.mjs` (node), `t17-measure.cjs` | measuring the canals. `u11`: canalCurve on made-up canal middles (straight, a C after a straight run, a gentle curve, an S, an apical hook; with noise): Schneider’s angle, where it lies, S-shapes; canalMeasure on the demo phantom’s straight canals (crown top to root tip within a millimetre, straight, widths; a reference point and root ends given) and the clinical phantom (two joining canals measured to one root end, widths split; a molar’s three canals). `t17`: the Root canals step on the demo — the working length and its setting, the canal drawn on the slices and in 3D, “Show”, the Reference and Root end tools, “Copy measurements”, kept in a saved case, a molar’s canals named from the tooth number |
| `tests/hub/h15-shells.cjs` | Shells inside Scan Card: Prep check's margin offered and used, the crown made, downloaded, kept in the case and reopened |
| `tests/hub/` | Scan Card itself, below |

| hub test | what it proves |
|---|---|
| `h1-flow.cjs` | scans loaded once reach Models, Analysis and Splint byte for byte; own Load/Orient/Trim steps hidden; the lock; trim on the Scans tab starts a tool again; undo |
| `h2-work.cjs` | real work inside the tools (48 clicked contact points, a built splint, hollow models) gives the stand-alone results, is saved as one case, and comes back in a fresh Scan Card and in a stand-alone page |
| `h3-layout.cjs` | iPad portrait, iPad landscape and phone: nothing spills, tabs reachable (needs `NO_CSP=1` and the site's `tray-card`, `wax-card`, `fonts`, `icons` folders linked into the working folder) |
| `h4-edges.cjs` | tools opened before scans, one arch only, scans removed, files dropped on a tool, reload and resume, a tool page that never starts |
| `h5-artifact.cjs` | the artifact copy: frames by address, the fetch + srcdoc fallback, and saving through a stand-in for the artifact's downloads (copy the built artifact folder to `art-test/`, add `index-srcdoc.html` with `"frames":"srcdoc"` and `index-claude.html` with a fake `window.claude`) |
| `h6-big.cjs`, `h6-mem.cjs` | times and memory with 448k + 350k triangle scans |
| `h7-lru.cjs` | with large scans the least recently used tool is closed and comes back with its work, at its step |
| `h9-new-tools.cjs` | Prep check, Compare and Splint guidance inside the hub on one pair of scans, saved in one case and read back in a fresh Scan Card |
| `h10-phone-new.cjs` | Compare and Prep check on a phone |
| `h8-exports.cjs` | STL files saved through the hub are byte-identical to what the tool computes; a colour PLY scan keeps its colours into Wax Card (needs `NO_CSP=1`) |

The built site pages are tested from the site's own `tests/smoke.js` (three Scan Card tests, under the real site CSP)
and `tests/offline/offline.js` (Scan Card and all five tools inside the single offline file).

Test scans are synthetic (regular mesh, idealised teeth). `tests/mkdata.mjs` and `mkdata2.mjs` write them to `data/`:
scanner-position pairs with ground truth, a hypodontia pair, a dirty scan (holes, flipped patch, floating bits), a part
arch, colour PLY, wrong units, broken files. After the demo button, `APP.scans.demoTruth` holds each tooth's designed
width and contact points. Nothing has been tried on a real patient scan.

## Rules for a page

* One HTML file: markup, a small `<style>` for its own extras, one inline `<script type="module">` importing `./core.js`
  (and `./solid.js` if it builds solids). No framework; any further library pinned from `cdn.jsdelivr.net/npm` only.
* It must run as a Claude artifact and on the Notile site: no `alert` / `confirm` / `prompt`, no `window.open`, no
  network requests; files are offered only through `N.saveFile` / `N.saveFiles` from a click handler; `localStorage`
  and IndexedDB may be missing (try/catch, never depend on them).
* No patient identifiers: no input where a name, date of birth, CHI or hospital number could be typed, no free text.
* Design aids, not certified medical-device software: say so once where output is exported. No clinical threshold is
  presented as fact unless it carries a named, checked source.
* Plain UK English, a `title` on every button, `.tip` paragraphs for a step's "?" help.
* Mouse, touch and Apple Pencil: `viewer.setTool` and pointer events; nothing hover-only or right-click-only.
* A test hook: `window.APP = { N, shell, viewer, scans, … }`.
* A new tool for the hub: build it like the three existing ones (they need nothing hub-specific beyond what
  `createScanSet` does), then add it to `TOOLS` in `src/index.html` with its case `key` and item `roles`, to
  `tools/build_scan_card.py`, `/sw.js` and `tools/build_offline_suite.py`.

## Conventions the core fixes for everyone

* Millimetres. **Case frame = LPS**: `+X` patient's left, `+Y` posterior, `+Z` up. Occlusal plane ≈ `z = 0`.
  Lower teeth point `+Z`, upper teeth point `−Z`. The viewer is z-up.
  View presets: `top` looks down on the lower occlusal surface; `bottom` looks up at the upper occlusal surface.
* Mesh = `{ positions: Float32Array, indices: Uint32Array, colors?: Float32Array }` ("MeshData").
* A scan keeps its original scanner coordinates (`raw`) plus `matrix` (raw → case frame). `scans.framed(jaw)` gives the
  mesh in the case frame. Scan objects in the scene carry that matrix, so picks come back in case-frame (world) coordinates.
* The **case file** is a zip (`case.json` + `meshes/*.ply`). Scans are items with roles `upper-scan` / `lower-scan`.
  Each app keeps its own saved state under `dcase.data.<appKey>` (`model`, `splint`, `analysis`) and may add mesh items
  with roles `upper-model`, `lower-model`, `splint`. Unknown sections must be left untouched (the core does this).

## Skeleton

```html
<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Analysis Card — model analysis</title>
<script type="importmap">
{"imports":{
 "three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
 "three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/",
 "three-mesh-bvh":"https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.7.8/build/index.module.js"
}}
</script>
<!-- only if you import ./solid.js: add  "manifold-3d/manifold.js":"https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/manifold.js"
     to the importmap above, and this tag:  <script src="manifold-wasm.js"></script> -->
<style>/* app-specific extras only — the core injects the shared look */</style>
</head><body>
<script type="module">
import * as N from './core.js';
const THREE = N.THREE;
let scans;
const shell = N.createShell({ name: 'Analysis Card', tagline: 'Model analysis', title: document.title,
  emptyHtml: '<div><b>No scan loaded</b>Drop an STL, PLY or OBJ scan here, or use “Load scans”.</div>',
  onDropFiles: (f) => scans.loadFiles(f),
  steps: [ { id: 'load', title: 'Load scans', html: '' }, { id: 'orient', title: 'Check orientation', html: '' },
           { id: 'mine', title: 'My step', html: '<p class="lead">…</p>' } ] });
const viewer = N.createViewer(shell.view);
N.addViewButtons(shell, viewer);
scans = N.createScanSet({ shell, viewer, appName: 'Analysis Card', loadStep: 'load', orientStep: 'orient',
  onChange: (what) => { /* 'loaded' | 'cleared' | 'oriented' | 'case' | 'visibility' */ },
  extendCase: (dcase) => { dcase.data.analysis = { /* your saved state */ }; },
  readCase: (dcase) => { /* restore from dcase.data.analysis */ } });
shell.onStepChange((i, prev) => { /* switch tools / overlays per step */ });
shell.goto(0);
window.APP = { N, shell, viewer, scans };
</script></body></html>
```

`core.js` is documented inline — read its header comments and JSDoc (shell, viewer, tools, mesh utilities, topology,
file I/O, case file, orientation, height fields, demo scans with ground truth, `PointTool`, `createScanSet`).
`dev/coretest/index.html` is a tiny working example.

## Solids (`solid.js`, only for apps that build printable parts)

`import * as S from './solid.js'; await S.ready();` — Manifold (WebAssembly) for watertight booleans. Documented inline. In short:

* `S.scanToSolid(mesh, { baseZ, margin, smooth })` closes an open scan (teeth pointing +Z) into a watertight solid by dropping a
  wall from its border to a flat base. The scan's own triangles are kept exactly, so undercuts and fit surfaces are true to the scan.
* `S.toManifold(mesh)` / `S.fromManifold(man)`; then `a.add(b)`, `a.subtract(b)`, `a.intersect(b)`, `man.translate/rotate/transform`,
  `M.Manifold.cylinder/cube/sphere/extrude/levelSet`, `M.CrossSection` (2D offset/boolean) — see `node_modules/manifold-3d/manifold-encapsulated-types.d.ts`.
  Manifold objects live in wasm memory: `S.free(a, b)` when done with them.
* `S.fieldSolid(topField, bottomFieldOrZ, { mask })` — watertight solid between two height fields (core `rasterHeightfield`, `morphField`).
* `S.hollow(man, { wall, openBelow })`, `S.distanceField(man)`, `S.textSolid('AB12', { height, depth })`, `S.cleanOutline(loop, …)`.
* Node can import `core.js` and `solid.js` directly for fast geometry-only tests (see `dev/tests/solid.test.mjs`);
  `dev/tests/stlshots.cjs` renders STL files from `dev/out/` to PNG so you can look at what you made.
