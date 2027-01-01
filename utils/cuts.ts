// Nets that touch themselves: where two edges lie on each other, they are either one hinge or a cut.
// A cut needs no data of its own: it is a place where two edges without a hinge lie on each other.
import { Connection, MagnetEdge, Point2D, PolyNet } from '../types';
import { applyMatrix4, compute3DLayout, createTransform2D, getConnectionForFaceEdge, getEdgeWorldPoints, getPlanarComponent, length3, normalize3, sub3, cross3, dot3, Mat4 } from './math';

const SAME_PLACE = 1e-2;    // largest distance between edges that lie on each other; an ordinary edge is 60 long
const SAME_ANGLE = 1e-2;    // degrees
const SHORTEST_CUT = 0.5;   // edges that share less of their length only meet at a corner

export interface EdgePair {
  a: MagnetEdge;
  b: MagnetEdge;
}

export type Segment2D = [Point2D, Point2D];

/** Two nets that are being glued where they touch along several edges, and the hinge chosen for each of those (null is a cut). */
export interface CutQuestion {
  before: PolyNet;
  /** Both nets at their places, not glued yet. */
  apart: PolyNet;
  pairs: EdgePair[];
  joints: (Connection | null)[];
  /** `apart` with the hinges. */
  net: PolyNet;
}

const createId = () => Math.random().toString(36).slice(2, 11);

export const getEdge = (net: PolyNet, { faceId, edgeIndex }: MagnetEdge): Segment2D => {
  const { def, transform } = net.faces[faceId];
  return getEdgeWorldPoints(def.vertices, createTransform2D(transform.x, transform.y, transform.rotation), edgeIndex);
};

const isNear = (p: Point2D, q: Point2D) => Math.hypot(p.x - q.x, p.y - q.y) < SAME_PLACE;

/** All pairs of whole edges along which the two sides of `joint` touch, the joint first. */
function getTouchingPairs(apart: PolyNet, joint: Connection): EdgePair[] {
  const freeEdges = (faceId: string) => [...getPlanarComponent(apart, faceId)].flatMap(id => (
    apart.faces[id].def.vertices.map((_, edgeIndex) => ({ faceId: id, edgeIndex }))
  )).filter(edge => !getConnectionForFaceEdge(apart, edge.faceId, edge.edgeIndex)).map(edge => ({ edge, ends: getEdge(apart, edge) }));
  const pairs: EdgePair[] = [{ a: { faceId: joint.faceAId, edgeIndex: joint.edgeAIndex }, b: { faceId: joint.faceBId, edgeIndex: joint.edgeBIndex } }];
  const isSame = (e: MagnetEdge, f: MagnetEdge) => e.faceId === f.faceId && e.edgeIndex === f.edgeIndex;
  const others = freeEdges(joint.faceBId);
  freeEdges(joint.faceAId).forEach(({ edge, ends: [p, q] }) => {
    if (pairs.some(({ a }) => isSame(a, edge))) return;
    const partner = others.find(other => isNear(p, other.ends[1]) && isNear(q, other.ends[0]) && !pairs.some(({ b }) => isSame(b, other.edge)));
    if (partner) pairs.push({ a: edge, b: partner.edge });
  });
  return pairs;
}

const withJoints = (question: Omit<CutQuestion, 'net'>): CutQuestion => ({
  ...question,
  net: { ...question.apart, connections: [...question.apart.connections, ...question.joints.filter(joint => joint !== null)] }
});

/**
 * Asked when the nets that `joint` glues touch along more edges than one. Nothing is cut at first, except where the
 * edges are apart in 3D because the nets are folded.
 */
export function askForCuts(before: PolyNet, apart: PolyNet, joint: Connection): CutQuestion | null {
  const pairs = getTouchingPairs(apart, joint);
  return pairs.length > 1 ? joinAll({ before, apart, pairs, joints: pairs.map((_, index) => (index === 0 ? joint : null)) }) : null;
}

const createJoint = ({ a, b }: EdgePair, foldAngle: number): Connection => ({ id: createId(), faceAId: a.faceId, edgeAIndex: a.edgeIndex, faceBId: b.faceId, edgeBIndex: b.edgeIndex, foldAngle });

/** Makes hinges of all pairs that meet in 3D with the one hinge there is. */
function joinAll(question: Omit<CutQuestion, 'net'>): CutQuestion {
  const { net } = withJoints(question);
  const { matrices } = compute3DLayout(net, question.pairs[0].a.faceId);
  return withJoints({ ...question, joints: question.pairs.map((pair, index) => {
    if (question.joints[index]) return question.joints[index];
    const angle = getClosingAngle(net, matrices, pair);
    return angle === null ? null : createJoint(pair, angle);
  }) });
}

/** The fold angle of a hinge between two edges that already meet in 3D, otherwise null. */
function getClosingAngle(net: PolyNet, matrices: Record<string, Mat4>, { a, b }: EdgePair): number | null {
  const [ma, mb] = [matrices[a.faceId], matrices[b.faceId]];
  if (!ma || !mb) return null;
  const [[startA, endA], [startB, endB]] = [[a, ma], [b, mb]].map(([edge, matrix]) => {
    const { faceId, edgeIndex } = edge as MagnetEdge;
    const { vertices } = net.faces[faceId].def;
    return [vertices[edgeIndex], vertices[(edgeIndex + 1) % vertices.length]].map(({ x, y }) => applyMatrix4({ x, y, z: 0 }, matrix as Mat4));
  });
  if (length3(sub3(startA, endB)) > SAME_PLACE || length3(sub3(endA, startB)) > SAME_PLACE) return null;
  const [normalA, normalB] = [ma, mb].map(m => ({ x: m[2], y: m[6], z: m[10] }));
  const angle = Math.atan2(dot3(cross3(normalA, normalB), normalize3(sub3(endA, startA))), dot3(normalA, normalB)) * 180 / Math.PI;
  return Math.abs(angle) < SAME_ANGLE ? 0 : angle;
}

/** Turns a cut into a hinge or back. One hinge always stays, because otherwise the nets would not be glued. */
export function toggleCut(question: CutQuestion, index: number): CutQuestion {
  const joints = [...question.joints];
  if (joints[index]) {
    if (joints.filter(Boolean).length === 1) return question;
    joints[index] = null;
    return withJoints({ ...question, joints });
  }
  const pair = question.pairs[index];
  const angle = getClosingAngle(question.net, compute3DLayout(question.net, pair.a.faceId).matrices, pair);
  if (angle !== null) {
    joints[index] = createJoint(pair, angle);
    return withJoints({ ...question, joints });
  }
  // Edges that are apart in 3D cannot both be hinges, so the clicked one replaces the others.
  return joinAll({ ...question, joints: joints.map((_, other) => (other === index ? createJoint(pair, 0) : null)) });
}

let ringsOf: { connections: Connection[]; rings: Map<string, string[]> } | null = null;

/**
 * Hinges in rings of faces, such as those around a point where nothing is cut. They cannot turn one by one.
 * Every such hinge is given with all hinges whose rings are entangled with its own.
 */
export function getRings(net: PolyNet): Map<string, string[]> {
  if (ringsOf?.connections === net.connections) return ringsOf.rings;
  // The parts of the net that hang together at more than one face (Tarjan's biconnected components, without recursion).
  const byFace = new Map<string, Connection[]>(Object.keys(net.faces).map(id => [id, []]));
  net.connections.forEach(conn => {
    if (!byFace.has(conn.faceAId) || !byFace.has(conn.faceBId)) return;
    byFace.get(conn.faceAId)!.push(conn);
    byFace.get(conn.faceBId)!.push(conn);
  });
  const rings = new Map<string, string[]>();
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const open: string[] = [];
  byFace.forEach((_, root) => {
    if (order.has(root)) return;
    const stack: { face: string; from: Connection | null; next: number }[] = [{ face: root, from: null, next: 0 }];
    order.set(root, order.size);
    low.set(root, order.get(root)!);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const conn = byFace.get(top.face)![top.next];
      top.next += 1;
      if (conn) {
        if (conn === top.from) continue;
        const face = conn.faceAId === top.face ? conn.faceBId : conn.faceAId;
        if (!order.has(face)) {
          open.push(conn.id);
          order.set(face, order.size);
          low.set(face, order.get(face)!);
          stack.push({ face, from: conn, next: 0 });
        } else if (order.get(face)! < order.get(top.face)!) {
          open.push(conn.id);
          low.set(top.face, Math.min(low.get(top.face)!, order.get(face)!));
        }
        continue;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (!parent) continue;
      low.set(parent.face, Math.min(low.get(parent.face)!, low.get(top.face)!));
      if (low.get(top.face)! < order.get(parent.face)!) continue;
      const part = open.splice(open.lastIndexOf(top.from!.id));
      if (part.length > 1) part.forEach(id => rings.set(id, part));
    }
  });
  ringsOf = { connections: net.connections, rings };
  return rings;
}

/** Whether the fold angles would tear the net at a ring of faces. */
export function isTorn(net: PolyNet): boolean {
  const rings = getRings(net);
  if (rings.size === 0) return false;
  const layouts: Record<string, Mat4>[] = [];
  return net.connections.some(conn => {
    if (!rings.has(conn.id)) return false;
    let matrices = layouts.find(layout => layout[conn.faceAId]);
    if (!matrices) layouts.push(matrices = compute3DLayout(net, conn.faceAId).matrices);
    const angle = getClosingAngle(net, matrices, { a: { faceId: conn.faceAId, edgeIndex: conn.edgeAIndex }, b: { faceId: conn.faceBId, edgeIndex: conn.edgeBIndex } });
    if (angle === null) return true;
    const difference = Math.abs(angle - (conn.foldAngle || 0)) % 360;
    return Math.min(difference, 360 - difference) > SAME_ANGLE;
  });
}

export interface Cut {
  ends: Segment2D;
  /** The two edges by their number, and which part of each is cut. */
  edges: { edge: number; from: number; to: number }[];
}

/** Where edges of different polygons lie on each other from opposite sides, also with only a part of their length. */
export function findCuts(edges: { polygon: number; ends: Segment2D }[]): Cut[] {
  const sorted = edges.map(({ polygon, ends: [p, q] }, edge) => ({
    edge, polygon, p, q, length: Math.hypot(q.x - p.x, q.y - p.y),
    minX: Math.min(p.x, q.x) - SAME_PLACE, maxX: Math.max(p.x, q.x), minY: Math.min(p.y, q.y) - SAME_PLACE, maxY: Math.max(p.y, q.y)
  })).sort((a, b) => a.minX - b.minX);
  const cuts: Cut[] = [];
  sorted.forEach((a, index) => {
    const [ux, uy] = [(a.q.x - a.p.x) / a.length, (a.q.y - a.p.y) / a.length];
    for (let i = index + 1; i < sorted.length && sorted[i].minX <= a.maxX; i += 1) {
      const b = sorted[i];
      if (b.minY > a.maxY || a.minY > b.maxY || a.polygon === b.polygon) continue;
      const [start, end] = [b.q, b.p].map(({ x, y }) => ({ along: (x - a.p.x) * ux + (y - a.p.y) * uy, aside: Math.abs((y - a.p.y) * ux - (x - a.p.x) * uy) }));
      if (start.aside > SAME_PLACE || end.aside > SAME_PLACE) continue;
      const [from, to] = [Math.max(0, start.along), Math.min(a.length, end.along)];
      if (to - from > Math.min(SHORTEST_CUT, a.length / 2, b.length / 2)) {
        cuts.push({
          ends: [{ x: a.p.x + ux * from, y: a.p.y + uy * from }, { x: a.p.x + ux * to, y: a.p.y + uy * to }],
          edges: [
            { edge: a.edge, from: from / a.length, to: to / a.length },
            { edge: b.edge, from: (end.along - to) / b.length, to: (end.along - from) / b.length }
          ]
        });
      }
    }
  });
  return cuts;
}

/** Edges that a hinge does not join on the canvas. */
const getUnhingedEdges = (net: PolyNet, faceIds: string[]): MagnetEdge[] => faceIds.flatMap(faceId => (
  net.faces[faceId].def.vertices.map((_, edgeIndex) => ({ faceId, edgeIndex }))
)).filter(edge => { const conn = getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex); return !conn || conn.separate; });

/** Which parts of the edges of every face are cuts, by the face and then by the edge. A cut is only dashed, so the full line of the edge is left out there. */
export type CutParts = Map<string, Map<number, [from: number, to: number][]>>;

/** All cuts of the given faces. `getEnds` says where an edge lies. */
export function getNetCuts(net: PolyNet, faceIds = Object.keys(net.faces), getEnds = (edge: MagnetEdge) => getEdge(net, edge)): { lines: Segment2D[]; parts: CutParts } {
  const polygonOf = new Map(faceIds.map((id, index) => [id, index]));
  const edges = getUnhingedEdges(net, faceIds);
  const cuts = findCuts(edges.map(edge => ({ polygon: polygonOf.get(edge.faceId)!, ends: getEnds(edge) })));
  const parts: CutParts = new Map();
  cuts.flatMap(cut => cut.edges).forEach(({ edge, from, to }) => {
    const { faceId, edgeIndex } = edges[edge];
    if (!parts.has(faceId)) parts.set(faceId, new Map());
    parts.get(faceId)!.set(edgeIndex, [...(parts.get(faceId)!.get(edgeIndex) ?? []), [from, to]]);
  });
  return { lines: cuts.map(({ ends }) => ends), parts };
}

/** The outline of a polygon without its cuts, as an SVG path. */
export function getOutlinePath(points: Point2D[], parts: Map<number, [number, number][]>): string {
  return points.map((p, k) => {
    const q = points[(k + 1) % points.length];
    const at = (share: number) => `${p.x + (q.x - p.x) * share} ${p.y + (q.y - p.y) * share}`;
    let path = '';
    let done = 0;
    [...(parts.get(k) ?? []).slice().sort(([a], [b]) => a - b), [1, 1]].forEach(([from, to]) => {
      if (from - done > 1e-3) path += `M${at(done)}L${at(from)}`;
      done = Math.max(done, to);
    });
    return path;
  }).join('');
}
