// What the tutorial teaches, step by step. A step says what a tool does and sets a puzzle that the tools before it cannot solve;
// how to solve it is left to the user. In the texts {magnetTool} is the current shortcut of that action, {Enter} a key that never changes,
// and <Settings> the name of a button as the interface shows it.
import { Language, PolyNet, ShapeType, ToolName } from '../types';
import { areExtrasDeleted, createChain } from './tutorialChain';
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
  text: Record<Language, string>;
  /** The net on the canvas when the step begins. Without it the canvas stays as it is. */
  scene?: () => PolyNet;
  /** The net of the step before is used instead if it fits. */
  keeps?: (net: PolyNet) => boolean;
  show3D?: boolean;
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
    text: {
      en: 'Drag this window wherever it suits you. Buttons in the left toolbar are circled in yellow when their turn comes.',
      sl: 'Okence premakni, kamor ti ustreza. Gumbi v levi letvi bodo rumeno obkroženi, ko bodo na vrsti.'
    },
    isInfo: true
  },
  {
    id: 'look',
    title: { en: 'Light or dark', sl: 'Svetlo ali temno' },
    text: {
      en: '<Settings>, <Dark Mode>: the colors of the menus, both views and the paper.',
      sl: '<Settings>, <Dark Mode>: barve menijev, obeh pogledov in papirja.'
    },
    isDone: (_, { openSection }) => openSection === 'appearance',
    button: 'Settings'
  },
  {
    id: 'shortcuts',
    title: { en: 'Shortcuts', sl: 'Bližnjice' },
    text: {
      en: '<Settings>, <Shortcuts>: all of them, and a click changes one.',
      sl: '<Settings>, <Shortcuts>: tu so vse, s klikom jih spremeniš.'
    },
    isDone: (_, { openSection }) => openSection === 'shortcuts',
    button: 'Settings'
  },

  // ---- Building ----
  {
    id: 'place',
    title: { en: 'Polygons', sl: 'Liki' },
    text: {
      en: '{3} to {9} give regular polygons, a click puts them down, and edges snap together. Join two squares.',
      sl: '{3} do {9} so pravilni večkotniki, klik jih postavi, robovi se sami primejo. Spoji dva kvadrata.'
    },
    scene: () => EMPTY,
    show3D: false,
    isDone: ({ net }) => net.connections.length > 0,
    button: 'Square'
  },
  {
    id: 'fold',
    title: { en: 'Fold', sl: 'Prepogni' },
    text: {
      en: '{toggle3D} shows 3D, {cancel} drops the polygon in your hand. A clicked edge has its angle at the bottom: make it 90.',
      sl: '{toggle3D} pokaže 3D, {cancel} odloži lik iz roke. Kot kliknjenega roba je spodaj: naj bo 90.'
    },
    scene: NETS.twoSquares,
    keeps: net => net.connections.length > 0,
    isDone: ({ net, show3D }) => show3D && isFolded(net, 90)
  },
  {
    id: 'cube',
    title: { en: 'Cube', sl: 'Kocka' },
    text: {
      en: '{Ctrl} + click selects several edges. The wheel zooms, and dragging with it pressed moves the canvas.',
      sl: '{Ctrl} + klik izbere več robov. S koleščkom povečuješ, z vlečenjem s pritisnjenim koleščkom pa premikaš površino.'
    },
    scene: () => EMPTY,
    keeps: net => net.connections.length > 0,
    show3D: true,
    goal: 'cube'
  },
  {
    id: 'undo',
    title: { en: 'Delete and undo', sl: 'Izbriši in razveljavi' },
    text: {
      en: '{deleteSelection} deletes, {undo} undoes, {redo} does it again. Remove a face and get it back.',
      sl: '{deleteSelection} izbriše, {undo} razveljavi, {redo} ponovi. Odstrani ploskev in jo vrni.'
    },
    scene: NETS.foldedCube,
    keeps: net => hasSolid(net, 'cube'),
    show3D: true,
    isDone: ({ net }, { start, fewestFaces }) => fewestFaces < count(start) && count(net) === count(start)
  },
  {
    id: 'pivot',
    title: { en: 'Chain', sl: 'Veriga' },
    text: {
      en: 'Wherever two rings meet there are two tiny red squares, six in all. Delete them. In 3D the wheel zooms towards the pivot, a wheel click on a face puts the pivot there, and dragging with the wheel pressed moves it. <Settings>, <Other Settings> can always keep it in the centroid of the net.',
      sl: 'Kjer se stikata dva obroča, sta dva drobna rdeča kvadratka, skupaj jih je šest. Izbriši jih. V 3D kolesce približuje k obračališču, klik s koleščkom na ploskev ga postavi vanjo, vlečenje s pritisnjenim koleščkom pa ga premakne. <Settings>, <Other Settings>: lahko je tudi vedno v težišču mreže.'
    },
    scene: createChain,
    show3D: true,
    isDone: ({ net }, { start }) => areExtrasDeleted(net, start)
  },
  {
    id: 'link',
    title: { en: 'Glue', sl: 'Zlepi' },
    text: {
      en: '{linkTool} glues two edges. All angles of a dodecahedron are equal.',
      sl: '{linkTool} zlepi dva roba. Vsi koti dodekaedra so enaki.'
    },
    scene: NETS.bowls,
    show3D: true,
    goal: 'dodecahedron',
    button: 'Glue Nets'
  },
  {
    id: 'turn',
    title: { en: 'Turn and mirror', sl: 'Zasuči in zrcali' },
    text: {
      en: '{rotateTool} turns with {←} and {→}, {reflectTool} mirrors. Make both nets alike.',
      sl: '{rotateTool} vrti z {←} in {→}, {reflectTool} zrcali. Naj bosta mreži enaki.'
    },
    scene: NETS.hooks,
    isDone: ({ net }) => areAlike(net),
    button: 'Rotate Tool (Select face)'
  },
  {
    id: 'copy',
    title: { en: 'Dodecahedron with arms', sl: 'Dodekaeder s kraki' },
    text: {
      en: '{lassoTool} selects a part, {copy} copies it. Lay out this net or any other of this body. When it is right, it folds by itself.',
      sl: '{lassoTool} izbere del mreže, {copy} ga kopira. Sestavi to ali katero drugo mrežo tega telesa. Ko bo prava, se bo sama prepognila.'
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
    text: {
      en: '{bucketTool} colors all faces of the same shape.',
      sl: '{bucketTool} pobarva vse ploskve enake oblike.'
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
    text: {
      en: 'What are the angles here? {magnetTool} finds them from two edges that have to meet. {Enter} confirms.',
      sl: 'Kolikšna sta tu kota? {magnetTool} ju najde iz dveh robov, ki se morata stakniti. {Enter} potrdi.'
    },
    scene: NETS.corner,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['corner-1', 4], ['corner-2', 2]),
    button: 'Regular Magnet'
  },
  {
    id: 'truncatedTetrahedron',
    title: { en: 'Truncated tetrahedron', sl: 'Prisekani tetraeder' },
    text: {
      en: 'You have everything you need for it.',
      sl: 'Vse, kar potrebuješ zanj, že znaš.'
    },
    scene: () => EMPTY,
    show3D: true,
    goal: 'truncatedTetrahedron'
  },
  {
    id: 'vertices',
    title: { en: 'Tube', sl: 'Cev' },
    text: {
      en: 'Three squares, but no two edges for {magnetTool}: the ones that have to meet share no corner. {magnetVertexTool} takes two hinges, then two corners.',
      sl: 'Trije kvadrati, a {magnetTool} odpove: robova, ki se morata stakniti, nimata skupnega oglišča. {magnetVertexTool} vzame dva pregiba, nato dve oglišči.'
    },
    scene: NETS.threeSquares,
    show3D: true,
    isDone: ({ net }) => isTube(net),
    button: 'Open Magnet Modes'
  },
  {
    id: 'tubes',
    title: { en: 'Four tubes', sl: 'Štiri cevi' },
    text: {
      en: 'The tubes are open at the ends, and so is the middle.',
      sl: 'Cevi so na koncih odprte, sredina je prazna.'
    },
    scene: () => EMPTY,
    keeps: isTube,
    show3D: true,
    goal: 'tubes'
  },
  {
    id: 'edges',
    title: { en: 'Does it really fit?', sl: 'Se res izide?' },
    text: {
      en: 'In both bodies the decagons seem to meet along an edge, but one of them only comes close. {magnetEdgeTool} checks whole edges: two hinges, {Enter}, two edges. Close the real one.',
      sl: 'Pri obeh telesih se zdi, da se desetkotnika stakneta v robu, a eno le za las zgreši. {magnetEdgeTool} preveri cela robova: dva pregiba, {Enter}, dva robova. Zapri pravo telo.'
    },
    scene: NETS.decagons,
    show3D: true,
    isDone: ({ net }) => areTogether(net, ['five-1', 7], ['five-2', 4]) && areTogether(net, ['five-1', 8], ['five-2', 3]),
    button: 'Open Magnet Modes'
  },
  {
    id: 'icosahedron',
    title: { en: 'Icosahedron', sl: 'Ikozaeder' },
    text: {
      en: 'Five faces at every corner are too many for the other magnets. {magnetEqualTool} turns all marked hinges by one angle. {Ctrl} + click marks all of a kind, {Enter} twice ends the marking, then come two edges that have to meet.',
      sl: 'Pet ploskev v oglišču je za druge magnete preveč. {magnetEqualTool} vse označene pregibe zavrti za enak kot. {Ctrl} + klik označi vse iste vrste, dvakratni {Enter} konča označevanje, nato izbereš robova, ki se morata stakniti.'
    },
    scene: NETS.icosahedron,
    show3D: true,
    goal: 'icosahedron',
    button: 'Open Magnet Modes'
  },
  {
    id: 'star',
    title: { en: 'Three solutions', sl: 'Tri rešitve' },
    text: {
      en: 'Seven triangles with equal angles close in three different shapes. After {magnetEqualTool}, {←} and {→} go through them. Find the star.',
      sl: 'Sedem trikotnikov z enakimi koti se zapre v tri različne oblike. Po {magnetEqualTool} jih menjaš z {←} in {→}. Poišči zvezdo.'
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
    text: {
      en: `<Arbitrary Triangle> has sides of your choice, here ${SLANTED_TRIANGLE.join(', ')}. More such shapes are below it.`,
      sl: `<Arbitrary Triangle> ima poljubne stranice, tu ${SLANTED_TRIANGLE.join('; ').replace(/\./g, ',')}. Pod njim je še več takih likov.`
    },
    scene: () => EMPTY,
    show3D: true,
    goal: 'tallPyramid',
    button: 'Arbitrary Triangle'
  },
  {
    id: 'linkNets',
    title: { en: 'One net is not enough', sl: 'Ena mreža ne zadošča' },
    text: {
      en: 'This body has no single net without overlaps, and that is proven. {linkNetsTool} joins two edges in 3D only. Put the last spike in place.',
      sl: 'Za to telo dokazano ni ene same mreže brez prekrivanja. {linkNetsTool} robova spoji samo v 3D. Vstavi še zadnjo konico.'
    },
    scene: NETS.spikedTetrahedron,
    show3D: true,
    goal: 'spikedTetrahedron',
    button: 'Open Link Modes'
  },
  {
    id: 'molecule',
    title: { en: 'Four icosahedra', sl: 'Štirje ikozaedri' },
    text: {
      en: 'Your four tubes, and an icosahedron with an opening. {netGroupsView} shows which nets belong together.',
      sl: 'Tvoje štiri cevi in ikozaeder z odprtino. {netGroupsView} pokaže, katere mreže spadajo skupaj.'
    },
    scene: NETS.moleculeParts,
    show3D: true,
    goal: 'molecule',
    button: 'Open Link Modes'
  },
  {
    id: 'rearrange',
    title: { en: 'Or is it?', sl: 'Ali pač?' },
    text: {
      en: 'Would a single net do for this one? {rearrangeNets} looks for the fewest. With its slider you get more nets that come out larger on the paper.',
      sl: 'Bi tu zadoščala ena sama mreža? {rearrangeNets} poišče najmanjše število. Z drsnikom dobiš več mrež, ki so na papirju večje.'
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
    text: {
      en: '{print} prints the selected faces, or everything, in true size.',
      sl: '{print} natisne izbrane ploskve ali vse, v pravi velikosti.'
    },
    scene: NETS.molecule,
    keeps: net => hasSolid(net, 'molecule'),
    isDone: ({ isPrinting }) => isPrinting,
    button: 'Print / Export'
  },
  {
    id: 'paper',
    title: { en: 'Fill the paper', sl: 'Zapolni list' },
    text: {
      en: '<Fit> makes the net as large as the paper allows, <Optimize> also turns it, <Arrange Nets> packs several. <Glue Tabs> are for the glue.',
      sl: '<Fit> mrežo poveča do roba lista, <Optimize> jo še zasuče, <Arrange Nets> jih zloži več. <Glue Tabs> so za lepilo.'
    },
    scene: NETS.molecule,
    keeps: net => hasSolid(net, 'molecule'),
    isDone: (_, { pressed }) => pressed.has('Fit')
  },
  {
    id: 'files',
    title: { en: 'Files', sl: 'Datoteke' },
    text: {
      en: '{save} saves, {open} opens. {importMesh} unfolds a 3D model such as STL or OBJ, {exportMesh} exports the points and faces, for Mathematica even exactly. Look at the export.',
      sl: '{save} shrani, {open} odpre. {importMesh} razgrne 3D model, na primer STL ali OBJ, {exportMesh} izvozi točke in ploskve, za Mathematico tudi točno. Poglej izvoz.'
    },
    isDone: ({ isExporting }) => isExporting,
    button: 'Open Save Menu'
  },

  // ---- The last one ----
  {
    id: 'snubCube',
    title: { en: 'Snub cube', sl: 'Prirezana kocka' },
    text: {
      en: 'It has two different angles, and no other magnet can find them. With {magnetEqualTool}, {Enter} ends one group of equal hinges and begins the next.',
      sl: 'Ima dva različna kota in noben drug magnet ju ne najde. Pri {magnetEqualTool} {Enter} konča eno skupino enakih pregibov in začne novo.'
    },
    scene: NETS.snubCube,
    show3D: true,
    goal: 'snubCube',
    button: 'Open Magnet Modes'
  },
  {
    id: 'end',
    title: { en: 'That was everything', sl: 'To je vse' },
    text: {
      en: 'The tutorial stays in <Settings>.',
      sl: 'Vodnik ostane v meniju <Settings>.'
    },
    isInfo: true
  }
];
