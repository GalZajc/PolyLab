// Magnets on hinges in rings of faces. Such a hinge cannot turn alone, so the hinges that are entangled with it follow,
// and among all ways to do that the one is taken that changes the net least.
import { Connection, MagnetEdge, MagnetPair, MagnetVertex, PolyNet } from '../types';
import { getRings } from './cuts';
import type { EqualAnglePreview } from './equalAngles';
import { FOLDED_BACK, FOLD_TIME, FoldSystem, getFlatLayout, Meeting, remove, SAME_FREE_SHAPE, toDegrees, Vector, wrap } from './foldSystem';
import { t } from './i18n';
import {
  applyMatrix4, build3DCoincidenceGraph, createHingeFinder, edgesHaveMatchingLength, faceEdgeRefKey,
  getConnectionForFaceEdge, getPolygonSignedArea, MagnetGuideCandidate3D, MagnetGuidePreview3D
} from './math';

// ---- Parameters ----
const LENGTH_TOLERANCE = 1e-3;  // an ordinary edge is 60 long
const MEET_TOLERANCE = 1e-5;    // of an ordinary edge
const FIRST_TIME = 1200;        // ms, for finding a first shape
const OTHERS_TIME = 250;        // ms, for finding other shapes
const SETTLED = 40;             // the search ends when this many attempts find nothing new
const MAX_CANDIDATES = 6;
const FIRST_FOLD = 0.4;         // radians, how far the first attempts are from the present shape
const FREE_STEP = 0.05;         // radians by which an angle must be able to move to count as free
const FREE_ENOUGH = 8;          // the search ends after this many shapes that all leave equal angles free

type Pick = MagnetEdge | MagnetVertex;
type Pair = [Pick, Pick];

interface Shape {
  angles: Vector;
  /** How many of the equal angles could still turn. */
  free: number;
}

const isEdge = (pick: Pick): pick is MagnetEdge => 'edgeIndex' in pick;

export const isInRing = (net: PolyNet, hingeIds: string[]) => { const rings = getRings(net); return hingeIds.some(id => rings.has(id)); };

/** Picks of other faces at the same place in 3D, the given one first. */
function getSamePicks(graph: ReturnType<typeof build3DCoincidenceGraph>, pick: Pick): Pick[] {
  const others = isEdge(pick)
    ? graph.edgeGroupsByRefKey[faceEdgeRefKey(pick.faceId, pick.edgeIndex)]
    : Object.values(graph.vertexGroupsById).find(({ members }) => members.some(({ faceId, vertexIndex }) => faceId === pick.faceId && vertexIndex === pick.vertexIndex))?.members;
  return [pick, ...(others ?? []).filter(({ faceId }) => faceId !== pick.faceId)];
}

/** Corners of both picks that have to meet, one of the first beside one of the second. */
function getCorners(net: PolyNet, [first, second]: Pair): [number, number][] {
  if (!isEdge(first) || !isEdge(second)) return [[(first as MagnetVertex).vertexIndex, (second as MagnetVertex).vertexIndex]];
  const [a, b] = [first, second].map(({ faceId }) => net.faces[faceId].def.vertices);
  const [startA, endA, startB, endB] = [first.edgeIndex, (first.edgeIndex + 1) % a.length, second.edgeIndex, (second.edgeIndex + 1) % b.length];
  // Glued edges of two polygons that run the same way round run against each other.
  return getPolygonSignedArea(a) * getPolygonSignedArea(b) > 0 ? [[startA, endB], [endA, startB]] : [[startA, startB], [endA, endB]];
}

class MagnetFold extends FoldSystem {
  /** Hinges that a pair needs but that stay as they are. */
  private readonly held: boolean[];
  private readonly groups: number[][];

  /** `moving` are the hinges the magnet turns. If `groups` are given, all hinges of a group turn by one angle. */
  static create(net: PolyNet, moving: string[], pairs: Pair[], groups: string[][] = []): MagnetFold | string {
    const rings = getRings(net);
    const free = new Set(moving.flatMap(id => [id, ...(rings.get(id) ?? [])]));
    const root = net.connections.find(({ id }) => id === moving[0])!.faceAId;
    const flat = getFlatLayout(net, root);
    const used = new Set(free);
    const meetings: Meeting[] = [];
    let graph: ReturnType<typeof build3DCoincidenceGraph> | null = null;
    for (const pair of pairs) {
      const body = isEdge(pair[0]) ? 'both edges of a pair must be on the same body.' : 'both vertices of a pair must be on the same body.';
      if (pair.some(({ faceId }) => !flat[faceId])) return t(body);
      const getPath = ([first, second]: Pair) => createHingeFinder(net, first.faceId)(second.faceId)!;
      const canMove = (picks: Pair) => getPath(picks).some(({ connection }) => free.has(connection.id));
      // Several faces can meet at one place, and the click may have taken one that moves together with the other pick.
      let picks = pair;
      if (!canMove(pair)) {
        graph ??= build3DCoincidenceGraph(net, root);
        const [first, second] = pair.map(pick => getSamePicks(graph!, pick));
        const other = first.flatMap(a => second.map((b): Pair => [a, b])).find(canMove);
        if (!other) return t(isEdge(pair[0]) ? 'no marked hinge lies between the two edges of a pair.' : 'no marked hinge lies between the two vertices of a pair.');
        picks = other;
      }
      const [first, second] = picks;
      const [a, b] = [first, second].map(({ faceId }) => net.faces[faceId].def.vertices);
      if (isEdge(first) && isEdge(second) && !edgesHaveMatchingLength(a, first.edgeIndex, b, second.edgeIndex, LENGTH_TOLERANCE)) return t('the two edges of a pair must be equally long.');
      const path = getPath(picks);
      path.forEach(({ connection }) => used.add(connection.id));
      meetings.push({
        path: path.map(({ connection, parentEdge }) => ({ conn: connection, fromFace: parentEdge.faceId })),
        points: getCorners(net, picks).map(([atA, atB]) => ({ from: applyMatrix4({ ...b[atB], z: 0 }, flat[second.faceId]), to: applyMatrix4({ ...a[atA], z: 0 }, flat[first.faceId]) }))
      });
    }
    return new MagnetFold(net, [...used], flat, meetings, free, groups);
  }

  private constructor(net: PolyNet, hinges: string[], flat: Record<string, number[]>, meetings: Meeting[], free: Set<string>, groups: string[][]) {
    super(net, hinges, flat, meetings, groups.flatMap(group => group.slice(1).map((id, k): [string, string] => [group[k], id])));
    this.held = hinges.map(id => !free.has(id));
    this.groups = groups.map(group => group.map(id => hinges.indexOf(id)));
  }

  /** Whether everything is where it should be already. */
  isDone() {
    return this.evaluate(this.start, new Float64Array(this.rows)) < MEET_TOLERANCE;
  }

  /** In how many ways the equal angles can move on from a shape. */
  private countFree(angles: Vector): number {
    const changes = this.getFreeChanges(angles, this.held);
    const rests: Vector[] = [];
    this.groups.forEach(([hinge]) => {
      const move = new Float64Array(angles.length);
      changes.forEach(change => change.forEach((value, k) => { move[k] += change[hinge] * value; }));
      if (move[hinge] < 1e-6) return;
      const step = FREE_STEP / Math.max(...move.map(Math.abs));
      // Where rings lie flat, more seems to be free than really is.
      const goes = [1, -1].some(side => {
        const goal = angles.map((angle, k) => angle + side * step * move[k]);
        const next = this.close(goal, this.held);
        return next && next.every((angle, k) => Math.abs(angle - goal[k]) < FREE_STEP / 4);
      });
      if (!goes) return;
      const part = Float64Array.from(this.groups, ([other]) => move[other]);
      rests.forEach(rest => remove(part, rest));
      const length = Math.hypot(...part);
      if (length > 1e-6) rests.push(part.map(value => value / length));
    });
    return rests.length;
  }

  /** Different shapes in which everything meets, the one nearest to the present shape first. */
  solve(): Shape[] {
    const { held, start, groups, hinges } = this;
    const begin = performance.now();
    const shapes: Shape[] = [];
    let lastNew = 0;
    const grouped = held.map((isHeld, k) => isHeld || groups.some(group => group.includes(k)));
    const add = (angles: Vector | null, attempt: number) => {
      if (!angles) return;
      const free = groups.length > 0 ? this.countFree(angles) : 0;
      const holds = groups.length > 0 && free === 0 ? grouped : held; // the equal angles are found, the rest changes as little as possible
      const shape = this.tidy(this.relax(angles, holds, performance.now() + FOLD_TIME), holds).map(wrap);
      if (shape.some((angle, k) => !held[k] && Math.abs(angle) > Math.PI - FOLDED_BACK)) return; // one face would lie on another
      if (shapes.some(other => other.angles.every((angle, k) => Math.abs(wrap(angle - shape[k])) < SAME_FREE_SHAPE))) return;
      shapes.push({ angles: shape, free });
      lastNew = attempt;
    };
    const known = [start];
    const descent = this.descend(start, held, known);
    for (let n = 1; shapes.length < MAX_CANDIDATES; n += 1) {
      const isFound = shapes.some(({ free }) => free === 0);
      if (performance.now() - begin > (isFound ? OTHERS_TIME : FIRST_TIME) || (isFound && n - lastNew > SETTLED)) break;
      if (!isFound && shapes.length >= FREE_ENOUGH) break;
      // Equal angles start anywhere, everything else near the present shape.
      const isNear = n % 3 > 0;
      const size = isNear ? FIRST_FOLD * (1 + n / 10) : 0;
      const from = start.map((angle, k) => (held[k] ? angle : angle + (2 * this.random() - 1) * size));
      groups.forEach(group => { const angle = (2 * this.random() - 1) * Math.PI; group.forEach(k => { from[k] = angle; }); });
      add(isNear || groups.length > 0 ? this.close(from, held) : descent.next().value, n);
    }
    // Two mirror images change a flat net equally much. The other magnets fold it to the same side.
    const side = Math.sign(start.reduce((sum, angle) => sum + Math.sign(angle), 0)) || -1;
    const rated = shapes.map(shape => ({ shape, distance: Math.sqrt(this.getDistance(shape.angles)), sum: shape.angles.reduce((sum, angle, k) => sum + angle - (held[k] ? start[k] : 0), 0) }));
    rated.sort((a, b) => (Math.abs(a.distance - b.distance) > 1e-3 ? a.distance - b.distance : side * (b.sum - a.sum)));
    return rated.map(({ shape }) => shape);
  }

  getUpdates(angles: Vector, net: PolyNet): { connId: string; delta: number }[] {
    const indexOf = new Map(this.hinges.map((id, index) => [id, index]));
    return net.connections.flatMap(({ id, foldAngle }) => {
      const index = indexOf.get(id);
      if (index === undefined || this.held[index]) return [];
      const delta = angles[index] * toDegrees - (foldAngle || 0);
      return Math.abs(delta) < 1e-9 ? [] : [{ connId: id, delta }];
    });
  }

  getGroupAngles(angles: Vector): number[] {
    return this.groups.map(([hinge]) => angles[hinge] * toDegrees);
  }
}

/**
 * What a magnet does if its hinges are in rings of faces, or null if they are not. `hinges` are those the user picked;
 * for the plain magnet, which finds them itself, those of `usual` are taken, its result without any regard to rings.
 */
function createRingMagnetPreview(net: PolyNet, hinges: Connection[] | null, pair: Pair, usual: MagnetGuidePreview3D | null): MagnetGuidePreview3D | null {
  const [first, second] = pair;
  if (!net.faces[first.faceId] || !net.faces[second.faceId]) return null;
  let moving: string[];
  let others: MagnetGuideCandidate3D[] = []; // these leave all rings alone
  if (hinges) {
    moving = hinges.map(({ id }) => id);
  } else {
    const idsOf = ({ updates }: MagnetGuideCandidate3D) => updates.map(({ connId }) => connId);
    others = usual?.candidates.filter(candidate => !isInRing(net, idsOf(candidate))) ?? [];
    moving = [...new Set((usual?.candidates ?? []).filter(candidate => !others.includes(candidate)).flatMap(idsOf))];
    if (!usual || usual.candidates.length === 0) moving = createHingeFinder(net, first.faceId)(second.faceId)?.map(({ connection }) => connection.id) ?? [];
  }
  if (!isInRing(net, moving)) return null;

  const fail = (error: string) => (others.length > 0 ? { ...usual!, candidates: others } : { circles: [], candidates: [], error, isRing: true });
  const fold = MagnetFold.create(net, moving, [pair]);
  if (typeof fold === 'string') return fail(fold);
  if (fold.isDone()) return fail(t('the picks already meet.'));
  const candidates = fold.solve().map(({ angles }): MagnetGuideCandidate3D => ({ updates: fold.getUpdates(angles, net), points: [] }));
  if (candidates.length === 0) return fail(t('the rings of faces do not let the picks meet.'));
  return { circles: [], candidates: [...others, ...candidates], isRing: true };
}

let last: { net: PolyNet; key: string; preview: MagnetGuidePreview3D | null } | null = null;

/** The same as `createRingMagnetPreview`, which is asked again when the result is applied. */
export function getRingMagnetPreview(...args: Parameters<typeof createRingMagnetPreview>): MagnetGuidePreview3D | null {
  const [net, hinges, pair] = args;
  const key = JSON.stringify([hinges?.map(({ id }) => id), pair]);
  if (last?.net !== net || last.key !== key) last = { net, key, preview: createRingMagnetPreview(...args) };
  return last.preview;
}

/** The magnet for equal angles, if one of its hinges is in a ring of faces. */
export function getEqualAnglePreviewInRings(net: PolyNet, groups: Connection[][], pairs: MagnetPair[]): EqualAnglePreview {
  const ids = groups.map(group => group.map(({ id }) => id));
  const fold = MagnetFold.create(net, ids.flat(), pairs, ids);
  const fail = (error: string): EqualAnglePreview => ({ candidates: [], error });
  if (typeof fold === 'string') return fail(fold);
  const shapes = fold.solve();
  if (shapes.length === 0) return fail(t('no equal angles bring the picks together.'));
  const fixed = shapes.filter(({ free }) => free === 0);
  if (fixed.length === 0) {
    const free = Math.min(...shapes.map(shape => shape.free));
    return fail(t(free === 1 ? 'one angle is still free, so pick another pair.' : '{n} angles are still free, so pick another pair.', { n: free }));
  }
  const candidates = fixed.map(({ angles }) => ({ updates: fold.getUpdates(angles, net), angles: fold.getGroupAngles(angles) })).filter(({ updates }) => updates.some(({ delta }) => Math.abs(delta) > 1e-2));
  return candidates.length > 0 ? { candidates } : fail(t('the picks already meet.'));
}

export const getHinges = (net: PolyNet, edges: MagnetEdge[]) => edges.flatMap(({ faceId, edgeIndex }) => getConnectionForFaceEdge(net, faceId, edgeIndex) ?? []);
