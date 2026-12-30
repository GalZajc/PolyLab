// What the tutorial teaches, step by step. In the texts {magnetTool} is the current shortcut of that action, {Enter} a key that never changes,
// and <Settings> the name of a button as the interface shows it.
import { Language, PolyNet, ShapeType, ToolName } from '../types';
import { areTogether, createHalves, createLinkedOctahedron, hasSlantedTriangle, hasSolid, NETS, SLANTED_TRIANGLE, SolidName } from './tutorialSolids';
import { getAllComponents, getConnectedComponent } from './math';
import { TextKey } from './i18n';

export interface TutorialState {
  net: PolyNet;
  activeTool: ToolName;
  activeShape: ShapeType | null;
  show3D: boolean;
  showNetGroups: boolean;
  isPrinting: boolean;
  isExporting: boolean;
}

/** What happened since the step began. */
export interface StepProgress {
  start: PolyNet;
  fewestFaces: number;
  pressed: Set<string>; // texts of the buttons that were clicked
  openSection: string | null; // of the settings
}

export interface TutorialStep {
  id: string;
  title: Record<Language, string>;
  text: Record<Language, string>;
  /** The net on the canvas when the step begins. Without it the canvas stays as it is. */
  scene?: () => PolyNet;
  /** The net of the step before is used instead if it fits. */
  keeps?: (net: PolyNet) => boolean;
  show3D?: boolean;
  /** An exercise: the picture shows this solid, and the step is done when it is folded. */
  goal?: SolidName;
  isDone?: (state: TutorialState, progress: StepProgress) => boolean;
  /** The button that is marked, by the beginning of its name. */
  button?: TextKey;
}

const EMPTY: PolyNet = { faces: {}, connections: [] };
const FOLD_TOLERANCE = 0.5; // degrees

const count = (net: PolyNet) => Object.keys(net.faces).length;
const hasSquare = (net: PolyNet) => Object.values(net.faces).some(face => face.def.vertices.length === 4);
const isFolded = (net: PolyNet, angle: number) => net.connections.length > 0 && net.connections.every(conn => Math.abs(Math.abs(conn.foldAngle) - angle) < FOLD_TOLERANCE);

/** The halves of the octahedron fit together only with the edges opposite their tips. */
const isLinkedRight = (net: PolyNet) => net.connections.some(conn => conn.separate && conn.edgeAIndex === 2 && conn.edgeBIndex === 2);

/** Which way three faces go around, which only a reflection changes. */
const getTurn = (net: PolyNet, ids: string[]) => {
  const [a, b, c] = ids.map(id => net.faces[id]?.transform);
  return a && b && c ? Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) : 0;
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  // ---- The interface ----
  {
    id: 'look',
    title: { en: 'Light or dark', sl: 'Svetlo ali temno' },
    text: {
      en: 'Open <Settings> at the bottom of the toolbar, then <Dark Mode>. Menus, the 2D canvas, the 3D background and the paper can each be light, dark or any color. Pick what you like.',
      sl: 'Odpri <Settings> na dnu orodne vrstice, nato <Dark Mode>. Meniji, 2D površina, ozadje 3D in papir so lahko vsak zase svetli, temni ali poljubne barve. Izberi, kar ti je všeč.'
    },
    isDone: (_, { openSection }) => openSection === 'appearance',
    button: 'Settings'
  },
  {
    id: 'shortcuts',
    title: { en: 'All shortcuts', sl: 'Vse bližnjice' },
    text: {
      en: 'Now open <Shortcuts> in <Settings>. This is the list of all shortcuts, and you can change every one with a click. The tutorial always shows the ones that are set now. The name and the shortcut of a tool also appear when you point at its button.',
      sl: 'Zdaj v meniju <Settings> odpri <Shortcuts>. To je seznam vseh bližnjic, vsako lahko s klikom spremeniš. Vodnik vedno kaže trenutno nastavljene. Ime in bližnjica orodja se pokažeta tudi, če z miško obstojiš na gumbu.'
    },
    isDone: (_, { openSection }) => openSection === 'shortcuts',
    button: 'Settings'
  },

  // ---- Building and folding ----
  {
    id: 'place',
    title: { en: 'Place a polygon', sl: 'Postavi lik' },
    text: {
      en: 'Press {4} or click the square in the toolbar, then click on the canvas. {3} to {9} give the other regular polygons.',
      sl: 'Pritisni {4} ali klikni kvadrat v orodni vrstici, nato klikni na površino. S {3} do {9} dobiš druge pravilne večkotnike.'
    },
    scene: () => EMPTY,
    show3D: false,
    isDone: ({ net }) => hasSquare(net),
    button: 'Square'
  },
  {
    id: 'attach',
    title: { en: 'Attach another one', sl: 'Pripni še enega' },
    text: {
      en: 'Move the next square close to an edge of the first one. It snaps to the edge, and a click attaches it. The common edge is now a hinge.',
      sl: 'Naslednji kvadrat približaj robu prvega. Sam skoči na rob, s klikom pa ga pripneš. Skupni rob je zdaj pregib.'
    },
    scene: NETS.square,
    keeps: hasSquare,
    isDone: ({ net }) => net.connections.length > 0,
    button: 'Square'
  },
  {
    id: 'view',
    title: { en: 'Look at it in 3D', sl: 'Poglej v 3D' },
    text: {
      en: 'Press {cancel} to put the polygon away, then {toggle3D} to show the 3D view. Drag there to turn it. In both views the wheel zooms. In 2D the middle button moves the canvas, and a middle click on a face puts the 3D pivot there.',
      sl: 'Pritisni {cancel}, da odložiš lik, nato {toggle3D}, da se pokaže 3D pogled. Tam ga vrtiš z vlečenjem. V obeh pogledih povečuješ s kolescem. V 2D s srednjim gumbom premikaš površino, srednji klik na ploskev pa vanjo postavi obračališče za 3D.'
    },
    scene: NETS.twoSquares,
    keeps: net => net.connections.length > 0,
    isDone: ({ show3D, activeShape }) => show3D && !activeShape,
    button: 'Select Mode / Cancel'
  },
  {
    id: 'fold',
    title: { en: 'Fold a hinge', sl: 'Prepogni pregib' },
    text: {
      en: 'Click the common edge. The bar at the bottom shows its angle: type 90 and press {Enter}. The slider works too, and the field takes expressions such as sqrt(2) or ArcCos[1/3]/Degree.',
      sl: 'Klikni skupni rob. V vrstici spodaj je njegov kot: vpiši 90 in pritisni {Enter}. Deluje tudi drsnik, v polje pa lahko vpišeš izraze, kot sta sqrt(2) ali ArcCos[1/3]/Degree.'
    },
    scene: NETS.twoSquares,
    show3D: true,
    isDone: ({ net }) => isFolded(net, 90)
  },
  {
    id: 'cube',
    title: { en: 'Exercise: cube', sl: 'Vaja: kocka' },
    text: {
      en: 'Fold this net into a cube. Hold {Ctrl} while clicking to select all five hinges, and set them to 90 together.',
      sl: 'Prepogni to mrežo v kocko. Drži {Ctrl} in klikni vseh pet pregibov, nato jim skupaj nastavi 90.'
    },
    scene: NETS.cube,
    show3D: true,
    goal: 'cube'
  },
  {
    id: 'undo',
    title: { en: 'Delete and undo', sl: 'Izbriši in razveljavi' },
    text: {
      en: 'Click a face of the cube and press {deleteSelection}. Then take it back with {undo}. {redo} does it again.',
      sl: 'Klikni ploskev kocke in pritisni {deleteSelection}. Nato to razveljavi z {undo}. Z {redo} korak ponoviš.'
    },
    scene: NETS.foldedCube,
    keeps: net => hasSolid(net, 'cube'),
    show3D: true,
    isDone: ({ net }, { start, fewestFaces }) => fewestFaces < count(start) && count(net) === count(start)
  },

  // ---- Arranging ----
  {
    id: 'link',
    title: { en: 'Move and glue', sl: 'Premakni in zlepi' },
    text: {
      en: 'Drag a face to move its net. To glue the two, press {linkTool} and click one edge on each. The edges must be equally long.',
      sl: 'Z vlečenjem ploskve premakneš njeno mrežo. Da lika zlepiš, pritisni {linkTool} in na vsakem klikni en rob. Robova morata biti enako dolga.'
    },
    scene: NETS.twoFaces,
    isDone: ({ net }) => net.connections.length > 0,
    button: 'Glue Nets'
  },
  {
    id: 'rotate',
    title: { en: 'Rotate', sl: 'Zasuči' },
    text: {
      en: 'This net lies at an angle. Press {rotateTool}, click it, and press {←} or {→}: it turns until its edges are level. The bar at the bottom sets any other angle.',
      sl: 'Ta mreža leži postrani. Pritisni {rotateTool}, klikni jo in pritisni {←} ali {→}: zasuče se tako, da so robovi poravnani. V vrstici spodaj nastaviš poljuben kot.'
    },
    scene: NETS.tilted,
    isDone: ({ net }, { start }) => Object.keys(start.faces).some(id => net.faces[id] && Math.abs(net.faces[id].transform.rotation - start.faces[id].transform.rotation) > 0.01),
    button: 'Rotate Tool (Select face)'
  },
  {
    id: 'reflect',
    title: { en: 'Reflect', sl: 'Zrcali' },
    text: {
      en: 'No rotation makes a left-handed net right-handed. Press {reflectTool} and click the net to get its mirror image.',
      sl: 'Z vrtenjem iz leve mreže nikoli ne dobiš desne. Pritisni {reflectTool} in klikni mrežo, da dobiš njeno zrcalno sliko.'
    },
    scene: NETS.hook,
    isDone: ({ net }, { start }) => getTurn(net, ['hook-0', 'hook-2', 'hook-3']) * getTurn(start, ['hook-0', 'hook-2', 'hook-3']) < 0,
    button: 'Reflect Selection'
  },
  {
    id: 'copy',
    title: { en: 'Select and copy a part', sl: 'Izberi in kopiraj del' },
    text: {
      en: 'These four triangles are half of an octahedron, so copy them. Press {lassoTool} and draw around them, press {copy}, then move the copy to one of the four outer edges and click. {cancel} puts the copy away.',
      sl: 'Ti štirje trikotniki so polovica oktaedra, zato jih kopiraj. Pritisni {lassoTool} in jih obkroži, pritisni {copy}, nato kopijo približaj enemu od štirih zunanjih robov in klikni. Z {cancel} kopijo odložiš.'
    },
    scene: NETS.fan,
    isDone: ({ net }) => getAllComponents(net, getConnectedComponent).some(ids => ids.size >= 8),
    button: 'Lasso Select'
  },
  {
    id: 'bucket',
    title: { en: 'Color', sl: 'Pobarvaj' },
    text: {
      en: 'Press {bucketTool}, click a triangle and choose a color. All faces of the same shape change together.',
      sl: 'Pritisni {bucketTool}, klikni trikotnik in izberi barvo. Vse ploskve enake oblike se pobarvajo hkrati.'
    },
    scene: NETS.octahedron,
    isDone: ({ net }, { start }) => Object.keys(start.faces).some(id => net.faces[id] && net.faces[id].def.color !== start.faces[id].def.color),
    button: 'Color Bucket'
  },

  // ---- Magnets ----
  {
    id: 'magnet',
    title: { en: 'Magnet', sl: 'Magnet' },
    text: {
      en: 'You rarely know the angles. The magnet finds them: press {magnetTool} and click the two edges in the notch that have to meet. Confirm with {Enter}. A red point in 3D is another solution, choose it with a click.',
      sl: 'Kotov običajno ne poznaš, magnet pa jih najde sam. Pritisni {magnetTool} in klikni robova v zarezi, ki se morata stakniti. Potrdi z {Enter}. Rdeča točka v 3D je druga rešitev, izbereš jo s klikom.'
    },
    scene: NETS.corner,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['corner-1', 3], ['corner-2', 2]),
    button: 'Regular Magnet'
  },
  {
    id: 'tetrahedron',
    title: { en: 'Exercise: tetrahedron', sl: 'Vaja: tetraeder' },
    text: {
      en: 'Close this net with {magnetTool}. The edges to click start in the same corner of the middle triangle. You need the magnet twice.',
      sl: 'Zapri to mrežo z {magnetTool}. Robova, ki ju klikneš, se začneta v istem oglišču srednjega trikotnika. Magnet potrebuješ dvakrat.'
    },
    scene: NETS.tetrahedron,
    show3D: true,
    goal: 'tetrahedron',
    button: 'Regular Magnet'
  },
  {
    id: 'oneHinge',
    title: { en: 'Turn one hinge', sl: 'Zavrti en pregib' },
    text: {
      en: 'Here only the last square is still flat. Press {magnetVertexTool}, click its hinge and press {Enter}. Then click two corners that have to meet, one on the last square and one on the first, and press {Enter}.',
      sl: 'Tu je raven samo še zadnji kvadrat. Pritisni {magnetVertexTool}, klikni njegov pregib in pritisni {Enter}. Nato klikni oglišči, ki se morata stakniti, eno na zadnjem in eno na prvem kvadratu, ter pritisni {Enter}.'
    },
    scene: NETS.openTube,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['tube-0', 2], ['tube-3', 3]),
    button: 'Open Magnet Modes'
  },
  {
    id: 'vertices',
    title: { en: 'Two hinges and two corners', sl: 'Dva pregiba in dve oglišči' },
    text: {
      en: 'The tips of these triangles have to meet, but they share no corner. Press {magnetVertexTool}, click both hinges, then both tips, and confirm with {Enter}.',
      sl: 'Vrhova teh trikotnikov se morata stakniti, čeprav nimata skupnega oglišča. Pritisni {magnetVertexTool}, klikni oba pregiba, nato oba vrhova, in potrdi z {Enter}.'
    },
    scene: NETS.tent,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['tent-1', 2], ['tent-2', 2]),
    button: 'Open Magnet Modes'
  },
  {
    id: 'pyramid',
    title: { en: 'Exercise: pyramid', sl: 'Vaja: piramida' },
    text: {
      en: 'Fold this net into a pyramid. {magnetVertexTool} raises two opposite triangles, and {magnetTool} or {magnetVertexTool} closes the other two.',
      sl: 'Prepogni to mrežo v piramido. Z {magnetVertexTool} dvigneš nasprotna trikotnika, druga dva pa zapreš z {magnetTool} ali {magnetVertexTool}.'
    },
    scene: NETS.pyramid,
    show3D: true,
    goal: 'pyramid',
    button: 'Open Magnet Modes'
  },
  {
    id: 'edges',
    title: { en: 'Two hinges and two edges', sl: 'Dva pregiba in dva robova' },
    text: {
      en: 'Now whole edges have to meet. Press {magnetEdgeTool}, click both hinges and press {Enter}. Then click the two outermost edges and press {Enter}.',
      sl: 'Zdaj se morata stakniti cela robova. Pritisni {magnetEdgeTool}, klikni oba pregiba in pritisni {Enter}. Nato klikni skrajna zunanja robova in pritisni {Enter}.'
    },
    scene: NETS.threeSquares,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['three-1', 2], ['three-2', 3]),
    button: 'Open Magnet Modes'
  },
  {
    id: 'prism',
    title: { en: 'Exercise: prism', sl: 'Vaja: prizma' },
    text: {
      en: 'Fold this net into a prism: the squares as before, then the two triangles.',
      sl: 'Prepogni to mrežo v prizmo: kvadrate tako kot prej, nato še trikotnika.'
    },
    scene: NETS.prism,
    show3D: true,
    goal: 'prism',
    button: 'Open Magnet Modes'
  },
  {
    id: 'equal',
    title: { en: 'Equal angles', sl: 'Enaki koti' },
    text: {
      en: 'All hinges of an octahedron have the same angle, so one magnet folds everything. Press {magnetEqualTool} and click a hinge while holding {Ctrl}: all of that kind are marked. Press {Enter} twice, then click two edges in a notch that have to meet. {←} and {→} show other shapes, if there are any.',
      sl: 'Vsi pregibi oktaedra imajo enak kot, zato en magnet prepogne vse. Pritisni {magnetEqualTool} in s pritisnjenim {Ctrl} klikni pregib: označijo se vsi te vrste. Dvakrat pritisni {Enter}, nato klikni robova v zarezi, ki se morata stakniti. {←} in {→} pokažeta druge oblike, če obstajajo.'
    },
    scene: NETS.octahedron,
    show3D: true,
    goal: 'octahedron',
    button: 'Open Magnet Modes'
  },
  {
    id: 'icosahedron',
    title: { en: 'Exercise: icosahedron', sl: 'Vaja: ikozaeder' },
    text: {
      en: 'Twenty triangles and again one angle. Fold them in the same way with {magnetEqualTool}. If you get a different shape, look for this one with {←} and {→}.',
      sl: 'Dvajset trikotnikov in spet en sam kot. Prepogni jih na enak način z {magnetEqualTool}. Če dobiš drugo obliko, to poišči z {←} in {→}.'
    },
    scene: NETS.icosahedron,
    show3D: true,
    goal: 'icosahedron',
    button: 'Open Magnet Modes'
  },
  {
    id: 'truncatedTetrahedron',
    title: { en: 'Exercise: truncated tetrahedron', sl: 'Vaja: prisekani tetraeder' },
    text: {
      en: 'The first Archimedean solid has two different angles, so make two groups with {magnetEqualTool}: {Ctrl} + click a hinge between hexagons, {Enter}, {Ctrl} + click a hinge between a hexagon and a triangle, {Enter}, and once more {Enter}. Then click two edges that have to meet.',
      sl: 'Prvo arhimedsko telo ima dva različna kota, zato z {magnetEqualTool} naredi dve skupini: {Ctrl} + klik na pregib med šestkotnikoma, {Enter}, {Ctrl} + klik na pregib med šestkotnikom in trikotnikom, {Enter} in še enkrat {Enter}. Nato klikni robova, ki se morata stakniti.'
    },
    scene: NETS.truncatedTetrahedron,
    show3D: true,
    goal: 'truncatedTetrahedron',
    button: 'Open Magnet Modes'
  },

  // ---- Other polygons and several nets ----
  {
    id: 'shapes',
    title: { en: 'Your own polygons', sl: 'Lastni liki' },
    text: {
      en: `Below the regular polygons are a triangle, a kite, a trapezoid and others with sizes of your choice, and the faces of Catalan solids. Click <Arbitrary Triangle>, enter the sides ${SLANTED_TRIANGLE.join(', ')}, click <Use Shape>, and move the short side of the triangle to a side of the square until it snaps. Then click.`,
      sl: `Pod pravilnimi večkotniki so trikotnik, deltoid, trapez in drugi liki s poljubnimi merami ter ploskve Catalanovih teles. Klikni <Arbitrary Triangle>, vpiši stranice ${SLANTED_TRIANGLE.join('; ')}, klikni <Use Shape> in kratko stranico trikotnika približaj stranici kvadrata, da skoči nanjo. Nato klikni.`
    },
    scene: NETS.square,
    show3D: true,
    isDone: ({ net }) => hasSlantedTriangle(net) && net.connections.length > 0,
    button: 'Arbitrary Triangle'
  },
  {
    id: 'tallPyramid',
    title: { en: 'Exercise: tall pyramid', sl: 'Vaja: visoka piramida' },
    text: {
      en: 'Attach such a triangle to the other three sides of the square as well, and fold a pyramid. Choose the magnet yourself.',
      sl: 'Tak trikotnik pripni še na druge tri stranice kvadrata in sestavi piramido. Magnet izberi sam po svoje.'
    },
    scene: NETS.square,
    keeps: hasSlantedTriangle,
    show3D: true,
    goal: 'tallPyramid'
  },
  {
    id: 'linkNets',
    title: { en: 'Body from several nets', sl: 'Telo iz več mrež' },
    text: {
      en: 'Many solids need more than one net. Press {linkNetsTool} and click one edge on each half, on the outside and not in the notch. In 3D they are now one body, in 2D and in print they stay apart. {netGroupsView} colors the nets that belong together.',
      sl: 'Za veliko teles ena mreža ni dovolj. Pritisni {linkNetsTool} in na vsaki polovici klikni en rob, na zunanji strani in ne v zarezi. V 3D sta zdaj eno telo, v 2D in na papirju pa ostaneta ločeni. Z {netGroupsView} pobarvaš mreže, ki spadajo skupaj.'
    },
    scene: () => createHalves(true),
    show3D: true,
    isDone: ({ net }) => isLinkedRight(net),
    button: 'Open Link Modes'
  },
  {
    id: 'linkedOctahedron',
    title: { en: 'Exercise: close the halves', sl: 'Vaja: zapri polovici' },
    text: {
      en: 'The link is a hinge like any other. Turn it with {magnetVertexTool} and {Enter}, as with the last square before, and close the octahedron.',
      sl: 'Povezava je pregib kot vsak drug. Zavrti jo z {magnetVertexTool} in {Enter}, tako kot prej zadnji kvadrat, in zapri oktaeder.'
    },
    scene: () => ({ ...createLinkedOctahedron(), connections: createLinkedOctahedron().connections.map(conn => (conn.separate ? { ...conn, foldAngle: 0 } : conn)) }),
    keeps: net => isLinkedRight(net) && count(net) === 8,
    show3D: true,
    goal: 'octahedron',
    button: 'Open Magnet Modes'
  },
  {
    id: 'rearrange',
    title: { en: 'Fewer nets', sl: 'Manj mrež' },
    text: {
      en: 'PolyLab can cut the same body differently. Press {rearrangeNets}: it looks for the fewest nets, and with the slider for more of them that get larger on the paper. Accept the single net with the blue button.',
      sl: 'PolyLab zna isto telo razrezati drugače. Pritisni {rearrangeNets}: poišče najmanj mrež, z drsnikom pa več takih, ki so na papirju večje. Eno samo mrežo sprejmi z modrim gumbom.'
    },
    scene: createLinkedOctahedron,
    keeps: net => net.connections.some(conn => conn.separate) && hasSolid(net, 'octahedron'),
    show3D: true,
    isDone: ({ net }) => hasSolid(net, 'octahedron') && !net.connections.some(conn => conn.separate),
    button: 'Open Import Menu'
  },

  // ---- Paper and files ----
  {
    id: 'print',
    title: { en: 'Print', sl: 'Natisni' },
    text: {
      en: 'Press {print}. It prints the selected faces, or everything if nothing is selected, in true size.',
      sl: 'Pritisni {print}. Natisnejo se izbrane ploskve, če ni izbrana nobena, pa vse, in to v pravi velikosti.'
    },
    scene: createLinkedOctahedron,
    keeps: net => hasSolid(net, 'octahedron'),
    isDone: ({ isPrinting }) => isPrinting,
    button: 'Print / Export'
  },
  {
    id: 'paper',
    title: { en: 'Fit it to the paper', sl: 'Prilagodi listu' },
    text: {
      en: 'Click <Fit>: the net gets as large as the paper allows. You can also type the exact edge length. <Optimize> turns the net, <Arrange Nets> also moves several nets apart. <Glue Tabs> adds the strips for glue, one for each pair of edges. Then <Print> sends it to the printer. If you closed the window, {print} opens it.',
      sl: 'Klikni <Fit>: mreža postane tako velika, kot dovoli list. Vpišeš lahko tudi točno dolžino roba. <Optimize> mrežo zasuče, <Arrange Nets> pa več mrež tudi razporedi. <Glue Tabs> dodajo trakove za lepilo, po enega za vsak par robov. <Print> nato pošlje list na tiskalnik. Če je okno zaprto, ga odpre {print}.'
    },
    scene: createLinkedOctahedron,
    keeps: net => hasSolid(net, 'octahedron'),
    isDone: (_, { pressed }) => pressed.has('Fit')
  },
  {
    id: 'files',
    title: { en: 'Save, import, export', sl: 'Shrani, uvozi, izvozi' },
    text: {
      en: '{save} saves your work and {open} opens it. {importMesh} unfolds a 3D model (STL, OBJ and others) into nets. {exportMesh} exports the vertices and faces, also with exact values for Mathematica. Open the export with {exportMesh}.',
      sl: '{save} shrani delo, {open} ga odpre. {importMesh} razgrne 3D model (STL, OBJ in druge) v mreže. {exportMesh} izvozi oglišča in ploskve, za Mathematico tudi s točnimi vrednostmi. Odpri izvoz z {exportMesh}.'
    },
    scene: createLinkedOctahedron,
    isDone: ({ isExporting }) => isExporting,
    button: 'Open Save Menu'
  },

  // ---- Alone ----
  {
    id: 'cuboctahedron',
    title: { en: 'Challenge: cuboctahedron', sl: 'Izziv: kuboktaeder' },
    text: {
      en: 'Now from an empty canvas: 6 squares and 8 triangles, and every edge joins a square and a triangle. All angles are equal. Build half of it and copy it, or attach the faces one by one. Any net is right, as long as it folds into this solid.',
      sl: 'Zdaj pa s prazne površine: 6 kvadratov in 8 trikotnikov, vsak rob pa povezuje kvadrat in trikotnik. Vsi koti so enaki. Sestavi polovico in jo kopiraj ali pa ploskve pripenjaj eno po eno. Pravilna je vsaka mreža, ki se prepogne v to telo.'
    },
    scene: () => EMPTY,
    show3D: true,
    goal: 'cuboctahedron'
  },
  {
    id: 'end',
    title: { en: 'That was everything', sl: 'To je vse' },
    text: {
      en: 'You have used all the tools. The tutorial is always available in <Settings>.',
      sl: 'Preizkušena so vsa orodja. Vodnik je vedno na voljo v meniju <Settings>.'
    },
    isDone: () => true
  }
];
