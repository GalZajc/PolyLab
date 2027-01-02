# PolyLab Beta

![PolyLab 2D and 3D polygon net editor](Images/program.png)

> A portable 2D/3D polygon net editor for designing, folding, coloring, printing, and exporting polyhedral nets.
> **Download / Releases:** [GitHub Releases](https://github.com/GalZajc/PolyLab/releases) · **Platform:** Windows (Electron) · **Exact math export:** Mathematica MX

PolyLab is a 2D/3D polygon net editor for designing, folding, coloring, printing, and exporting polyhedral nets. The current build is the first beta-quality version: the core workflow is in place, the advanced tools are usable, and the app is stable enough to document and test more seriously.

## Main Features

- Build nets from regular polygons, custom irregular polygons, supported triangle inputs, and Catalan solid face presets.
- Edit in both 2D and 3D, with linked selection and tool parity across views.
- Use rotate, link, reflect, lasso, bucket, and five magnet modes for folding and gluing constraints.
- Link separate nets into one body: they stay apart in 2D and in print, and fold together in 3D.
- Import meshes, check and repair them, and unfold them into as few nets as can be found, or into more nets that get larger on the page. No net found by the search overlaps or, unless a switch allows it, touches itself, so each can be cut out.
- Preview advanced magnet constructions with circle/intersection guides in 3D.
- Customize shortcuts, dark/light themes, and several UI behaviors in Settings.
- Print selected faces or whole nets with paper layout tools, glue tabs, fit/optimize actions, and SVG export.
- Export folded or selected geometry as JSON, as mesh CSV files for vertices and indices, or as an MX file for Mathematica with exact coordinates.

## Tutorial

At the first start PolyLab offers a tutorial of 20 to 40 minutes: 33 short steps, most of them puzzles, each checked by the program. A step says only what a tool does and shows a body that the tools before it cannot make, or not easily. Some steps have a hint behind a button. `Later` offers it again at the next start and continues where it was left; it can also be hidden for good and started from Settings. Nets that were open come back when it is closed.

The steps, with their texts, start nets and checks, are in `utils/tutorialSteps.ts`, the solids in `utils/tutorialSolids.ts`, the body of the icon in `utils/tutorialIcon.ts`, Pac-Man in `utils/tutorialPacman.ts` and the two bodies with tiny squares in `utils/tutorialChain.ts`. The tutorial is loaded only when it is shown.

## Views And Editing

- 2D view is the main net editor.
- 3D view shows the currently focused connected net and supports inspection, selection, pivot picking, and magnet previews.
- Middle click on a face sets the 3D pivot, dragging with the wheel moves it. A setting keeps it in the centroid of the net.
- 2D zooms in up to 5000 times. Edges, marks and axes keep their thickness on the screen at any zoom, in 2D and in 3D; the thicknesses are in Settings.
- Shift+Enter toggles the 3D pane by default.
- F11 hides the title bar and shows PolyLab on the full screen; F11 again brings it back.
- Most tools work in both views, including face and edge selection.

## Tools

- `Esc`: return to normal selection / cancel current tool.
- `R`: rotate selected face component.
- `L`: link two edges. On the two edges of a link between separate nets it joins the nets in 2D as well. If the second edge does not fit, the first one stays picked. If the glued nets, or a placed shape and the net, touch along more edges than one, see below.
- `Shift+L`: link edges of two nets that stay separate in 2D. The link folds like any other hinge. Edges can be picked in 2D and in 3D. The 3D view keeps showing one body; click the middle of a face of another net in 2D to show that net and pick its edge in 3D.
- `Alt+L`: show every group of linked nets in its own color.
- `Alt+B`: show all polygons with the same number of sides in one color, regular or not. Like `Alt+L` it changes no real colors; the same keys end it.
- `Alt+H`: mark all hinges in 2D and 3D, also while other tools are used; the same keys end it. Hinges in rings of faces without a cut, which cannot turn alone, blink. Its button is in the menu under `+`.
- `Ctrl+U`: rearrange the selected body, or everything, into other nets with the same shape in 3D.
- `Ctrl+R`: reflect selection.
- `B`: bucket fill the clicked face and all congruent ones. `Shift+B`: only the clicked face.
- `C`: scissors. A click cuts a hinge, in 2D or 3D. The button is in the menu under `+`.
- `D`, `A`, `Shift+A`, `Ctrl+A`: measure distances and angles, see below. Their buttons are in the menu under `+`.
- `Ctrl+L`: lasso selection.
- `M`: regular magnet. It keeps the folds that are already made: it turns a single hinge if that is enough, and flat hinges before folded ones.
- `Shift+M`: magnet by two hinges and two vertices.
- `Ctrl+M`: magnet by two hinges and two target edges.
- With either of them, press `Enter` after the first hinge to turn only that one. All other folds stay as they are.
- `Ctrl+Shift+M`: magnet for hinges with equal angles, see below.
- `Shift+Alt+M`: automatic magnet for a whole net, see below.
- `Ctrl` + double click on a hinge: select all hinges of the same kind, to type one angle for them, or mark them in the magnet for equal angles. A click and `Ctrl` + click always take one hinge in the magnets.
- All magnets show the edges or vertices that can be picked next in white.
- Double left click by default: reverse the last magnet fold.

All shortcuts are remappable in the Settings menu.

## File Actions

- `Ctrl+O`: open a saved PolyLab JSON file.
- `Ctrl+I`: import a mesh (STL, OBJ, OFF, PLY, 3MF, AMF, GLB/GLTF, DAE, FBX, 3DS, WRL, VTK/VTP, or the two CSV files from Export Mesh).
- `Ctrl+S`: save to the current JSON file.
- `Ctrl+Shift+S`: save as a new JSON file.
- `Ctrl+E`: export the mesh as CSV or exact MX.
- `Ctrl+P`: open the print/export dialog.

Files can also be dropped anywhere on the window.

## Nets That Touch Themselves

When gluing makes a net touch itself along more edges, PolyLab asks which of them are cut. These edges are yellow. A click cuts one (dashed) or joins it again, and it is fine to cut none; at least one always stays joined. `Enter` confirms and `Esc` cancels. Cuts are dashed in 2D and in print.

If nothing is cut, the hinges form a ring around a point and can only fold together. Edges that are apart in 3D cannot both be hinges.

A click on such a hinge starts folding the ring. All hinges that are entangled with it blink red. The chosen ones are steady red, and the panel takes their angles and says how many are still to be chosen; the others follow. One point with `n` hinges needs `n − 3` angles, a mesh of triangles without holes as many as it has vertices on its border, minus 3. `←` and `→` show other shapes with the same angles, `Enter` folds and `Esc` cancels. Folding with fewer angles is possible after a warning: the remaining hinges then turn as little as possible. PolyLab says so if there is certainly no shape with the chosen angles. In large, strongly crumpled meshes it searches for up to a minute and may then still have missed a shape that exists.

Magnets fold rings too. All entangled hinges follow, the shape that changes the net least is folded at once, and `←` and `→` show the others.

Faces may pass through each other, as in star polyhedra.

Cuts are found in `utils/cuts.ts`. Rings are folded in `utils/ringFold.ts` and by magnets in `utils/ringMagnet.ts`, both with the solver in `utils/foldSystem.ts`; the parameters are at the top of each file. How folding rings works is derived step by step, in Slovenian, in `Poročilo/Prepogibanje sklenjenih mrež.pdf`.

## Automatic Magnet

Click a net, or select it first, and it folds into a closed polyhedron that does not run through itself. `←` and `→` fold it to the other side, and show other shapes if the net closes in more than one way. A circle turns in both views while it searches, and the first shape is folded as soon as it is known, while others are still looked for. `Esc` stops a search.

It glues the open edges in pairs and folds step by step: as soon as a corner is closed from which at most three angles are unknown, these follow from the others, mostly in two ways, and the next corners follow from them. What does not fit is taken back. Only angles that are left in the end are looked for all at once, which works for small bodies. Convex polyhedra come first. Others are found in seconds, up to about 80 faces, if most of their corners follow from each other. The search ends after about 50 seconds and may miss a shape that exists. The method is in `utils/autoFold.ts` and `utils/cornerFold.ts`, with the parameters at the top.

## Magnet for Equal Hinge Angles

It finds the angles of many hinges at once, without helper faces: the hinges of a group all turn by the same unknown angle.

1. Click the hinges that share an angle. `Ctrl` + double click marks every hinge between the same two kinds of faces. `Ctrl+Z` and `Ctrl+Y` take marks back and repeat them. `Enter` closes the group, and the next clicks go to a new one. A click on a marked hinge takes it out.
2. Press `Enter` once more when there are no more groups.
3. Click two vertices that have to meet, or two edges; the small menu switches between them. As soon as they determine all the angles, the net folds, without `Enter`. `←` and `→` switch to the other possible shapes; one undo takes the whole fold back.
4. If an angle is still free, nothing folds yet and the message says so. Pick another pair; there can be any number of them.

Groups may run over several bodies, so an angle found on one also folds the others. The method is in `utils/equalAngles.ts`, with its parameters at the top.

## Measuring

A small panel shows the value in the flat net (2D) and in the folded body (3D), each with a copy button. It is green while it copies an exact value for Mathematica; otherwise it copies the digits. The length of a regular polygon's edge is 1.

- `D`: distance between two vertices, drawn as a line with an arrow at each end.
- `A`: angle between two edges. Edges with a common vertex have the angle at that vertex, all others the angle between their lines, at most 90°.
- `Shift+A`: angle at the second of three vertices. A fourth vertex changes it to the angle between the lines through the first two and the last two.
- `Ctrl+A`: angle between the normals of two faces, the same as the fold angle of a hinge: 0° for faces in one plane, 90° for neighbors in a cube.

A vertex or an edge clicked in 3D can lie at several places of the net. These places get the same color in both views, and the 2D value appears once the right one of each color is clicked in 2D.

The method is in `utils/measure.ts`, with its parameters at the top.

## Exact Coordinates

**Exact MX** in the export dialog needs Mathematica, which runs hidden and only during the export. The file holds vertices and polygons. After the export the dialog shows the Mathematica input that reads the file from its full path and draws it, with a button that copies it.

- Predefined polygons are exact by themselves. Fold angles that close corners, such as those from the magnet tools, are worked out exactly. An angle copied to another hinge stays exact, also on another net as long as the original is on the canvas.
- The copy button beside the fold angle is green while it copies an exact value: a typed formula or a short one that gives the angle, for example `ArcCos[Sqrt[5]/3]/Degree`. Otherwise it copies the digits. The rules are in `utils/exactAngles.ts`.
- Number fields accept fractions, roots and Mathematica expressions, such as `1/2`, `sqrt(3)` or `ArcCos[1/3]/Degree`.
- **Mathematica** in the calculator opens a new notebook in `user-data/expressions`. Every `Ctrl+S` there sends the value of the last expression to PolyLab.
- What has no exact form, such as an angle set by the slider, is written to 30 digits, and the dialog says how many vertices are affected.

The calculation is in `mathematica/ExactNet.wl`, with its parameters at the top.

## Importing And Rearranging Nets

Both dialogs search on several processor cores and show the best result so far, which can be used at any time. The slider chooses between the fewest nets and up to 12 more that are arranged to get as large as possible on an A4 page. Nets never overlap themselves. They do not touch themselves either, unless the switch below the slider allows it.

## Print / Export

The print dialog supports:

- A4, A3, and Letter paper sizes.
- Centimeter or inch output scaling.
- Line thickness, and margins for all edges of the paper together or for each one.
- Fit and Optimize actions for scaling and turning everything to the page.
- Arrange Nets, which moves and turns the printed nets so that they get as large as possible on the chosen paper.
- Optional glue tabs, including a shared-3D tab strategy. An edge shared by two linked nets gets a tab on one of them.
- Print and SVG export.

The mesh export dialog supports:

- Optional duplicate-vertex merging with tolerance.
- Optional triangulation.
- Separate export of `vertices.csv` and `indices.csv`.

## Settings

Current settings include:

- Language of the interface: Slovenian or English, chosen with the flags at the top.
- The tutorial, beside the flags.
- Remappable keyboard and mouse shortcuts.
- Light/dark/custom appearance for menus, 2D canvas, 3D background, and print paper preview. All menus, warnings, the color menu and (on Windows 11) the title bar follow a custom color; `utils/uiColors.ts` derives their shades and readable texts from it.
- Magnet preview guides toggle.
- Optional background-click tool exit behavior.
- Option to hide the regular `3/4/5/6` polygon quick buttons.
- Option to hide the button for the 3D view, which `Shift+Enter` shows and hides as well.
- Option to hide the button for normal selection, which `Esc` does as well.
- Option to draw frames around the buttons on the left.
- Thickness of marked edges and size of marked vertices, separately for 2D and 3D, for all tools.
- Option to show the marks in 3D through the faces; otherwise faces in front cover them.
- Option to keep the 3D pivot in the centroid of the net. A pivot picked by middle click then lasts until the net changes.

## Install On Windows

[PolyLab-Setup.exe](https://github.com/GalZajc/PolyLab/releases/download/windows/PolyLab-Setup.exe) installs the newest version with everything it needs, asks about a desktop icon and starts PolyLab. Opening a newer one updates it. The installed app keeps its settings in `%APPDATA%\PolyLab`. The installer is not signed, so Windows may warn about an unknown publisher. Exact MX and the notebook also need Mathematica.

`.github/workflows/installer.yml` builds it after every push to `main` that changes the app, installs, starts and removes it as a test, and replaces the file in the release `windows`. Its settings are in the folder `installer`.

## Run Locally

Requirements:

- Node.js

Commands:

1. `npm install`
2. `npm start` (builds the interface and opens the Electron app)

## Windows App Launch

This repo includes Windows helper scripts such as:

- `setup_and_run.bat`
- `Open PolyLab.bat`
- `Launch PolyLab.vbs`

They open PolyLab as a standalone Electron app. It uses no installed browser, no local web server and no internet connection; settings and other app data stay in the `user-data` folder inside the project. After changing the source, run `Rebuild PolyLab.bat`.

## Website

The website is built from the same source as the desktop app; `web/platform.ts` only replaces the desktop functions with those of a browser. Edit the app itself, never `web/dist`. Files are opened, imported and saved on the visitor's computer and nothing is uploaded.

Mathematica runs on the computer, so on the website **Exact MX** and the Mathematica button in the calculator offer the desktop app instead. In browsers without a save dialog for websites, such as Brave, files go to the downloads.

Cloudflare Workers Builds publishes every push to `main`. Its settings: repository `GalZajc/PolyLab`, production branch `main`, Worker name `polylab`, path (root directory) `web`, build command `npm run build`, deploy command `npm run deploy`, preview builds off. `/_polylab-build.txt` on the website shows which commit is online.

To try it locally, run `npm install` and then `npm run dev` in the `web` folder.
