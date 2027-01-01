// An irregular stone with twelve faces. Every hinge has another angle, so only the automatic magnet folds it without much work.
import { Point3D, PolyNet } from '../types';
import { cross3, dot3, normalize3, scale3, sub3 } from './math';
import { createNet, createSourceFromMesh } from './meshToNet';
import { prepareMesh } from './meshPrepare';

// ---- Parameters ----
const EDGE = 60;
/** The planes n·p = 1 of the faces. */
const PLANES: Point3D[] = [
  [0.27, -0.26, -0.32], [0.25, 0.17, -0.41], [0.06, -0.03, 0.46], [0.43, -0.15, 0.1], [0.33, 0.23, 0.17], [-0.44, 0.14, -0.24],
  [0.12, -0.5, 0.19], [-0.33, -0.31, 0.19], [-0.05, 0.36, -0.21], [-0.3, 0.11, 0.25], [-0.02, 0.49, 0.22], [-0.24, -0.33, -0.36]
].map(([x, y, z]) => ({ x, y, z }));
/** The hinges of its net, found with the search of compact.ts. */
const JOINED = '010100000110000000111111100000';

/** The point that three planes have in common, or null if they have none. */
function meet(a: Point3D, b: Point3D, c: Point3D): Point3D | null {
  const volume = dot3(a, cross3(b, c));
  if (Math.abs(volume) < 1e-9) return null;
  const [p, q, r] = [cross3(b, c), cross3(c, a), cross3(a, b)];
  return scale3({ x: p.x + q.x + r.x, y: p.y + q.y + r.y, z: p.z + q.z + r.z }, 1 / volume);
}

export function createStoneSource() {
  const corners: Point3D[] = [];
  PLANES.forEach((a, i) => PLANES.slice(0, i).forEach((b, j) => PLANES.slice(0, j).forEach(c => {
    const p = meet(a, b, c);
    if (p && PLANES.every(plane => dot3(plane, p) < 1 + 1e-9)) corners.push(p);
  })));
  const polygons = PLANES.map(plane => {
    const members = corners.flatMap((p, index) => (dot3(plane, p) > 1 - 1e-9 ? [index] : []));
    const middle = scale3(plane, 1 / dot3(plane, plane));
    const right = normalize3(sub3(corners[members[0]], middle));
    const up = cross3(normalize3(plane), right);
    const turn = (index: number) => Math.atan2(dot3(sub3(corners[index], middle), up), dot3(sub3(corners[index], middle), right));
    return members.sort((p, q) => turn(p) - turn(q));
  });
  const points = corners.map(p => [EDGE * p.x, EDGE * p.y, EDGE * p.z]);
  const source = createSourceFromMesh(prepareMesh({ points, polygons, colors: polygons.map(() => undefined), native: true }, false));
  return { ...source, ids: source.ids.map((_, index) => `stone-${index}`) };
}

export function createStone(folded: boolean): PolyNet {
  const net = createNet(createStoneSource(), { netCount: 1, joined: Uint8Array.from([...JOINED], Number) });
  return folded ? net : { ...net, connections: net.connections.map(conn => ({ ...conn, foldAngle: 0 })) };
}
