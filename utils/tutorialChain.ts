// The two steps about moving around: shapes held together by squares that are too small to see. In 2D a triangle and three squares,
// in 3D a chain of four rings, every second one turned, of which two neighbours always share one tiny cube.
import { FaceDefinition, PolyNet } from '../types';
import { createFlatNet, createNet, createSourceFromMesh, NetSource } from './meshToNet';
import { prepareMesh } from './meshPrepare';

// ---- Parameters ----
const RINGS = ['#60a5fa', '#4ade80', '#facc15', '#a78bfa']; // colors
const RADIUS = 75;     // an ordinary edge is 60 long
const THICKNESS = 26;
const THIN = 0.3;      // edge of the tiny squares, in 2D and in 3D
const TRIANGLE = { edge: 150, color: '#fbbf24' };
const SQUARE = { edge: 100, color: '#f87171' };
const TINY_COLOR = '#60a5fa'; // of the tiny squares in 2D

/** Which of the common edges stay joined, in groups of four. Found with the unfolding search: a ring that
 * meets two others is two nets, because its halves touch only at the tiny squares, the other two rings are one net each. */
const JOINED = 'ce94e4acacadd4d4e737cf52cf59d29c7e6f4b3d45c4e6f97a72c';

const NET_COUNT = 6;
const SIDE_FACE = 'chain-33';

const isTiny = ({ vertices }: FaceDefinition) => vertices.every((p, i) => {
  const q = vertices[(i + 1) % vertices.length];
  return Math.hypot(p.x - q.x, p.y - q.y) < 2 * THIN;
});

/** A triangle and three squares, each cut off a little at the corner where a tiny square joins them. */
export function createCutTriangle(): PolyNet {
  const points: number[][] = [];
  const polygons: number[][] = [];
  const colors: string[] = [];
  const add = (color: string, corners: number[][]) => {
    polygons.push(corners.map(corner => points.push(corner) - 1));
    colors.push(color);
  };
  const triangle: number[][] = [];
  const cut = TRIANGLE.edge / Math.sqrt(3) - THIN * Math.sqrt(3) / 2; // from the middle of the triangle to its cut corners
  for (let corner = 0; corner < 3; corner += 1) {
    const angle = (90 + 120 * corner) * Math.PI / 180;
    // Along the line through the corner, and across it
    const at = (along: number, across: number) => [along * Math.cos(angle) - across * Math.sin(angle), along * Math.sin(angle) + across * Math.cos(angle), 0];
    const half = THIN / 2;
    const tip = cut + half; // the corner of the square before it was cut
    const diagonal = SQUARE.edge * Math.SQRT2;
    triangle.push(at(cut, -half), at(cut, half));
    add(TINY_COLOR, [at(cut, -half), at(cut + THIN, -half), at(cut + THIN, half), at(cut, half)]);
    add(SQUARE.color, [at(cut + THIN, -half), at(tip + diagonal / 2, -diagonal / 2), at(tip + diagonal, 0), at(tip + diagonal / 2, diagonal / 2), at(cut + THIN, half)]);
  }
  add(TRIANGLE.color, triangle);
  return createFlatNet(prepareMesh({ points, polygons, colors, native: true }, false));
}

export function createChainSource(): NetSource {
  const points: number[][] = [];
  const polygons: number[][] = [];
  const colors: string[] = [];
  const add = (color: string, ...corners: number[][]) => {
    polygons.push(corners.map(corner => points.push(corner) - 1));
    colors.push(color);
  };
  const pitch = 2 * RADIUS - THIN; // the rings meet in a cube that belongs to both
  RINGS.forEach((color, ring) => {
    const place = (x: number, y: number, z: number) => [ring * pitch + x, ...(ring % 2 ? [z, y] : [y, z])];
    // Cross sections around the ring, each with its outer and inner point and its height
    const thick = (degrees: number) => {
      const [x, y] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
      return { outer: [RADIUS * x, RADIUS * y], inner: [(RADIUS - THICKNESS) * x, (RADIUS - THICKNESS) * y], height: THICKNESS };
    };
    const thin = (side: number) => [-1, 1].map(half => ({
      outer: [side * RADIUS, side * half * THIN / 2], inner: [side * (RADIUS - THIN), side * half * THIN / 2], height: THIN
    }));
    const isFirst = ring === 0;
    const isLast = ring === RINGS.length - 1;
    const sections = [...(isLast ? [thick(0)] : thin(1)), thick(60), thick(120), ...(isFirst ? [thick(180)] : thin(-1)), thick(240), thick(300)];
    sections.forEach((a, index) => {
      const b = sections[(index + 1) % sections.length];
      const at = ([x, y]: number[], height: number) => place(x, y, height / 2);
      const isNeck = a.height === THIN && b.height === THIN;
      // Of the common cube each ring has one square. The other four sides are the openings of the two rings.
      add(color, at(a.inner, -a.height), at(b.inner, -b.height), at(b.inner, b.height), at(a.inner, a.height));
      if (isNeck) return;
      add(color, at(a.outer, -a.height), at(b.outer, -b.height), at(b.outer, b.height), at(a.outer, a.height));
      [-1, 1].forEach(side => add(color, at(a.inner, side * a.height), at(b.inner, side * b.height), at(b.outer, side * b.height), at(a.outer, side * a.height)));
    });
  });
  const source = createSourceFromMesh(prepareMesh({ points, polygons, colors, native: true }, false));
  // A tiny square hangs on one edge of its own ring only, so that nothing falls apart without it.
  const isHung = new Set<number>();
  const joins = source.joins.filter(({ faceA, faceB }) => {
    const tiny = [faceA, faceB].find(face => isTiny(source.definitions[face]));
    if (tiny === undefined) return true;
    if (isHung.has(tiny) || source.definitions[faceA].color !== source.definitions[faceB].color) return false;
    isHung.add(tiny);
    return true;
  });
  return { ...source, joins, ids: source.ids.map((_, index) => `chain-${index}`) };
}

export function createChain(): PolyNet {
  const joined = Uint8Array.from([...JOINED].flatMap(digit => [8, 4, 2, 1].map(bit => (parseInt(digit, 16) & bit ? 1 : 0))));
  const net = createNet(createChainSource(), { netCount: NET_COUNT, joined });
  // The 3D view looks at the first face from the front, so this one shows the chain from the side.
  const first = net.faces[SIDE_FACE];
  return { ...net, faces: { [first.id]: first, ...net.faces } };
}

/** Whether all the tiny squares are gone, and nothing else. */
export const areTinyDeleted = (net: PolyNet, start: PolyNet) =>
  Object.values(start.faces).every(face => !net.faces[face.id] === isTiny(face.def));
