// The chain of the step about the pivot: four rings, every second one turned, that meet only where they are too thin to see.
import { PolyNet } from '../types';
import { createNet, createSourceFromMesh, NetSource } from './meshToNet';
import { prepareMesh } from './meshPrepare';

// ---- Parameters ----
const RINGS = ['#60a5fa', '#4ade80', '#facc15', '#a78bfa']; // colors
const RADIUS = 75;     // an ordinary edge is 60 long
const THICKNESS = 26;
const THIN = 0.3;      // width of the rings where they meet, and the edge of the squares there
const EXTRA_COLOR = '#ef4444'; // of the squares to be deleted, two opposite ones wherever two rings meet

/** Which of the common edges stay joined, in groups of four. Found with the unfolding search: every ring is one net. */
const JOINED = '8b9dd49f651e9a72d657467bb1ea75bccb8bec738ae74fccf326cbb31f14eea60';

const SIDE_FACE = 'chain-55';

export function createChainSource(): NetSource {
  const points: number[][] = [];
  const polygons: number[][] = [];
  const colors: string[] = [];
  const add = (color: string, ...corners: number[][]) => {
    polygons.push(corners.map(corner => points.push(corner) - 1));
    colors.push(color);
  };
  const pitch = 2 * RADIUS + THIN;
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
      if (!isNeck) add(color, at(a.outer, -a.height), at(b.outer, -b.height), at(b.outer, b.height), at(a.outer, a.height));
      add(color, at(a.inner, -a.height), at(b.inner, -b.height), at(b.inner, b.height), at(a.inner, a.height));
      [-1, 1].forEach(side => add(color, at(a.inner, side * a.height), at(b.inner, side * b.height), at(b.outer, side * b.height), at(a.outer, side * a.height)));
    });
    if (isLast) return;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(corner => corner.map(sign => sign * THIN / 2));
    corners.forEach((a, side) => {
      const b = corners[(side + 1) % 4];
      const x = ring * pitch + RADIUS;
      add(side % 2 === ring % 2 ? EXTRA_COLOR : color, [x, ...a], [x, ...b], [x + THIN, ...b], [x + THIN, ...a]);
    });
  });
  const source = createSourceFromMesh(prepareMesh({ points, polygons, colors, native: true }, false));
  // An extra square hangs on one edge only, so that nothing falls apart without it.
  const isHung = new Set<number>();
  const joins = source.joins.filter(({ faceA, faceB }) => {
    const extra = [faceA, faceB].find(face => source.definitions[face].color === EXTRA_COLOR);
    if (extra === undefined) return true;
    if (isHung.has(extra)) return false;
    isHung.add(extra);
    return true;
  });
  return { ...source, joins, ids: source.ids.map((_, index) => `chain-${index}`) };
}

export function createChain(): PolyNet {
  const joined = Uint8Array.from([...JOINED].flatMap(digit => [8, 4, 2, 1].map(bit => (parseInt(digit, 16) & bit ? 1 : 0))));
  const net = createNet(createChainSource(), { netCount: RINGS.length, joined });
  // The 3D view looks at the first face from the front, so this one shows the chain from the side.
  const first = net.faces[SIDE_FACE];
  return { ...net, faces: { [first.id]: first, ...net.faces } };
}

/** Whether all the small squares are gone, and nothing else. */
export const areExtrasDeleted = (net: PolyNet, start: PolyNet) =>
  Object.values(start.faces).every(face => !net.faces[face.id] === (face.def.color === EXTRA_COLOR));
