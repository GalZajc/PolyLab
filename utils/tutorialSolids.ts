// The solids of the tutorial: their shape for the pictures, the nets the steps start with, and the check of what the user folded.
import { FaceDefinition, PlacedFace, Point3D, PolyNet, ShapeType } from '../types';
import {
  applyMatrix4, compute3DLayout, createTrapezoidFaceDefinition, createTriangleFaceDefinition, cross3, distance3, dot3, getAlignTransform, getAllComponents,
  getConnectedComponent, getShapeDefinition, length3, normalize3, scale3, sub3
} from './math';

// ---- Parameters ----
const EDGE = 60;             // length of an ordinary edge
const TOLERANCE = 0.03 * EDGE; // how far a vertex may be from its place
const SLANTED = 1.5;         // long edges of the tall pyramid, in ordinary edges
const STAR = { points: 7, side: 2 }; // the star pyramid: how many triangles, and their long edges
const HAT = { slant: 0.4, spike: 1.75 }; // spiked tetrahedron: height of the trapezoids between edges 2 and 1, and long edges of the spikes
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
  truncatedTetrahedron: signs.flatMap(a => signs.flatMap(b => cyclic(3 * a * b, a, b))).map(p => scale3(p, 1 / Math.sqrt(8)))
} satisfies Record<string, Point3D[]>;

/** These are not convex or have no simple coordinates, so they come from their folded nets. */
const FOLDED = {
  tubes: () => createTubes(),
  armedDodecahedron: () => createArmedDodecahedron(true),
  starPyramid: () => createStar(Math.PI * 3 / STAR.points),
  spikedTetrahedron: () => createSpikedTetrahedron(true),
  molecule: () => createMolecule(),
  snubCube: () => createSnubCube(true)
} satisfies Record<string, () => PolyNet>;

export type SolidName = keyof typeof VERTICES | keyof typeof FOLDED;

export interface Solid {
  vertices: Point3D[];
  faces: number[][]; // counterclockwise from outside
}

const average = (points: Point3D[]) => scale3(points.reduce((sum, p) => point(sum.x + p.x, sum.y + p.y, sum.z + p.z), point(0, 0, 0)), 1 / points.length);

/** The faces of a convex solid are the planes that have all vertices on one side. */
function createSolid(corners: Point3D[]): Solid {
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

const solids = new Map<SolidName, Solid>();
export const getSolid = (name: SolidName): Solid => {
  if (!solids.has(name)) solids.set(name, name in VERTICES ? createSolid(VERTICES[name as keyof typeof VERTICES]) : createSolidFromNet(FOLDED[name as keyof typeof FOLDED]()));
  return solids.get(name)!;
};

/** Points without those that lie at the place of an earlier one. */
const mergePoints = (points: Point3D[]) => points.reduce<Point3D[]>((kept, p) => (kept.some(other => distance3(p, other) < TOLERANCE) ? kept : [...kept, p]), []);

const getDistances = (points: Point3D[]) => points.flatMap((p, i) => points.slice(i + 1).map(other => distance3(p, other))).sort((a, b) => a - b);

const countSides = (faces: { length: number }[]) => faces.map(face => face.length).sort().join();

/** Whether one of the bodies is folded into this solid, wherever it lies and also mirrored. */
export function hasSolid(net: PolyNet, name: SolidName): boolean {
  const solid = getSolid(name);
  const goal = getDistances(solid.vertices.map(p => scale3(p, EDGE)));
  return getAllComponents(net, getConnectedComponent).some(ids => {
    if (ids.size !== solid.faces.length) return false;
    const faces = Object.fromEntries([...ids].map(id => [id, net.faces[id]]));
    if (countSides(Object.values(faces).map(face => face.def.vertices)) !== countSides(solid.faces)) return false;
    const placed = placeCorners({ faces, connections: net.connections.filter(conn => ids.has(conn.faceAId) && ids.has(conn.faceBId)) });
    const vertices = mergePoints(placed.flat());
    // Two faces in one place would leave a hole elsewhere.
    if (vertices.length !== solid.vertices.length || mergePoints(placed.map(average)).length !== solid.faces.length) return false;
    return getDistances(vertices).every((distance, index) => Math.abs(distance - goal[index]) < TOLERANCE);
  });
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
  icosahedron: toDegrees(Math.acos(Math.sqrt(5) / 3)),
  tetrahedron: toDegrees(Math.acos(-1 / 3)),
  tube: 120, // three squares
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

/** Four triangular tubes that meet like the faces of a tetrahedron. */
const createTubes = (x = 0, y = 0) => {
  const between = betweenArms(FOLD.tetrahedron);
  return createNet('tubes', [
    ['square'], ['square', 0, 1, FOLD.tube], ['square', 1, 2, FOLD.tube],
    ['square', 0, 0, between], ['square', 3, 1, FOLD.tube], ['square', 4, 2, FOLD.tube],
    ['square', 2, 1, between], ['square', 6, 1, FOLD.tube], ['square', 6, 3, FOLD.tube],
    ['square', 5, 1, between], ['square', 9, 1, FOLD.tube], ['square', 9, 3, FOLD.tube]
  ], x, y);
};
/** The outer edge of one square of every tube. */
const TUBE_ENDS: [string, number][] = [['tubes-0', 2], ['tubes-3', 2], ['tubes-6', 2], ['tubes-9', 2]];

/** An icosahedron from a row of ten triangles with one more on both sides of each. */
const icosahedronPieces = (angle = 0): Piece[] => [
  ...Array.from({ length: 10 }, (_, k): Piece => (k === 0 ? ['triangle'] : ['triangle', k - 1, k % 2 === 1 ? 1 : 2, angle])),
  ...Array.from({ length: 10 }, (_, k): Piece => ['triangle', k, k % 2 === 0 ? 2 : 1, angle])
];
/** Without its last triangle, folded. The opening is at edge 1 of number 9. */
const createOpenIcosahedron = (name: string, x = 0, y = 0) => createNet(name, icosahedronPieces(FOLD.icosahedron).slice(0, -1), x, y);

/** The four tubes with an icosahedron on each, linked. */
const createMolecule = () => {
  const net = joinNets(createTubes(), ...TUBE_ENDS.map((_, k) => createOpenIcosahedron(`ball${k}`, 0, 600 + 400 * k)));
  TUBE_ENDS.forEach((end, k) => link(net, end, [`ball${k}-9`, 1], FOLD.icosahedron - 90));
  return net;
};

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

/** A small polygon with decagons on two of its edges, almost folded until they touch. */
const decagons = (name: string, base: ShapeType, edge: number, angle: number, x: number) => createNet(name, [[base], ['ngon-10', 0, 0, angle - ALMOST], ['ngon-10', 0, edge, angle - ALMOST]], x);

export const NETS = {
  twoSquares: () => createNet('two', [['square'], ['square', 0, 1]]),
  foldedCube: () => createNet('cube', [['square'], ['square', 0, 0, 90], ['square', 0, 1, 90], ['square', 0, 2, 90], ['square', 0, 3, 90], ['square', 3, 2, 90]]),
  bowls: () => joinNets(createNet('left', bowl(FOLD.dodecahedron), -180), createNet('right', bowl(FOLD.dodecahedron), 180)),
  /** The same net twice, one of them mirrored and turned. */
  hooks: () => joinNets(
    createNet('left', [['square'], ['square', 0, 0], ['square', 1, 2], ['triangle', 2, 1]], -150, 0, 0.4),
    createNet('right', [['square'], ['square', 0, 0], ['square', 1, 2], ['triangle', 2, 3]], 150, 0, Math.PI / 2)
  ),
  corner: () => createNet('corner', [['hexagon'], ['pentagon', 0, 0], ['square', 0, 1]]),
  threeSquares: () => createNet('three', [['square'], ['square', 0, 0], ['square', 0, 2]]),
  /** With the pentagon the decagons share an edge when they meet, with the heptagon they miss it by a sixtieth of its length. */
  decagons: () => joinNets(decagons('seven', 'ngon-7', 3, 107.4, -290), decagons('five', 'pentagon', 2, 96.1, 290)),
  icosahedron: () => createNet('icosahedron', icosahedronPieces()),
  star: () => createStar(null),
  spikedTetrahedron: () => createSpikedTetrahedron(false),
  moleculeParts: () => joinNets(createTubes(-190), createOpenIcosahedron('ball', 190)),
  molecule: () => createMolecule(),
  snubCube: () => createSnubCube(false)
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

/** Whether two vertices of the start net have been brought together. */
export const areTogether = (net: PolyNet, a: [string, number], b: [string, number]) => {
  const places = getPlacesIn3D(net, [a, b]);
  return !!places && distance3(places[0], places[1]) < TOLERANCE;
};
