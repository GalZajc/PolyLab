// What the tutorial teaches, step by step. A step says what the new tool does and, apart from that, sets a task that the tools before it cannot solve;
// how to solve it is left to the user. In the texts {magnetTool} is the current shortcut of that action, {Enter} a key that never changes,
// and <Settings> the name of a button as the interface shows it.
import { Language, PolyNet, ShapeType, ToolName } from '../types';
import { areTinyDeleted, createChain, createCutTriangle } from './tutorialChain';
import { areAlike, areTogether, createArmedDodecahedron, foldArmedDodecahedron, hasSolid, NETS, SLANTED_TRIANGLE, SolidName } from './tutorialSolids';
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
  /** What the new tool does. */
  tool?: Record<Language, string>;
  /** What is to be done. */
  task?: Record<Language, string>;
  /** Neither of them. */
  note?: Record<Language, string>;
  /** The net on the canvas when the step begins. Without it the canvas stays as it is. */
  scene?: () => PolyNet;
  /** The net of the step before is used instead if it fits. */
  keeps?: (net: PolyNet) => boolean;
  show3D?: boolean;
  /** The 2D view is covered. */
  only3D?: boolean;
  /** The picture shows this solid, and without isDone the step is done when it is folded. */
  goal?: SolidName;
  /** A flat net beside the solid. */
  netPicture?: () => PolyNet;
  /** The net is only laid out, and this folds it, or returns null while it is not right. */
  fold?: (net: PolyNet) => PolyNet | null;
  isDone?: (state: TutorialState, progress: StepProgress) => boolean;
  /** There is nothing to do. */
  isInfo?: boolean;
  /** The button that is marked, by the beginning of its name. */
  button?: TextKey;
}

const EMPTY: PolyNet = { faces: {}, connections: [] };
const FOLD_TOLERANCE = 0.5; // degrees

const count = (net: PolyNet) => Object.keys(net.faces).length;
const isFolded = (net: PolyNet, angle: number) => net.connections.length > 0 && net.connections.every(conn => Math.abs(Math.abs(conn.foldAngle) - angle) < FOLD_TOLERANCE);
const isTube = (net: PolyNet) => areTogether(net, ['three-1', 2], ['three-2', 3]) && areTogether(net, ['three-1', 3], ['three-2', 2]);
const isOneNet = (net: PolyNet) => !net.connections.some(conn => conn.separate);

export const TUTORIAL_STEPS: TutorialStep[] = [
  // ---- The interface ----
  {
    id: 'here',
    title: { en: 'The tutorial is here', sl: 'Tu poteka vodnik' },
    note: {
      en: 'Drag this window wherever it suits you. Buttons in the left toolbar are circled in yellow when their turn comes.',
      sl: 'Okence premakni, kamor ti ustreza. Gumbi v levi letvi bodo rumeno obkroženi, ko bodo na vrsti.'
    },
    isInfo: true
  },
  {
    id: 'look',
    title: { en: 'Light or dark', sl: 'Svetlo ali temno' },
    tool: {
      en: '<Settings>, <Dark Mode>: the colors of the menus, both views and the paper.',
      sl: '<Settings>, <Dark Mode>: barve menijev, obeh pogledov in papirja.'
    },
    task: {
      en: 'Open these settings.',
      sl: 'Odpri te nastavitve.'
    },
    isDone: (_, { openSection }) => openSection === 'appearance',
    button: 'Settings'
  },
  {
    id: 'shortcuts',
    title: { en: 'Shortcuts', sl: 'Bližnjice' },
    tool: {
      en: '<Settings>, <Shortcuts>: all of them, and a click changes one.',
      sl: '<Settings>, <Shortcuts>: tu so vse, s klikom jih spremeniš.'
    },
    task: {
      en: 'Open the list of shortcuts.',
      sl: 'Odpri seznam bližnjic.'
    },
    isDone: (_, { openSection }) => openSection === 'shortcuts',
    button: 'Settings'
  },

  // ---- Building ----
  {
    id: 'place',
    title: { en: 'Polygons', sl: 'Liki' },
    tool: {
      en: '{3} to {9} give regular polygons. A click puts them down, and edges snap together.',
      sl: '{3} do {9} so pravilni večkotniki. Klik jih postavi, robovi se sami primejo.'
    },
    task: {
      en: 'Join two squares.',
      sl: 'Spoji dva kvadrata.'
    },
    scene: () => EMPTY,
    show3D: false,
    isDone: ({ net }) => net.connections.length > 0,
    button: 'Square'
  },
  {
    id: 'fold',
    title: { en: 'Fold', sl: 'Prepogni' },
    tool: {
      en: '{toggle3D} shows 3D, {cancel} drops the polygon in your hand. The angle of a clicked edge is at the bottom.',
      sl: '{toggle3D} pokaže 3D, {cancel} odloži lik iz roke. Kot kliknjenega roba je spodaj.'
    },
    task: {
      en: 'Show 3D and fold the edge between the squares by 90°.',
      sl: 'Pokaži 3D in rob med kvadratoma prepogni za 90°.'
    },
    scene: NETS.twoSquares,
    keeps: net => net.connections.length > 0,
    isDone: ({ net, show3D }) => show3D && isFolded(net, 90)
  },
  {
    id: 'cube',
    title: { en: 'Cube', sl: 'Kocka' },
    tool: {
      en: '{Ctrl} + click selects several edges.',
      sl: '{Ctrl} + klik izbere več robov.'
    },
    task: {
      en: 'Build a cube.',
      sl: 'Sestavi kocko.'
    },
    scene: () => EMPTY,
    keeps: net => net.connections.length > 0,
    show3D: true,
    goal: 'cube'
  },
  {
    id: 'undo',
    title: { en: 'Delete and undo', sl: 'Izbriši in razveljavi' },
    tool: {
      en: '{deleteSelection} deletes, {undo} undoes, {redo} does it again.',
      sl: '{deleteSelection} izbriše, {undo} razveljavi, {redo} ponovi.'
    },
    task: {
      en: 'Remove a face and get it back.',
      sl: 'Odstrani ploskev in jo vrni.'
    },
    scene: NETS.foldedCube,
    keeps: net => hasSolid(net, 'cube'),
    show3D: true,
    isDone: ({ net }, { start, fewestFaces }) => fewestFaces < count(start) && count(net) === count(start)
  },
  {
    id: 'zoom',
    title: { en: 'Tiny squares', sl: 'Drobni kvadratki' },
    tool: {
      en: 'The wheel zooms towards the mouse, and dragging with it pressed moves the canvas.',
      sl: 'Kolesce približuje k miški, vlečenje s pritisnjenim koleščkom pa premika površino.'
    },
    task: {
      en: 'Delete the three tiny squares that hold the shapes together.',
      sl: 'Izbriši tri drobne kvadratke, ki povezujejo like.'
    },
    scene: createCutTriangle,
    show3D: false,
    isDone: ({ net }, { start }) => areTinyDeleted(net, start)
  },
  {
    id: 'pivot',
    title: { en: 'Chain', sl: 'Veriga' },
    tool: {
      en: 'In 3D the wheel zooms towards the pivot. A wheel click on a face puts the pivot there, and dragging with the wheel pressed moves it. <Settings>, <Other Settings> can always keep it in the centroid of the net.',
      sl: 'V 3D kolesce približuje k obračališču. Klik s koleščkom na ploskev ga postavi vanjo, vlečenje s pritisnjenim koleščkom pa ga premakne. <Settings>, <Other Settings>: lahko je tudi vedno v težišču mreže.'
    },
    task: {
      en: 'Delete the tiny square faces where the rings meet.',
      sl: 'Izbriši drobne kvadratne ploskve v stikih obročev.'
    },
    scene: createChain,
    show3D: true,
    only3D: true,
    isDone: ({ net }, { start }) => areTinyDeleted(net, start)
  },
  {
    id: 'link',
    title: { en: 'Glue', sl: 'Zlepi' },
    tool: {
      en: '{linkTool} glues two nets along a common edge.',
      sl: '{linkTool} zlepi dve mreži prek skupnega roba.'
    },
    task: {
      en: 'Build a dodecahedron.',
      sl: 'Sestavi dodekaeder.'
    },
    scene: NETS.bowls,
    show3D: true,
    goal: 'dodecahedron',
    button: 'Glue Nets'
  },
  {
    id: 'turn',
    title: { en: 'Turn and mirror', sl: 'Zasuči in zrcali' },
    tool: {
      en: '{rotateTool} turns with {←} and {→}, {reflectTool} mirrors.',
      sl: '{rotateTool} vrti z {←} in {→}, {reflectTool} zrcali.'
    },
    task: {
      en: 'Make both nets alike.',
      sl: 'Naredi, da bosta mreži enaki.'
    },
    scene: NETS.hooks,
    isDone: ({ net }) => areAlike(net),
    button: 'Rotate Tool (Select face)'
  },
  {
    id: 'copy',
    title: { en: 'Dodecahedron with arms', sl: 'Dodekaeder s kraki' },
    tool: {
      en: '{lassoTool} selects a part of a net, {copy} copies it.',
      sl: '{lassoTool} izbere del mreže, {copy} ga kopira.'
    },
    task: {
      en: 'Lay out this net or any other of this body. When it is right, it folds by itself.',
      sl: 'Sestavi to ali katero drugo mrežo tega telesa. Ko bo prava, se bo sama prepognila.'
    },
    scene: () => EMPTY,
    show3D: false,
    goal: 'armedDodecahedron',
    netPicture: () => createArmedDodecahedron(false),
    fold: foldArmedDodecahedron,
    button: 'Lasso Select'
  },
  {
    id: 'bucket',
    title: { en: 'Color', sl: 'Barva' },
    tool: {
      en: '{bucketTool} colors all faces of the same shape.',
      sl: '{bucketTool} pobarva vse ploskve enake oblike.'
    },
    task: {
      en: 'Give all squares or all pentagons another color.',
      sl: 'Prebarvaj vse kvadrate ali vse petkotnike.'
    },
    scene: () => createArmedDodecahedron(true),
    keeps: net => hasSolid(net, 'armedDodecahedron'),
    show3D: true,
    isDone: ({ net }, { start }) => Object.keys(start.faces).some(id => net.faces[id] && net.faces[id].def.color !== start.faces[id].def.color),
    button: 'Color Bucket'
  },

  // ---- Magnets ----
  {
    id: 'magnet',
    title: { en: 'Magnet', sl: 'Magnet' },
    tool: {
      en: '{magnetTool} finds the angles from two edges that have to meet. {Enter} confirms.',
      sl: '{magnetTool} najde kote iz dveh robov, ki se morata stakniti. {Enter} potrdi.'
    },
    task: {
      en: 'Close the gap between the pentagon and the square.',
      sl: 'Zapri režo med petkotnikom in kvadratom.'
    },
    scene: NETS.corner,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['corner-1', 4], ['corner-2', 2]),
    button: 'Regular Magnet'
  },
  {
    id: 'truncatedTetrahedron',
    title: { en: 'Truncated tetrahedron', sl: 'Prisekani tetraeder' },
    task: {
      en: 'Build a truncated tetrahedron. You have everything you need for it.',
      sl: 'Sestavi prisekani tetraeder. Vse, kar potrebuješ zanj, že znaš.'
    },
    scene: () => EMPTY,
    show3D: true,
    goal: 'truncatedTetrahedron'
  },
  {
    id: 'vertices',
    title: { en: 'Tube', sl: 'Cev' },
    tool: {
      en: '{magnetVertexTool} takes two hinges, then two corners that have to meet. It helps when the edges share no corner and {magnetTool} fails.',
      sl: '{magnetVertexTool} vzame dva pregiba, nato dve oglišči, ki se morata stakniti. Pomaga, kadar robova nimata skupnega oglišča in {magnetTool} odpove.'
    },
    task: {
      en: 'Close the three squares into a tube.',
      sl: 'Tri kvadrate zapri v cev.'
    },
    scene: NETS.threeSquares,
    show3D: true,
    isDone: ({ net }) => isTube(net),
    button: 'Open Magnet Modes'
  },
  {
    id: 'tubes',
    title: { en: 'Four tubes', sl: 'Štiri cevi' },
    task: {
      en: 'Build this body. The tubes are open at the ends, and so is the middle.',
      sl: 'Sestavi to telo. Cevi so na koncih odprte, sredina je prazna.'
    },
    scene: () => EMPTY,
    keeps: isTube,
    show3D: true,
    goal: 'tubes'
  },
  {
    id: 'edges',
    title: { en: 'Does it really fit?', sl: 'Se res izide?' },
    tool: {
      en: '{magnetEdgeTool} checks whether whole edges meet: two hinges, {Enter}, two edges.',
      sl: '{magnetEdgeTool} preveri, ali se robova res ujemata: dva pregiba, {Enter}, dva robova.'
    },
    task: {
      en: 'In both bodies the decagons seem to meet along an edge, but one of them only comes close. Close the real one.',
      sl: 'Pri obeh telesih se zdi, da se desetkotnika stakneta v robu, a eno le za las zgreši. Zapri pravo telo.'
    },
    scene: NETS.decagons,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['five-1', 7], ['five-2', 4]) && areTogether(net, ['five-1', 8], ['five-2', 3]),
    button: 'Open Magnet Modes'
  },
  {
    id: 'icosahedron',
    title: { en: 'Icosahedron', sl: 'Ikozaeder' },
    tool: {
      en: '{magnetEqualTool} turns all marked hinges by one angle. {Ctrl} + click marks all of a kind, {Enter} twice ends the marking, then come two edges that have to meet.',
      sl: '{magnetEqualTool} vse označene pregibe zavrti za enak kot. {Ctrl} + klik označi vse iste vrste, dvakratni {Enter} konča označevanje, nato izbereš robova, ki se morata stakniti.'
    },
    task: {
      en: 'Build an icosahedron.',
      sl: 'Sestavi ikozaeder.'
    },
    scene: NETS.icosahedron,
    show3D: true,
    goal: 'icosahedron',
    button: 'Open Magnet Modes'
  },
  {
    id: 'star',
    title: { en: 'Three solutions', sl: 'Tri rešitve' },
    tool: {
      en: 'When there are several solutions, {←} and {→} go through them after {magnetEqualTool}.',
      sl: 'Kadar je rešitev več, jih po {magnetEqualTool} menjaš z {←} in {→}.'
    },
    task: {
      en: 'Seven triangles with equal angles close in three different shapes. Find the star.',
      sl: 'Sedem trikotnikov z enakimi koti se zapre v tri različne oblike. Poišči zvezdo.'
    },
    scene: NETS.star,
    show3D: true,
    goal: 'starPyramid',
    button: 'Open Magnet Modes'
  },

  // ---- Other polygons and several nets ----
  {
    id: 'shapes',
    title: { en: 'Tall pyramid', sl: 'Visoka piramida' },
    tool: {
      en: '<Arbitrary Triangle> has sides of your choice. More such shapes are below it.',
      sl: '<Arbitrary Triangle> ima poljubne stranice. Pod njim je še več takih likov.'
    },
    task: {
      en: `Build this pyramid. The sides of its triangles are ${SLANTED_TRIANGLE.join(', ')}.`,
      sl: `Sestavi to piramido. Stranice njenih trikotnikov so ${SLANTED_TRIANGLE.join('; ').replace(/\./g, ',')}.`
    },
    scene: () => EMPTY,
    show3D: true,
    goal: 'tallPyramid',
    button: 'Arbitrary Triangle'
  },
  {
    id: 'linkNets',
    title: { en: 'One net is not enough', sl: 'Ena mreža ne zadošča' },
    tool: {
      en: '{linkNetsTool} joins two edges in 3D only. In 2D the nets stay apart.',
      sl: '{linkNetsTool} robova spoji samo v 3D. V 2D mreži ostaneta ločeni.'
    },
    task: {
      en: 'Put the last spike in place. It is proven that this body has no single net without overlaps.',
      sl: 'Vstavi še zadnjo konico. Dokazano je, da to telo nima ene same mreže brez prekrivanja.'
    },
    scene: NETS.spikedTetrahedron,
    show3D: true,
    goal: 'spikedTetrahedron',
    button: 'Open Link Modes'
  },
  {
    id: 'molecule',
    title: { en: 'Four icosahedra', sl: 'Štirje ikozaedri' },
    tool: {
      en: '{netGroupsView} shows which nets belong together.',
      sl: '{netGroupsView} pokaže, katere mreže spadajo skupaj.'
    },
    task: {
      en: 'Put an icosahedron with an opening on each of the four tubes. You have the first one.',
      sl: 'Na vsako od štirih cevi pritrdi ikozaeder z odprtino. Prvega že imaš.'
    },
    scene: NETS.moleculeParts,
    show3D: true,
    goal: 'molecule',
    button: 'Open Link Modes'
  },
  {
    id: 'rearrange',
    title: { en: 'Or is it?', sl: 'Ali pač?' },
    tool: {
      en: '{rearrangeNets} looks for the fewest nets. With its slider you get more nets that come out larger on the paper.',
      sl: '{rearrangeNets} poišče najmanjše število mrež. Z drsnikom dobiš več mrež, ki so na papirju večje.'
    },
    task: {
      en: 'Turn this body into a single net.',
      sl: 'To telo spravi v eno samo mrežo.'
    },
    scene: NETS.molecule,
    keeps: net => !isOneNet(net) && hasSolid(net, 'molecule'),
    show3D: true,
    goal: 'molecule',
    isDone: ({ net }) => isOneNet(net) && hasSolid(net, 'molecule'),
    button: 'Open Import Menu'
  },

  // ---- Paper and files ----
  {
    id: 'print',
    title: { en: 'Print', sl: 'Natisni' },
    tool: {
      en: '{print} prints the selected faces, or everything, in true size.',
      sl: '{print} natisne izbrane ploskve ali vse, v pravi velikosti.'
    },
    task: {
      en: 'Open the print window.',
      sl: 'Odpri okno za tiskanje.'
    },
    scene: NETS.molecule,
    keeps: net => hasSolid(net, 'molecule'),
    isDone: ({ isPrinting }) => isPrinting,
    button: 'Print / Export'
  },
  {
    id: 'paper',
    title: { en: 'Fill the paper', sl: 'Zapolni list' },
    tool: {
      en: '<Fit> makes the net as large as the paper allows, <Optimize> also turns it, <Arrange Nets> packs several. <Glue Tabs> are for the glue.',
      sl: '<Fit> mrežo poveča do roba lista, <Optimize> jo še zasuče, <Arrange Nets> jih zloži več. <Glue Tabs> so za lepilo.'
    },
    task: {
      en: 'Make the net as large as the paper allows.',
      sl: 'Povečaj mrežo do roba lista.'
    },
    scene: NETS.molecule,
    keeps: net => hasSolid(net, 'molecule'),
    isDone: (_, { pressed }) => pressed.has('Fit')
  },
  {
    id: 'files',
    title: { en: 'Files', sl: 'Datoteke' },
    tool: {
      en: '{save} saves, {open} opens. {importMesh} unfolds a 3D model such as STL or OBJ, {exportMesh} exports the points and faces, for Mathematica even exactly.',
      sl: '{save} shrani, {open} odpre. {importMesh} razgrne 3D model, na primer STL ali OBJ, {exportMesh} izvozi točke in ploskve, za Mathematico tudi točno.'
    },
    task: {
      en: 'Open the export window.',
      sl: 'Odpri okno za izvoz.'
    },
    isDone: ({ isExporting }) => isExporting,
    button: 'Open Save Menu'
  },

  // ---- The last one ----
  {
    id: 'snubCube',
    title: { en: 'Snub cube', sl: 'Prirezana kocka' },
    tool: {
      en: 'With {magnetEqualTool}, {Enter} ends one group of equal hinges and begins the next.',
      sl: 'Pri {magnetEqualTool} {Enter} konča eno skupino enakih pregibov in začne novo.'
    },
    task: {
      en: 'Build a snub cube. It has two different angles.',
      sl: 'Sestavi prirezano kocko. Ima dva različna kota.'
    },
    scene: NETS.snubCube,
    show3D: true,
    goal: 'snubCube',
    button: 'Open Magnet Modes'
  },
  {
    id: 'end',
    title: { en: 'That was everything', sl: 'To je vse' },
    note: {
      en: 'The tutorial stays in <Settings>.',
      sl: 'Vodnik ostane v meniju <Settings>.'
    },
    isInfo: true
  }
];
