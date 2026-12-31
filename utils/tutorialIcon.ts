// The body of the program icon: a truncated icosidodecahedron with a spike on every face.
import { FaceDefinition, Point3D, PolyNet } from '../types';
import { createTriangleFaceDefinition, cross3, dot3, normalize3, scale3, sub3 } from './math';
import { createNet, createSourceFromMesh } from './meshToNet';
import { prepareMesh } from './meshPrepare';

// ---- Parameters ----
const EDGE = 60;     // length of an ordinary edge
const REACH = 7.7;   // of the tips from the middle, in ordinary edges
const SPIKES = [
  { sides: 10, color: '#22d3ee' },
  { sides: 6, color: '#ef4444' },
  { sides: 4, color: '#facc15' }
];
export const SPIKE_COUNT = 62;
/** The hinges of its nets, one bit each, found with the search of unfoldSearch.ts. */
const NET_COUNT = 5;
const JOINED = 'b73d4af57239d57b54f4b71d5b5f1cf750cad56ef5975f55389d5d5f53f4b9ede7d6ebadef9d7dba1dabd5eeb739fdf3e5f3df57be7e777bb7edd75ee77d79d7bd9e7eb';

const PHI = (1 + Math.sqrt(5)) / 2;
const point = (x: number, y: number, z: number): Point3D => ({ x, y, z });
/** All signs and all cyclic orders of the coordinates, without repeats. */
const spread = (...corners: [number, number, number][]) => {
  const signs = (value: number) => (value ? [value, -value] : [0]);
  return corners.flatMap(([a, b, c]) => signs(a).flatMap(x => signs(b).flatMap(y => signs(c).flatMap(z => [point(x, y, z), point(y, z, x), point(z, x, y)]))));
};

const CORNERS = spread([1 / PHI, 1 / PHI, 3 + PHI], [2 / PHI, PHI, 1 + 2 * PHI], [1 / PHI, PHI ** 2, 3 * PHI - 1], [2 * PHI - 1, 2, 2 + PHI], [PHI, 3, 2 * PHI])
  .map(p => scale3(p, 1 / (2 * PHI - 2)));
const AXES: Record<number, Point3D[]> = {
  10: spread([0, PHI, 1]),
  6: [...spread([0, 1 / PHI, PHI]), ...[1, -1].flatMap(x => [1, -1].flatMap(y => [1, -1].map(z => point(x, y, z))))],
  4: [...spread([1 / 2, PHI / 2, PHI ** 2 / 2]), ...[1, -1].flatMap(s => [point(s * PHI, 0, 0), point(0, s * PHI, 0), point(0, 0, s * PHI)])]
};

function createIconSource() {
  const points: number[][] = [];
  const polygons: number[][] = [];
  const colors: string[] = [];
  const addPoint = ({ x, y, z }: Point3D) => points.push([EDGE * x, EDGE * y, EDGE * z]) - 1;
  const corners = CORNERS.map(addPoint);
  SPIKES.forEach(({ sides, color }) => AXES[sides].forEach(axis => {
    const normal = normalize3(axis);
    const heights = CORNERS.map(p => dot3(p, normal));
    const highest = Math.max(...heights);
    const base = heights.flatMap((height, index) => (height > highest - 1e-6 ? [index] : []));
    const middle = scale3(normal, highest);
    const right = normalize3(sub3(CORNERS[base[0]], middle));
    const up = cross3(normal, right);
    const turn = (index: number) => Math.atan2(dot3(up, sub3(CORNERS[index], middle)), dot3(right, sub3(CORNERS[index], middle)));
    base.sort((a, b) => turn(a) - turn(b));
    const tip = addPoint(scale3(normal, REACH));
    base.forEach((corner, k) => {
      polygons.push([corners[corner], corners[base[(k + 1) % sides]], tip]);
      colors.push(color);
    });
  }));
  const source = createSourceFromMesh(prepareMesh({ points, polygons, colors, native: true }, false));
  return { ...source, ids: source.ids.map((_, index) => `icon-${index}`) };
}

const isTip = (length: number) => length > 1.5 * EDGE;
const getLength = ({ vertices }: FaceDefinition, edge: number) => {
  const [p, q] = [vertices[edge], vertices[(edge + 1) % vertices.length]];
  return Math.hypot(p.x - q.x, p.y - q.y);
};

/** Every spike is a net of its own. */
export function createIconSpikes(): PolyNet {
  const source = createIconSource();
  const root = new Map<number, number>();
  const find = (face: number): number => (root.has(face) ? find(root.get(face)!) : face);
  const joined = Uint8Array.from(source.joins, ({ faceA, edgeA, faceB }) => {
    if (!isTip(getLength(source.definitions[faceA], edgeA))) return 0;
    const [a, b] = [find(faceA), find(faceB)];
    if (a === b) return 0;
    root.set(a, b);
    return 1;
  });
  return createNet(source, { netCount: SPIKE_COUNT, joined });
}

/** The same body in a few nets that fit well on paper. */
export function createIcon(): PolyNet {
  const joined = Uint8Array.from([...JOINED].flatMap(digit => [8, 4, 2, 1].map(bit => (parseInt(digit, 16) & bit ? 1 : 0))));
  return createNet(createIconSource(), { netCount: NET_COUNT, joined });
}

/** The three triangles, with the sides and colors they need. */
export function getIconTriangles(): FaceDefinition[] {
  return SPIKES.map(({ sides, color }) => {
    const radius = 1 / (2 * Math.sin(Math.PI / sides));
    const height = REACH - Math.sqrt(dot3(CORNERS[0], CORNERS[0]) - radius ** 2);
    const side = Math.hypot(radius, height);
    return { ...createTriangleFaceDefinition(1, side, side)!, color };
  });
}
