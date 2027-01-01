// The solids of the tutorial: their shape for the pictures, the nets the steps start with, and the check of what the user folded.
import { createIcon, createIconSpikes, getIconTriangles } from './tutorialIcon';
import { createPacman, PACMAN_MOUTH } from './tutorialPacman';
import { FaceDefinition, PlacedFace, Point3D, PolyNet, ShapeType } from '../types';
import {
  applyMatrix4, compute3DLayout, createTrapezoidFaceDefinition, createTriangleFaceDefinition, cross3, distance3, dot3, getAlignTransform, getAllComponents,
  getConnectedComponent, getShapeDefinition, length3, normalize3, scale3, sub3
} from './math';

// ---- Parameters ----
const EDGE = 60;             // length of an ordinary edge
const TOLERANCE = 0.03 * EDGE; // how far a vertex may be from its place
const EXACT_TOLERANCE = 1e-4 * EDGE; // the same where the angles have to be found, so about 0.005 degrees
const SLANTED = 1.5;         // long edges of the tall pyramid, in ordinary edges
const STAR = { points: 7, side: 2 }; // the star pyramid: how many triangles, and their long edges
const HAT = { slant: 0.4, spike: 1.75 }; // spiked tetrahedron: height of the trapezoids between edges 2 and 1, and long edges of the spikes
const LID = 7;               // sides of the lids of the twisted prism
const ALMOST = 6;            // degrees that the decagons of the comparison are still open

const PHI = (1 + Math.sqrt(5)) / 2;

const point = (x: number, y: number, z: number): Point3D => ({ x, y, z });
const signs = [1, -1];
const cyclic = (x: number, y: number, z: number) => [point(x, y, z), point(y, z, x), point(z, x, y)];
const pyramid = (height: number) => [...signs.flatMap(x => signs.map(y => point(x / 2, y / 2, 0))), point(0, 0, height)];

/** Vertices for edges of length 1. */
const VERTICES = {
  cube: signs.flatMap(x => signs.flatMap(y => signs.map(z => point(x / 2, y / 2, z / 2)))),
  dodecahedron: [
    ...signs.flatMap(x => signs.flatMap(y => signs.map(z => point(x, y, z)))),
    ...signs.flatMap(a => signs.flatMap(b => cyclic(0, a / PHI, b * PHI)))
  ].map(p => scale3(p, PHI / 2)),
  icosahedron: signs.flatMap(a => signs.flatMap(b => cyclic(0, a / 2, b * PHI / 2))),
  tallPyramid: pyramid(Math.sqrt(SLANTED ** 2 - 0.5)),
  antiprism: Array.from({ length: 2 * LID }, (_, k) => {
    const [radius, angle] = [1 / (2 * Math.sin(Math.PI / LID)), Math.PI * k / LID];
    return point(radius * Math.cos(angle), radius * Math.sin(angle), (k % 2 - 0.5) * Math.sqrt(1 - 1 / (4 * Math.cos(Math.PI / (2 * LID)) ** 2)));
  }),
  truncatedTetrahedron: signs.flatMap(a => signs.flatMap(b => cyclic(3 * a * b, a, b))).map(p => scale3(p, 1 / Math.sqrt(8)))
} satisfies Record<string, Point3D[]>;

/** These are not convex or have no simple coordinates, so they come from their folded nets. */
const FOLDED = {
  armedTetrahedron: () => createArmedTetrahedron(),
  corner: () => createCorner(true),
  pentagonAndHeptagon: () => createPair('pair', 'pentagon', 'ngon-7', 0, true),
  twoHexagons: () => createPair('pair', 'hexagon', 'hexagon', 0, true),
  armedDodecahedron: () => createArmedDodecahedron(true),
  starPyramid: () => createStar(Math.PI * 3 / STAR.points),
  spikedTetrahedron: () => createSpikedTetrahedron(true),
  greatDodecahedron: () => createGreatDodecahedron(180 - FOLD.dodecahedron),
  snubCube: () => createSnubCube(true),
  pacman: () => createPacman(true),
  icon: () => createIcon()
} satisfies Record<string, () => PolyNet>;

export type SolidName = keyof typeof VERTICES | keyof typeof FOLDED;

export interface Solid {
  vertices: Point3D[];
  faces: number[][]; // counterclockwise from outside
  colors?: string[]; // of the faces, if they do not follow from the number of sides
}

const average = (points: Point3D[]) => scale3(points.reduce((sum, p) => point(sum.x + p.x, sum.y + p.y, sum.z + p.z), point(0, 0, 0)), 1 / points.length);

/** The faces of a convex solid are the planes that have all vertices on one side. */
export function createSolid(corners: Point3D[]): Solid {
  const middle = average(corners);
  const vertices = corners.map(p => sub3(p, middle));
  const faces = new Map<string, number[]>();
  for (let i = 0; i < vertices.length; i += 1) {
    for (let j = 0; j < vertices.length; j += 1) {
      for (let k = j + 1; k < vertices.length; k += 1) {
        if (i === j || i === k) continue;
        const cross = cross3(sub3(vertices[j], vertices[i]), sub3(vertices[k], vertices[i]));
        if (length3(cross) < 1e-6) continue;
        const normal = normalize3(cross);
        const heights = vertices.map(p => dot3(normal, sub3(p, vertices[i])));
        if (heights.some(height => height > 1e-6)) continue;
        const members = heights.flatMap((height, index) => (height > -1e-6 ? [index] : []));
        const key = members.join();
        if (faces.has(key)) continue;
        const center = average(members.map(index => vertices[index]));
        const right = normalize3(sub3(vertices[members[0]], center));
        const up = cross3(normal, right);
        const turn = (index: number) => Math.atan2(dot3(up, sub3(vertices[index], center)), dot3(right, sub3(vertices[index], center)));
        faces.set(key, [...members].sort((a, b) => turn(a) - turn(b)));
      }
    }
  }
  return { vertices, faces: [...faces.values()] };
}

const placeCorners = (net: PolyNet) => compute3DLayout(net).items.map(({ face, matrix }) => face.def.vertices.map(({ x, y }) => applyMatrix4(point(x, y, 0), matrix)));

function createSolidFromNet(net: PolyNet): Solid {
  const corners = placeCorners(net);
  const merged = mergePoints(corners.flat());
  const faces = corners.map(face => face.map(p => merged.findIndex(other => distance3(p, other) < TOLERANCE)));
  const middle = average(merged);
  const vertices = merged.map(p => scale3(sub3(p, middle), 1 / EDGE));
  // A pyramid stands upright.
  const apex = vertices.findIndex((_, index) => faces.every(face => face.includes(index)));
  if (apex < 0) return { vertices, faces };
  const up = normalize3(vertices[apex]);
  const side = normalize3(cross3(up, sub3(vertices[(apex + 1) % vertices.length], vertices[apex])));
  const front = cross3(up, side);
  return { vertices: vertices.map(p => point(dot3(p, side), dot3(p, front), dot3(p, up))), faces };
}

/** Pac-Man looks at the viewer, with the upper side of his mouth above. */
function turnPacman({ vertices, faces }: Solid, ids: string[]): Solid {
  const [above, below] = PACMAN_MOUTH.map(id => average(faces[ids.indexOf(id)].map(corner => vertices[corner])));
  const poles = faces[ids.indexOf(PACMAN_MOUTH[0])].filter(corner => faces[ids.indexOf(PACMAN_MOUTH[1])].includes(corner)).map(corner => vertices[corner]);
  const back = normalize3(sub3(average(poles), average([above, below])));
  const up = normalize3(sub3(above, below));
  const right = cross3(back, up);
  return { vertices: vertices.map(p => point(dot3(p, right), dot3(p, back), dot3(p, up))), faces };
}

const solids = new Map<SolidName, Solid>();
export const getSolid = (name: SolidName): Solid => {
  const known = solids.get(name);
  if (known) return known;
  let solid: Solid;
  if (name in VERTICES) solid = createSolid(VERTICES[name as keyof typeof VERTICES]);
  else {
    const net = FOLDED[name as keyof typeof FOLDED]();
    solid = createSolidFromNet(net);
    if (name === 'pacman') solid = turnPacman(solid, compute3DLayout(net).items.map(({ face }) => face.id));
    if (name === 'icon' || name === 'pacman') solid.colors = compute3DLayout(net).items.map(({ face }) => face.def.color);
  }
  solids.set(name, solid);
  return solid;
};

/** Points without those that lie at the place of an earlier one. */
const mergePoints = (points: Point3D[], tolerance = TOLERANCE) => points.reduce<Point3D[]>((kept, p) => (kept.some(other => distance3(p, other) < tolerance) ? kept : [...kept, p]), []);

const getDistances = (points: Point3D[]) => points.flatMap((p, i) => points.slice(i + 1).map(other => distance3(p, other))).sort((a, b) => a - b);

const countSides = (faces: { length: number }[]) => faces.map(face => face.length).sort().join();

const checked = new WeakMap<PolyNet, Map<string, boolean>>();

/** Whether one of the bodies is folded into this solid, wherever it lies and also mirrored. */
export function hasSolid(net: PolyNet, name: SolidName, isExact = false): boolean {
  const known = checked.get(net) ?? new Map<string, boolean>();
  checked.set(net, known);
  const key = `${name}:${isExact}`;
  if (!known.has(key)) known.set(key, findSolid(net, name, isExact ? EXACT_TOLERANCE : TOLERANCE));
  return known.get(key)!;
}

function findSolid(net: PolyNet, name: SolidName, tolerance: number): boolean {
  const solid = getSolid(name);
  const goal = getDistances(solid.vertices.map(p => scale3(p, EDGE)));
  return getAllComponents(net, getConnectedComponent).some(ids => {
    if (ids.size !== solid.faces.length) return false;
    const faces = Object.fromEntries([...ids].map(id => [id, net.faces[id]]));
    if (countSides(Object.values(faces).map(face => face.def.vertices)) !== countSides(solid.faces)) return false;
    const placed = placeCorners({ faces, connections: net.connections.filter(conn => ids.has(conn.faceAId) && ids.has(conn.faceBId)) });
    const vertices = mergePoints(placed.flat(), tolerance);
    // Two faces in one place would leave a hole elsewhere.
    if (vertices.length !== solid.vertices.length || mergePoints(placed.map(average)).length !== solid.faces.length) return false;
    return getDistances(vertices).every((distance, index) => Math.abs(distance - goal[index]) < tolerance);
  });
}

// ---- The body of the icon ----

interface Spike { sides: number; tip: Point3D; corners: Point3D[] }

/** All complete spikes among triangles with one short edge. */
function getSpikes(triangles: Point3D[][]): Spike[] {
  const [solid, spikes] = [getSolid('icon'), [] as Spike[]];
  const slants = new Map<number, number>(); // long edges of the spikes with 4, 6 and 10 sides
  solid.vertices.forEach((tip, index) => {
    const around = solid.faces.filter(face => face.includes(index));
    const lengths = around[0].filter(corner => corner !== index).map(corner => distance3(tip, solid.vertices[corner]));
    if (Math.min(...lengths) > 1.5) slants.set(around.length, EDGE * lengths[0]);
  });
  const fans: { slant: number; tip: Point3D; bases: Point3D[][] }[] = [];
  triangles.forEach(corners => {
    const k = [0, 1, 2].find(index => [1, 2].every(step => distance3(corners[index], corners[(index + step) % 3]) > 1.5 * EDGE));
    if (k === undefined) return;
    const [tip, ...base] = [0, 1, 2].map(step => corners[(k + step) % 3]);
    const slant = distance3(tip, base[0]);
    const fan = fans.find(other => Math.abs(other.slant - slant) < TOLERANCE && distance3(other.tip, tip) < TOLERANCE);
    if (fan) fan.bases.push(base);
    else fans.push({ slant, tip, bases: [base] });
  });
  slants.forEach((slant, sides) => fans.forEach(fan => {
    const corners = mergePoints(fan.bases.flat());
    if (Math.abs(fan.slant - slant) < TOLERANCE && corners.length === sides && mergePoints(fan.bases.map(average)).length === sides) spikes.push({ sides, tip: fan.tip, corners });
  }));
  return spikes;
}

/** The distances between all corners of three different spikes that meet in one, or null. */
function getMeetingDistances(spikes: Spike[]): number[] | null {
  const touch = (a: Spike, b: Spike) => a.corners.filter(p => b.corners.some(other => distance3(p, other) < TOLERANCE)).length === 2;
  const [tens, sixes, fours] = [10, 6, 4].map(sides => spikes.filter(spike => spike.sides === sides));
  for (const a of tens) {
    for (const b of sixes.filter(other => touch(a, other))) {
      for (const c of fours.filter(other => touch(a, other) && touch(b, other))) {
        const corners = mergePoints([a, b, c].flatMap(spike => spike.corners));
        if (corners.length === 15) return getDistances([...corners, a.tip, b.tip, c.tip]);
      }
    }
  }
  return null;
}

/** All 62 spikes when three different ones are joined correctly around a corner, otherwise null. */
export function completeIcon(net: PolyNet): PolyNet | null {
  if (hasSolid(net, 'icon')) return net;
  const solid = getSolid('icon');
  const goal = getMeetingDistances(getSpikes(solid.faces.map(face => face.map(corner => scale3(solid.vertices[corner], EDGE)))))!;
  const isRight = getAllComponents(net, getConnectedComponent).some(ids => {
    if (ids.size < 20) return false;
    const faces = Object.fromEntries([...ids].filter(id => net.faces[id].def.vertices.length === 3).map(id => [id, net.faces[id]]));
    if (Object.keys(faces).length !== ids.size) return false;
    const placed = placeCorners({ faces, connections: net.connections.filter(conn => ids.has(conn.faceAId) && ids.has(conn.faceBId)) });
    const distances = getMeetingDistances(getSpikes(placed));
    return !!distances && distances.every((distance, index) => Math.abs(distance - goal[index]) < TOLERANCE);
  });
  return isRight ? createIconSpikes() : null;
}

// ---- Nets ----

/** A polygon, and for all but the first one the number of its parent, the edge of the parent, the fold angle, and its own edge there. */
type Piece = [shape: ShapeType | FaceDefinition, parent?: number, edge?: number, angle?: number, ownEdge?: number];

/** A net from pieces, each attached to an earlier one. The first one lies at the given place. */
export function createNet(name: string, pieces: Piece[], x = 0, y = 0, rotation = 0): PolyNet {
  const faces: PlacedFace[] = [];
  const net: PolyNet = { faces: {}, connections: [] };
  pieces.forEach(([shape, parent, edge = 0, angle = 0, ownEdge = 0], index) => {
    const face: PlacedFace = {
      id: `${name}-${index}`,
      def: typeof shape === 'string' ? getShapeDefinition(shape) : shape,
      transform: { x, y, rotation },
      parentId: null,
      parentEdgeIndex: null,
      myEdgeIndex: null
    };
    if (parent !== undefined) {
      Object.assign(face, { transform: getAlignTransform(face, ownEdge, faces[parent], edge), parentId: faces[parent].id, parentEdgeIndex: edge, myEdgeIndex: ownEdge });
      net.connections.push({ id: `${face.id}-hinge`, faceAId: faces[parent].id, edgeAIndex: edge, faceBId: face.id, edgeBIndex: ownEdge, foldAngle: angle });
    }
    faces.push(face);
    net.faces[face.id] = face;
  });
  return net;
}

const joinNets = (...nets: PolyNet[]): PolyNet => ({
  faces: Object.assign({}, ...nets.map(net => net.faces)),
  connections: nets.flatMap(net => net.connections)
});

/** Links two nets that lie apart. */
const link = (net: PolyNet, [faceAId, edgeAIndex]: [string, number], [faceBId, edgeBIndex]: [string, number], foldAngle: number) => {
  net.connections.push({ id: `${faceBId}-link`, faceAId, edgeAIndex, faceBId, edgeBIndex, foldAngle, separate: true });
};

// Fold angles in degrees. A hinge that stays flat has the angle 0, one that folds inwards a negative angle.
const toDegrees = (radians: number) => radians * 180 / Math.PI;
const FOLD = {
  dodecahedron: toDegrees(Math.acos(1 / Math.sqrt(5))),
  tetrahedron: toDegrees(Math.acos(-1 / 3)),
  snubSquare: -37.016590, // the snub cube has no short formula for them
  snubTriangle: -26.765399
};
/** Between two prisms on neighboring faces of a solid. */
const betweenArms = (fold: number) => fold - 180;

/** Six pentagons of a dodecahedron. */
const bowl = (angle: number): Piece[] => [['pentagon'], ...[0, 1, 2, 3, 4].map((edge): Piece => ['pentagon', 0, edge, angle])];

/** A dodecahedron with a pentagonal prism on every face, as one net. */
export function createArmedDodecahedron(folded: boolean): PolyNet {
  const pieces: Piece[] = [];
  /** A pentagon with five squares, attached with the outer edge of its first square. Returns the squares. */
  const addArm = (parent?: number, edge = 2) => {
    const first = pieces.length;
    if (parent === undefined) {
      pieces.push(['pentagon'], ...[0, 1, 2, 3, 4].map((side): Piece => ['square', first, side, 90]));
      return [1, 2, 3, 4, 5].map(k => first + k);
    }
    pieces.push(['square', parent, edge, betweenArms(FOLD.dodecahedron)], ['pentagon', first, 2, 90]);
    pieces.push(...[1, 2, 3, 4].map((side): Piece => ['square', first + 1, side, 90]));
    return [first, ...[2, 3, 4, 5].map(k => first + k)];
  };
  const petals = addArm().map(square => addArm(square));
  const second = addArm(addArm(petals[0][2])[3]);
  second.slice(1).forEach(square => addArm(square));
  return createNet('arms', folded ? pieces : pieces.map(([shape, parent, edge]) => [shape, parent, edge]));
}

/** Folds any net of the dodecahedron with prisms, or returns null if it is none. */
export function foldArmedDodecahedron(net: PolyNet): PolyNet | null {
  const angles = new Map<string, number>();
  const sides = (id: string) => net.faces[id].def.vertices.length;
  const inner = new Map<string, number>(); // the edge of a square that lies on the dodecahedron
  const component = getAllComponents(net, getConnectedComponent).find(ids => ids.size === getSolid('armedDodecahedron').faces.length);
  const first = component && [...component].find(id => sides(id) === 5);
  if (!component || !first) return null;
  const queue = [first];
  const seen = new Set(queue);
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    net.connections.forEach(conn => {
      if (conn.faceAId !== id && conn.faceBId !== id) return;
      const [edge, other, otherEdge] = conn.faceAId === id ? [conn.edgeAIndex, conn.faceBId, conn.edgeBIndex] : [conn.edgeBIndex, conn.faceAId, conn.edgeAIndex];
      if (seen.has(other)) return;
      seen.add(other);
      queue.push(other);
      const position = sides(id) === 5 ? 2 : (edge - inner.get(id)! + 4) % 4; // 0 inside, 2 at the pentagon, 1 and 3 beside
      angles.set(conn.id, position === 2 ? 90 : position === 0 ? betweenArms(FOLD.dodecahedron) : 72);
      if (sides(other) === 4) inner.set(other, (otherEdge + (4 - position)) % 4);
    });
  }
  const folded = { ...net, connections: net.connections.map(conn => ({ ...conn, foldAngle: angles.get(conn.id) ?? conn.foldAngle })) };
  return hasSolid(folded, 'armedDodecahedron') ? folded : null;
}

/** A triangular prism with a lid on every face of a tetrahedron. The lid in the middle has one more arm on each side. */
const createArmedTetrahedron = (between = betweenArms(FOLD.tetrahedron)) => {
  return createNet('arms', [
    ['triangle'], ...[0, 1, 2].map((edge): Piece => ['square', 0, edge, 90]),
    ...[1, 2, 3].flatMap((square, k): Piece[] => {
      const first = 4 + 4 * k;
      return [['square', square, 2, between], ['triangle', first, 2, 90], ['square', first + 1, 1, 90], ['square', first + 1, 2, 90]];
    })
  ]);
};

const toRadians = (degrees: number) => degrees * Math.PI / 180;
/** The angle opposite to side c of a triangle. */
const angleOpposite = (c: number, a: number, b: number) => toDegrees(Math.acos((a * a + b * b - c * c) / (2 * a * b)));

/** Three different polygons that meet in a corner. */
const createCorner = (folded: boolean) => {
  /** Between two faces of a corner, from the corner angles of the three faces. */
  const fold = (opposite: number, a: number, b: number) => {
    const [o, p, q] = [opposite, a, b].map(toRadians);
    return folded ? 180 - toDegrees(Math.acos((Math.cos(o) - Math.cos(p) * Math.cos(q)) / (Math.sin(p) * Math.sin(q)))) : 0;
  };
  return createNet('corner', [['hexagon'], ['pentagon', 0, 0, fold(90, 120, 108)], ['square', 0, 1, fold(108, 120, 90)]]);
};

/** A square with two polygons on opposite edges, flat or folded until their highest points meet. */
const createPair = (name: string, first: ShapeType, second: ShapeType, y: number, folded = false) => {
  const [a, b] = [first, second].map(shape => {
    const { vertices: [start, end, ...others] } = getShapeDefinition(shape);
    return Math.max(...others.map(p => Math.abs((end.x - start.x) * (p.y - start.y) - (end.y - start.y) * (p.x - start.x)))) / EDGE;
  });
  const [angleA, angleB] = folded ? [180 - angleOpposite(b, a, EDGE), 180 - angleOpposite(a, b, EDGE)] : [0, 0];
  return createNet(name, [['square'], [first, 0, 1, angleA], [second, 0, 3, angleB]], 0, y);
};

/**
 * Twelve crossing pentagons, five around every vertex: two equal flowers joined at the tips of two petals, which lie level.
 * One petal of each flower hangs on its neighbour instead of the middle. With all petals around the middles the net folds only
 * into an ordinary dodecahedron: in the star two pairs of pentagons would come to the same place and leave two holes.
 * The parent, its edge and the own edge of every pentagon after the first; the middles are 0 and 3.
 */
const GREAT_NET = [[0, 4, 0], [1, 2, 2], [2, 0, 4], [0, 0, 0], [3, 0, 0], [0, 1, 0], [3, 1, 0], [0, 3, 0], [3, 3, 0], [8, 1, 0], [9, 1, 0]];
const createGreatDodecahedron = (angle: number) => {
  const pieces: Piece[] = [['pentagon'], ...GREAT_NET.map(([parent, edge, ownEdge]): Piece => ['pentagon', parent, edge, angle, ownEdge])];
  const { x, y } = createNet('great', pieces).faces['great-3'].transform;
  return createNet('great', pieces, -x / 2, -y / 2);
};


/** A prism whose lids are turned against each other: a row of triangles with a heptagon on both sides. */
const createAntiprism = () => createNet('antiprism', [
  ...Array.from({ length: 2 * LID }, (_, k): Piece => (k === 0 ? ['triangle'] : ['triangle', k - 1, k % 2 === 1 ? 1 : 2])),
  [`ngon-${LID}`, LID - 1, 2], [`ngon-${LID}`, LID, 1]
]);

/** A row of narrow triangles around one vertex. */
const createStar = (halfTurn: number | null) => {
  const { points, side } = STAR;
  const triangle = createTriangleFaceDefinition(1, side, side)!;
  // Between two triangles whose bases turn by twice this angle around the axis
  const slope = halfTurn && Math.asin(Math.tan(Math.asin(1 / (2 * side))) / Math.tan(halfTurn)); // of a triangle against the axis
  const angle = halfTurn && slope !== null ? toDegrees(Math.acos(Math.cos(slope) ** 2 * Math.cos(2 * halfTurn) + Math.sin(slope) ** 2)) : 0;
  return createNet('star', Array.from({ length: points }, (_, k): Piece => (k === 0 ? [triangle] : [triangle, k - 1, 1, angle, 2])));
};

/**
 * A tetrahedron with edges of length 2. Every face is a ring of trapezoids around a tall spike. No single net can hold it: whichever way
 * a face is cut open without overlaps, the cuts lead from one corner of the tetrahedron to another. Four such faces on four corners
 * close a loop of cuts, and that takes a piece out. So all of it but one spike is one net, and the spike is the other.
 */
const createSpikedTetrahedron = (linked: boolean) => {
  const trapezoid = createTrapezoidFaceDefinition(1, 2, HAT.slant, 0.5)!; // edge 0 is the short and edge 2 the long one
  const triangle = createTriangleFaceDefinition(1, HAT.spike, HAT.spike)!; // edge 0 is the short one
  const tilt = (height: number) => Math.acos(1 / (Math.sqrt(12) * height)); // of a side against its face of the tetrahedron
  const around = (angle: number) => toDegrees(Math.acos(1 - 1.5 * Math.sin(angle) ** 2)); // between two sides of a pyramid over a triangle
  const spikeTilt = tilt(Math.sqrt(HAT.spike ** 2 - 0.25));
  const outer = FOLD.tetrahedron - 2 * toDegrees(tilt(HAT.slant));
  const ring = around(tilt(HAT.slant));
  const foot = toDegrees(tilt(HAT.slant) - spikeTilt);
  const tip = around(spikeTilt);
  const flap = (parent: number): Piece => [trapezoid, parent, 2, outer, 2];
  const spike = (parent: number, index: number): Piece[] => [[triangle, parent, 0, foot, 0], [triangle, index, 2, tip, 1], [triangle, index, 1, tip, 2]];
  const body = createNet('body', [
    [trapezoid], flap(0), [trapezoid, 0, 1, ring, 3], [trapezoid, 0, 3, ring, 1], [trapezoid, 1, 1, ring, 3], flap(2), flap(3), flap(4),
    [trapezoid, 5, 1, ring, 3], [trapezoid, 6, 1, ring, 3], ...spike(7, 10), flap(8), flap(9), ...spike(13, 15), ...spike(14, 18)
  ]);
  const { minY } = getBounds(body);
  const net = joinNets(body, createNet('spike', [[triangle], [triangle, 0, 1, tip, 2], [triangle, 0, 2, tip, 1]], 0, minY - 2.5 * EDGE));
  if (linked) link(net, ['body-0', 0], ['spike-0', 0], foot);
  return net;
};

const getBounds = (net: PolyNet) => {
  const ys = Object.values(net.faces).flatMap(({ def, transform }) => def.vertices.map(p => transform.y + Math.sin(transform.rotation) * p.x + Math.cos(transform.rotation) * p.y));
  return { minY: Math.min(...ys), maxY: Math.max(...ys) };
};

/** Parent and edge of every face after the first, a square. In the list of sides 4 is a square. */
const SNUB_CUBE = [
  [3, 0, 0], [3, 0, 1], [3, 0, 2], [3, 0, 3], [3, 2, 2], [3, 4, 2], [3, 5, 2], [3, 5, 1], [4, 7, 1], [4, 8, 1], [3, 9, 3], [3, 9, 1], [3, 9, 2],
  [3, 10, 3], [3, 10, 1], [3, 10, 2], [3, 13, 2], [3, 14, 2], [3, 15, 2], [3, 17, 1], [3, 17, 2], [4, 20, 1], [4, 21, 1], [3, 22, 3], [3, 22, 1],
  [3, 22, 2], [3, 23, 3], [3, 23, 1], [3, 23, 2], [3, 26, 2], [3, 27, 2], [3, 28, 2], [3, 30, 2], [4, 33, 1], [3, 34, 3], [3, 34, 1], [3, 34, 2]
];
const createSnubCube = (folded: boolean) => {
  const sides = [4, ...SNUB_CUBE.map(([count]) => count)];
  return createNet('snub', [
    ['square'],
    ...SNUB_CUBE.map(([count, parent, edge]): Piece => [
      count === 4 ? 'square' : 'triangle', parent, edge, !folded ? 0 : count === 4 || sides[parent] === 4 ? FOLD.snubSquare : FOLD.snubTriangle
    ])
  ]);
};

/** A small polygon with decagons on two of its edges, beside each other and almost folded until they touch. */
const decagons = (name: string, base: ShapeType, edge: number, angle: number, y: number) => {
  const pieces: Piece[] = [[base], ['ngon-10', 0, 0, angle - ALMOST], ['ngon-10', 0, edge, angle - ALMOST]];
  const [, first, second] = Object.values(createNet(name, pieces).faces).map(face => face.transform);
  return createNet(name, pieces, 0, y, -Math.atan2(second.y - first.y, second.x - first.x));
};

export const NETS = {
  twoSquares: () => createNet('two', [['square'], ['square', 0, 1]]),
  foldedCube: () => createNet('cube', [['square'], ['square', 0, 0, 90], ['square', 0, 1, 90], ['square', 0, 2, 90], ['square', 0, 3, 90], ['square', 3, 2, 90]]),
  bowls: () => joinNets(createNet('left', bowl(FOLD.dodecahedron), -180), createNet('right', bowl(FOLD.dodecahedron), 180)),
  /** The same net twice, one of them mirrored and turned. */
  hooks: () => joinNets(
    createNet('left', [['square'], ['square', 0, 0], ['square', 1, 2], ['triangle', 2, 1]], -150, 0, 0.4),
    createNet('right', [['square'], ['square', 0, 0], ['square', 1, 2], ['triangle', 2, 3]], 150, 0, Math.PI / 2)
  ),
  corner: () => createCorner(false),
  /** Only the hinges between the arms are still flat. */
  armedTetrahedron: () => createArmedTetrahedron(0),
  pairs: () => joinNets(createPair('upper', 'pentagon', 'ngon-7', -90), createPair('lower', 'hexagon', 'hexagon', 90)),
  /** With the pentagon the decagons share an edge when they meet, with the heptagon they miss it by a sixtieth of its length. */
  decagons: () => joinNets(decagons('seven', 'ngon-7', 3, 107.4, -130), decagons('five', 'pentagon', 2, 96.1, 130)),
  star: () => createStar(null),
  spikedTetrahedron: () => createSpikedTetrahedron(false),
  greatDodecahedron: () => createGreatDodecahedron(0),
  antiprism: () => createAntiprism(),
  snubCube: () => createSnubCube(false),
  pacman: () => createPacman(false),
  iconTriangles: () => joinNets(...getIconTriangles().map((triangle, k) => createNet(`triangle${k}`, [[triangle]], 0, 90 * (k - 1)))),
  icon: () => createIcon()
};

/** Whether the two nets of the canvas lie alike, each around its own middle. */
export const areAlike = (net: PolyNet) => {
  const shapes = getAllComponents(net, getConnectedComponent).map(ids => {
    const places = [...ids].map(id => point(net.faces[id].transform.x, net.faces[id].transform.y, net.faces[id].def.vertices.length));
    const middle = average(places);
    return places.map(p => sub3(p, middle));
  });
  return shapes.length === 2 && shapes[0].length === shapes[1].length && shapes[0].every(p => shapes[1].some(other => distance3(p, other) < TOLERANCE));
};

/** The triangle that the step with the shape builder asks for. */
export const SLANTED_TRIANGLE = [1, SLANTED, SLANTED] as const;

/** The places of vertices in the folded body. */
function getPlacesIn3D(net: PolyNet, corners: [faceId: string, vertex: number][]): Point3D[] | null {
  const root = corners[0][0];
  if (!net.faces[root]) return null;
  const { matrices } = compute3DLayout(net, root);
  if (corners.some(([id]) => !matrices[id])) return null;
  return corners.map(([id, vertex]) => {
    const { x, y } = net.faces[id].def.vertices[vertex];
    return applyMatrix4(point(x, y, 0), matrices[id]);
  });
}

/** Whether two polygons without a common hinge have been folded until corners of them meet. */
export const haveMet = (net: PolyNet, a: string, b: string) => {
  if (!net.faces[a] || !net.faces[b]) return false;
  const cornersOf = (id: string) => net.faces[id].def.vertices.map((_, vertex): [string, number] => [id, vertex]);
  const places = getPlacesIn3D(net, [...cornersOf(a), ...cornersOf(b)]);
  const count = net.faces[a].def.vertices.length;
  return !!places && places.slice(0, count).some(p => places.slice(count).some(other => distance3(p, other) < TOLERANCE));
};

/** Whether two vertices of the start net have been brought together. */
export const areTogether = (net: PolyNet, a: [string, number], b: [string, number]) => {
  const places = getPlacesIn3D(net, [a, b]);
  return !!places && distance3(places[0], places[1]) < TOLERANCE;
};
