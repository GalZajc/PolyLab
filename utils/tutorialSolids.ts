// The solids of the tutorial: their shape for the pictures, the nets the steps start with, and the check of what the user folded.
import { FaceDefinition, PlacedFace, Point3D, PolyNet, ShapeType } from '../types';
import {
  applyMatrix4, compute3DLayout, createTriangleFaceDefinition, cross3, distance3, dot3, getAlignTransform, getAllComponents,
  getConnectedComponent, getShapeDefinition, length3, normalize3, scale3, sub3
} from './math';

// ---- Parameters ----
const EDGE = 60;             // length of an ordinary edge
const TOLERANCE = 0.03 * EDGE; // how far a vertex may be from its place
const SLANTED = 1.5;         // long edges of the tall pyramid, in ordinary edges

const PHI = (1 + Math.sqrt(5)) / 2;

const point = (x: number, y: number, z: number): Point3D => ({ x, y, z });
const signs = [1, -1];
const cyclic = (x: number, y: number, z: number) => [point(x, y, z), point(y, z, x), point(z, x, y)];
const pyramid = (height: number) => [...signs.flatMap(x => signs.map(y => point(x / 2, y / 2, 0))), point(0, 0, height)];

/** Vertices for edges of length 1. */
const VERTICES = {
  cube: signs.flatMap(x => signs.flatMap(y => signs.map(z => point(x / 2, y / 2, z / 2)))),
  tetrahedron: [point(1, 1, 1), ...cyclic(1, -1, -1)].map(p => scale3(p, 1 / Math.sqrt(8))),
  octahedron: signs.flatMap(s => cyclic(s, 0, 0)).map(p => scale3(p, 1 / Math.sqrt(2))),
  icosahedron: signs.flatMap(a => signs.flatMap(b => cyclic(0, a / 2, b * PHI / 2))),
  pyramid: pyramid(Math.SQRT1_2),
  tallPyramid: pyramid(Math.sqrt(SLANTED ** 2 - 0.5)),
  prism: [0, 1, 2].flatMap(k => signs.map(z => point(Math.cos(k * 2 * Math.PI / 3) / Math.sqrt(3), Math.sin(k * 2 * Math.PI / 3) / Math.sqrt(3), z / 2))),
  truncatedTetrahedron: signs.flatMap(a => signs.flatMap(b => cyclic(3 * a * b, a, b))).map(p => scale3(p, 1 / Math.sqrt(8))),
  cuboctahedron: signs.flatMap(a => signs.flatMap(b => cyclic(a, b, 0))).map(p => scale3(p, 1 / Math.sqrt(2)))
} satisfies Record<string, Point3D[]>;

export type SolidName = keyof typeof VERTICES;

export interface Solid {
  vertices: Point3D[];
  faces: number[][]; // counterclockwise from outside
}

const average = (points: Point3D[]) => scale3(points.reduce((sum, p) => point(sum.x + p.x, sum.y + p.y, sum.z + p.z), point(0, 0, 0)), 1 / points.length);

/** Every solid here is convex, so its faces are the planes that have all vertices on one side. */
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

const solids = new Map<SolidName, Solid>();
export const getSolid = (name: SolidName): Solid => {
  if (!solids.has(name)) solids.set(name, createSolid(VERTICES[name]));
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
    const { items } = compute3DLayout({ faces, connections: net.connections.filter(conn => ids.has(conn.faceAId) && ids.has(conn.faceBId)) });
    const placed = items.map(({ face, matrix }) => face.def.vertices.map(({ x, y }) => applyMatrix4(point(x, y, 0), matrix)));
    const vertices = mergePoints(placed.flat());
    // Two faces in one place would leave a hole elsewhere.
    if (vertices.length !== solid.vertices.length || mergePoints(placed.map(average)).length !== solid.faces.length) return false;
    return getDistances(vertices).every((distance, index) => Math.abs(distance - goal[index]) < TOLERANCE);
  });
}

// ---- Nets ----

/** A polygon, and for all but the first one the number of its parent, the edge of the parent, and the fold angle. */
type Piece = [shape: ShapeType | FaceDefinition, parent?: number, edge?: number, angle?: number];

/** A net from pieces, each attached with its first edge. The first one lies at the given place. */
export function createNet(name: string, pieces: Piece[], x = 0, y = 0, rotation = 0): PolyNet {
  const faces: PlacedFace[] = [];
  const net: PolyNet = { faces: {}, connections: [] };
  pieces.forEach(([shape, parent, edge = 0, angle = 0], index) => {
    const face: PlacedFace = {
      id: `${name}-${index}`,
      def: typeof shape === 'string' ? getShapeDefinition(shape) : shape,
      transform: { x, y, rotation },
      parentId: null,
      parentEdgeIndex: null,
      myEdgeIndex: null
    };
    if (parent !== undefined) {
      Object.assign(face, { transform: getAlignTransform(face, 0, faces[parent], edge), parentId: faces[parent].id, parentEdgeIndex: edge, myEdgeIndex: 0 });
      net.connections.push({ id: `${face.id}-hinge`, faceAId: faces[parent].id, edgeAIndex: edge, faceBId: face.id, edgeBIndex: 0, foldAngle: angle });
    }
    faces.push(face);
    net.faces[face.id] = face;
  });
  return net;
}

export const joinNets = (...nets: PolyNet[]): PolyNet => ({
  faces: Object.assign({}, ...nets.map(net => net.faces)),
  connections: nets.flatMap(net => net.connections)
});

/** Triangles in a row, folded by the same angle. */
const band = (count: number): Piece[] => Array.from({ length: count }, (_, k): Piece => (k === 0 ? ['triangle'] : ['triangle', k - 1, k % 2 === 1 ? 1 : 2]));
/** A triangle on the free side of a triangle in a row. */
const onBand = (k: number): Piece => ['triangle', k, k % 2 === 0 ? 2 : 1];
/** Four triangles around one vertex. */
const fan = (angle = 0): Piece[] => [['triangle'], ['triangle', 0, 1, angle], ['triangle', 1, 1, angle], ['triangle', 2, 1, angle]];

const OCTAHEDRON_FOLD = Math.acos(1 / 3) * 180 / Math.PI;

/** Two halves of an octahedron, flat or folded. */
export const createHalves = (folded: boolean) => joinNets(
  createNet('left', fan(folded ? OCTAHEDRON_FOLD : 0), -100, 0),
  createNet('right', fan(folded ? OCTAHEDRON_FOLD : 0), 100, 0)
);

/** The same halves, linked into an octahedron. */
export function createLinkedOctahedron(): PolyNet {
  const net = createHalves(true);
  net.connections.push({ id: 'link', faceAId: 'left-1', edgeAIndex: 2, faceBId: 'right-1', edgeBIndex: 2, foldAngle: OCTAHEDRON_FOLD, separate: true });
  return net;
}

export const NETS = {
  twoSquares: () => createNet('two', [['square'], ['square', 0, 1]]),
  cube: () => createNet('cube', [['square'], ['square', 0, 0], ['square', 0, 1], ['square', 0, 2], ['square', 0, 3], ['square', 3, 2]]),
  foldedCube: () => createNet('cube', [['square'], ['square', 0, 0, 90], ['square', 0, 1, 90], ['square', 0, 2, 90], ['square', 0, 3, 90], ['square', 3, 2, 90]]),
  twoFaces: () => joinNets(createNet('left', [['triangle']], -70, 0), createNet('right', [['square']], 70, 0)),
  tilted: () => createNet('tilted', [['square'], ['square', 0, 1], ['square', 1, 2], ['triangle', 2, 2]], 0, 0, 0.4),
  hook: () => createNet('hook', [['square'], ['square', 0, 0], ['square', 1, 2], ['square', 2, 1]]),
  fan: () => createNet('fan', fan()),
  octahedron: () => createNet('octahedron', [...band(6), onBand(2), onBand(3)]),
  corner: () => createNet('corner', [['square'], ['square', 0, 0], ['square', 0, 1]]),
  tetrahedron: () => createNet('tetrahedron', [['triangle'], ['triangle', 0, 0], ['triangle', 0, 1], ['triangle', 0, 2]]),
  openTube: () => createNet('tube', [['square'], ['square', 0, 0, 90], ['square', 1, 2, 90], ['square', 2, 2]]),
  tent: () => createNet('tent', [['square'], ['triangle', 0, 0], ['triangle', 0, 2]]),
  pyramid: () => createNet('pyramid', [['square'], ['triangle', 0, 0], ['triangle', 0, 1], ['triangle', 0, 2], ['triangle', 0, 3]]),
  threeSquares: () => createNet('three', [['square'], ['square', 0, 0], ['square', 0, 2]]),
  prism: () => createNet('prism', [['square'], ['square', 0, 0], ['square', 0, 2], ['triangle', 0, 1], ['triangle', 0, 3]]),
  icosahedron: () => createNet('icosahedron', [...band(10), ...Array.from({ length: 10 }, (_, k) => onBand(k))]),
  truncatedTetrahedron: () => createNet('truncated', [
    ['hexagon'], ['hexagon', 0, 0], ['hexagon', 0, 2], ['hexagon', 0, 4], ['triangle', 0, 1], ['triangle', 0, 3], ['triangle', 0, 5], ['triangle', 1, 3]
  ]),
  square: () => createNet('base', [['square']])
};

/** The triangle that the step with the shape builder asks for. */
export const SLANTED_TRIANGLE = [1, SLANTED, SLANTED] as const;

/** Whether it is on the canvas. */
export const hasSlantedTriangle = (net: PolyNet) => {
  const goal = createTriangleFaceDefinition(...SLANTED_TRIANGLE)!.vertices;
  const sides = (vertices: { x: number; y: number }[]) => vertices.map((p, i) => Math.hypot(p.x - vertices[(i + 1) % vertices.length].x, p.y - vertices[(i + 1) % vertices.length].y)).sort((a, b) => a - b);
  const wanted = sides(goal);
  return Object.values(net.faces).some(({ def }) => def.vertices.length === 3 && sides(def.vertices).every((side, i) => Math.abs(side - wanted[i]) < 1e-3 * EDGE));
};

/** The places of two vertices or edge middles in the folded body. */
export function getPlacesIn3D(net: PolyNet, corners: [faceId: string, vertex: number][]): Point3D[] | null {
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
