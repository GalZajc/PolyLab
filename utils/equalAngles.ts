// The magnet for hinges that turn by equal angles. Every group of hinges shares one unknown angle, and the angles are
// found from pairs of edges or vertices that have to meet.
import { MagnetEdge, MagnetPair, MagnetVertex, Point3D, PolyNet } from '../types';
import { t } from './i18n';
import {
  applyMatrix4, areFaceDefinitionsEquivalent, build3DCoincidenceGraph, compute3DLayout, createHingeFinder, edgesHaveMatchingLength, faceEdgeRefKey,
  getConnectedComponent, getConnectionForFaceEdge, getPolygonSignedArea, normalize3, sub3
} from './math';
import { getEqualAnglePreviewInRings, isInRing } from './ringMagnet';

// ---- Parameters ----
const MEET_TOLERANCE = 1e-3;        // picks this close have met; an edge is 60 long
const SAME_ANGLE = 1e-4;            // radians
const STARTS_PER_ANGLE = [180, 24]; // where the search starts, for one and for two unknown angles
const MANY_STARTS = 6000;           // for more of them
const SETTLED_STARTS = 200;         // the search ends when this many starts, and as many as before, find nothing new
const TIME_LIMIT = 700;             // ms
const FREE_ENOUGH = 25;             // the search ends after this many solutions that all leave something free
const MAX_STEPS = 60;
const STUCK = 0.02;                 // a start is given up when a step lowers the error by less than this part
const MAX_CANDIDATES = 12;
const FREE_STEP = 0.05;             // radians by which an angle must be able to move to count as free

/** What is picked so far: first the hinges, group by group, then the pairs. */
export interface EqualAnglePicks {
  groups: MagnetEdge[][]; // new hinges go to the last one
  picksPairs: boolean;
  pairs: MagnetPair[];
  waiting: MagnetEdge | MagnetVertex | null; // the first of a new pair
}

export interface EqualAnglePreview {
  candidates: { updates: { connId: string; delta: number }[]; angles: number[] }[]; // the best one first; one angle in degrees for each group
  error?: string; // why there is no candidate
}

export const NO_EQUAL_ANGLE_PICKS: EqualAnglePicks = { groups: [[]], picksPairs: false, pairs: [], waiting: null };

type Vector = [number, number, number];

interface Arm {
  hinges: { group: number; origin: Vector; axis: Vector; angle: number }[]; // from the root outwards, angles in radians
  points: Vector[];
}

/** Two arms of one body whose ends have to meet, point by point. */
type Closure = [Arm, Arm];

interface Solution {
  angles: number[];
  free: number; // how many angles can still move while the picks stay together
}

const toVector = ({ x, y, z }: Point3D): Vector => [x, y, z];
const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

// The axes of the hinges at their moved places: origin and direction, seven numbers with the group.
let moved = new Float64Array(7 * 64);

/** Moves an arm to the given angles. Writes its points and, for every hinge, how fast they move when it turns. This runs many thousand times. */
function moveArm({ hinges, points }: Arm, angles: number[], sign: number, residual: Float64Array, jacobian: Float64Array[], row: number) {
  if (moved.length < 7 * hinges.length) moved = new Float64Array(14 * hinges.length);
  let a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1;
  let tx = 0, ty = 0, tz = 0;
  for (let n = 0; n < hinges.length; n += 1) {
    const hinge = hinges[n];
    const ox = hinge.origin[0], oy = hinge.origin[1], oz = hinge.origin[2];
    const ux = hinge.axis[0], uy = hinge.axis[1], uz = hinge.axis[2];
    const k = 7 * n;
    moved[k] = hinge.group;
    moved[k + 1] = a * ox + b * oy + c * oz + tx;
    moved[k + 2] = d * ox + e * oy + f * oz + ty;
    moved[k + 3] = g * ox + h * oy + i * oz + tz;
    moved[k + 4] = a * ux + b * uy + c * uz;
    moved[k + 5] = d * ux + e * uy + f * uz;
    moved[k + 6] = g * ux + h * uy + i * uz;
    const turn = angles[hinge.group] - hinge.angle;
    const cos = Math.cos(turn), sin = Math.sin(turn), rest = 1 - cos;
    const q0 = cos + ux * ux * rest, q1 = ux * uy * rest - uz * sin, q2 = ux * uz * rest + uy * sin;
    const q3 = uy * ux * rest + uz * sin, q4 = cos + uy * uy * rest, q5 = uy * uz * rest - ux * sin;
    const q6 = uz * ux * rest - uy * sin, q7 = uz * uy * rest + ux * sin, q8 = cos + uz * uz * rest;
    const sx = ox - q0 * ox - q1 * oy - q2 * oz, sy = oy - q3 * ox - q4 * oy - q5 * oz, sz = oz - q6 * ox - q7 * oy - q8 * oz;
    tx += a * sx + b * sy + c * sz;
    ty += d * sx + e * sy + f * sz;
    tz += g * sx + h * sy + i * sz;
    const a1 = a * q0 + b * q3 + c * q6, b1 = a * q1 + b * q4 + c * q7, c1 = a * q2 + b * q5 + c * q8;
    const d1 = d * q0 + e * q3 + f * q6, e1 = d * q1 + e * q4 + f * q7, f1 = d * q2 + e * q5 + f * q8;
    const g1 = g * q0 + h * q3 + i * q6, h1 = g * q1 + h * q4 + i * q7, i1 = g * q2 + h * q5 + i * q8;
    a = a1; b = b1; c = c1; d = d1; e = e1; f = f1; g = g1; h = h1; i = i1;
  }
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const x = a * point[0] + b * point[1] + c * point[2] + tx;
    const y = d * point[0] + e * point[1] + f * point[2] + ty;
    const z = g * point[0] + h * point[1] + i * point[2] + tz;
    const at = row + 3 * index;
    residual[at] += sign * x;
    residual[at + 1] += sign * y;
    residual[at + 2] += sign * z;
    for (let k = 0; k < 7 * hinges.length; k += 7) {
      const column = jacobian[moved[k]];
      const rx = x - moved[k + 1], ry = y - moved[k + 2], rz = z - moved[k + 3];
      const ux = moved[k + 4], uy = moved[k + 5], uz = moved[k + 6];
      column[at] += sign * (uy * rz - uz * ry);
      column[at + 1] += sign * (uz * rx - ux * rz);
      column[at + 2] += sign * (ux * ry - uy * rx);
    }
  }
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  for (let k = 0; k < a.length; k += 1) sum += a[k] * b[k];
  return sum;
};

/** Solves a symmetric positive definite system, or returns null. */
function solveSymmetric(matrix: number[][], right: number[]): number[] | null {
  const n = right.length;
  const lower = matrix.map(line => [...line]);
  for (let j = 0; j < n; j += 1) {
    for (let k = 0; k <= j; k += 1) {
      let sum = lower[j][k];
      for (let m = 0; m < k; m += 1) sum -= lower[j][m] * lower[k][m];
      if (j === k) {
        if (!(sum > 0)) return null;
        lower[j][j] = Math.sqrt(sum);
      } else lower[j][k] = sum / lower[k][k];
    }
  }
  const x = [...right];
  for (let j = 0; j < n; j += 1) {
    for (let k = 0; k < j; k += 1) x[j] -= lower[j][k] * x[k];
    x[j] /= lower[j][j];
  }
  for (let j = n - 1; j >= 0; j -= 1) {
    for (let k = j + 1; k < n; k += 1) x[j] -= lower[k][j] * x[k];
    x[j] /= lower[j][j];
  }
  return x;
}

/** Eigenvalues and eigenvectors of a symmetric matrix (Jacobi). */
function getEigenvectors(matrix: number[][]): { value: number; vector: number[] }[] {
  const n = matrix.length;
  const m = matrix.map(line => [...line]);
  const vectors: number[][] = m.map((_, j) => m.map((__, k) => (j === k ? 1 : 0)));
  for (let sweep = 0; sweep < 30; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        off += Math.abs(m[p][q]);
        if (Math.abs(m[p][q]) < 1e-300) continue;
        const theta = 0.5 * Math.atan2(2 * m[p][q], m[q][q] - m[p][p]);
        const [c, s] = [Math.cos(theta), Math.sin(theta)];
        for (let k = 0; k < n; k += 1) [m[k][p], m[k][q]] = [c * m[k][p] - s * m[k][q], s * m[k][p] + c * m[k][q]];
        for (let k = 0; k < n; k += 1) [m[p][k], m[q][k]] = [c * m[p][k] - s * m[q][k], s * m[p][k] + c * m[q][k]];
        for (let k = 0; k < n; k += 1) [vectors[k][p], vectors[k][q]] = [c * vectors[k][p] - s * vectors[k][q], s * vectors[k][p] + c * vectors[k][q]];
      }
    }
    if (off < 1e-14 * Math.max(...m.map((line, k) => Math.abs(line[k])), 1e-300)) break;
  }
  return m.map((line, k) => ({ value: line[k], vector: vectors.map(row => row[k]) }));
}

class AngleSearch {
  private readonly rows: number;
  private readonly residual: Float64Array;
  private readonly jacobian: Float64Array[];

  constructor(private readonly closures: Closure[], private readonly count: number) {
    this.rows = closures.reduce((sum, [{ points }]) => sum + 3 * points.length, 0);
    this.residual = new Float64Array(this.rows);
    this.jacobian = Array.from({ length: count }, () => new Float64Array(this.rows));
  }

  /** Fills the residual and the Jacobian. Returns the sum of squares. */
  private evaluate(angles: number[]): number {
    this.residual.fill(0);
    this.jacobian.forEach(column => column.fill(0));
    let row = 0;
    for (const [first, second] of this.closures) {
      moveArm(first, angles, 1, this.residual, this.jacobian, row);
      moveArm(second, angles, -1, this.residual, this.jacobian, row);
      row += 3 * first.points.length;
    }
    return dot(this.residual, this.residual);
  }

  private getNormalMatrix = () => this.jacobian.map(a => this.jacobian.map(b => dot(a, b)));

  /** Levenberg-Marquardt from the given angles; null if the picks do not meet there. */
  converge(start: number[]): number[] | null {
    let angles = start;
    let error = this.evaluate(angles);
    let damping = 1e-3;
    const goal = MEET_TOLERANCE ** 2 * this.rows / 3;
    for (let step = 0; step < MAX_STEPS && error > 1e-24; step += 1) {
      const normal = this.getNormalMatrix();
      const slope = this.jacobian.map(column => -dot(column, this.residual));
      const scale = Math.max(...normal.map((line, k) => line[k]), 1e-12);
      let improved = false;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const change = solveSymmetric(normal.map((line, j) => line.map((value, k) => (j === k ? value + damping * scale : value))), slope);
        const next = change && angles.map((angle, k) => angle + Math.max(-1, Math.min(1, change[k])));
        const nextError = next ? this.evaluate(next) : Infinity;
        if (next && nextError < error) {
          improved = error - nextError > (nextError > goal ? STUCK : 1e-6) * error;
          angles = next;
          error = nextError;
          damping = Math.max(damping / 10, 1e-15);
          break;
        }
        damping *= 8;
      }
      if (!improved) break;
    }
    return error < goal ? angles.map(wrap) : null;
  }

  /** In how many directions the angles can move away from a solution without parting the picks. */
  countFree(angles: number[]): number {
    this.evaluate(angles);
    const parts = getEigenvectors(this.getNormalMatrix());
    const largest = Math.max(...parts.map(({ value }) => value));
    return parts.filter(({ value, vector }) => {
      if (value > 1e-7 * Math.max(largest, 1)) return false;
      // A double solution looks the same up to here, but it does not go on.
      return [1, -1].some(side => {
        const moved = this.converge(angles.map((angle, k) => angle + side * FREE_STEP * vector[k]));
        return moved !== null && Math.abs(dot(moved.map((angle, k) => wrap(angle - angles[k])), vector)) > FREE_STEP / 2;
      });
    }).length;
  }

  * starts(): Generator<number[]> {
    const { count } = this;
    const steps = STARTS_PER_ANGLE[count - 1];
    if (steps) {
      const grid = Array.from({ length: steps }, (_, k) => ((k + 0.5) / steps * 2 - 1) * Math.PI);
      if (count === 1) yield * grid.map(angle => [angle]);
      else for (const first of grid) for (const second of grid) yield [first, second];
      return;
    }
    // Evenly spread points in many dimensions. Convex shapes, with all folds to one side, are tried most often.
    let ratio = 2;
    for (let k = 0; k < 30; k += 1) ratio = (1 + ratio) ** (1 / (count + 1));
    for (let n = 1; n <= MANY_STARTS; n += 1) {
      const point = Array.from({ length: count }, (_, k) => (0.5 + n * ratio ** -(k + 1)) % 1);
      const side = n % 3;
      yield point.map(value => (side === 2 ? 2 * value - 1 : side ? value : -value) * Math.PI);
    }
  }

  run(): Solution[] {
    const solutions: Solution[] = [];
    const begin = performance.now();
    let tried = 0;
    let lastNew = 0;
    let freeCount = 0;
    for (const start of this.starts()) {
      tried += 1;
      const angles = this.converge(start);
      const isNew = angles !== null
        && angles.every(angle => Math.abs(angle) < Math.PI - SAME_ANGLE) // otherwise one face lies flat on the other
        && !solutions.some(other => other.angles.every((angle, k) => Math.abs(wrap(angle - angles[k])) < SAME_ANGLE));
      if (isNew) {
        const free = this.countFree(angles);
        // Where nothing is determined, every start ends elsewhere.
        if (free > 0) freeCount += 1;
        if (free === 0 || freeCount === 1) {
          solutions.push({ angles, free });
          lastNew = tried;
        }
        if (freeCount >= FREE_ENOUGH && solutions.length === 1) break;
      }
      if (performance.now() - begin > TIME_LIMIT) break;
      if (this.count > STARTS_PER_ANGLE.length && solutions.length > 0 && tried > Math.max(SETTLED_STARTS, 2 * lastNew)) break;
    }
    return solutions;
  }
}

const isEdge = (pick: MagnetVertex | MagnetEdge): pick is MagnetEdge => 'edgeIndex' in pick;

/** The folds that bring every pair together when the hinges of each group turn by the same angle. */
export function getEqualAnglePreview(net: PolyNet, { groups, pairs }: Pick<EqualAnglePicks, 'groups' | 'pairs'>): EqualAnglePreview {
  const fail = (error: string): EqualAnglePreview => ({ candidates: [], error });
  if (pairs.flat().some(({ faceId }) => !net.faces[faceId])) return fail(t('a picked face no longer exists.'));
  const connections = groups.map(group => group.flatMap(edge => getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex) || []));
  if (pairs.length > 0 && isInRing(net, connections.flat().map(({ id }) => id))) return getEqualAnglePreviewInRings(net, connections, pairs);
  const groupOf = new Map(connections.flatMap((group, index) => group.map(({ id }): [string, number] => [id, index])));

  const closures: Closure[] = [];
  for (const pair of pairs) {
    const rootId = pair[0].faceId;
    const getHinges = createHingeFinder(net, rootId);
    if (!getHinges(pair[1].faceId)) return fail(t(isEdge(pair[0]) ? 'both edges of a pair must be on the same body.' : 'both vertices of a pair must be on the same body.'));
    const { matrices } = compute3DLayout(net, rootId);

    // The hinges of the groups that lie between the two faces. What is common to both ways moves both alike.
    const getArms = (picks: MagnetPair) => {
      const ways = picks.map(({ faceId }) => getHinges(faceId)!);
      return picks.map((pick, side): Arm => {
        const { vertices } = net.faces[pick.faceId].def;
        const at = isEdge(pick) ? [pick.edgeIndex, pick.edgeIndex + 1] : [pick.vertexIndex];
        const place = (faceId: string, vertex: { x: number; y: number }) => applyMatrix4({ ...vertex, z: 0 }, matrices[faceId]);
        return {
          points: at.map(index => toVector(place(pick.faceId, vertices[index % vertices.length]))),
          hinges: ways[side].filter(step => !ways[1 - side].includes(step) && groupOf.has(step.connection.id)).map(({ connection, parentEdge }) => {
            const corners = net.faces[parentEdge.faceId].def.vertices;
            const [start, end] = [0, 1].map(offset => place(parentEdge.faceId, corners[(parentEdge.edgeIndex + offset) % corners.length]));
            return {
              group: groupOf.get(connection.id)!,
              origin: toVector(start),
              axis: toVector(normalize3(sub3(end, start))),
              angle: (connection.foldAngle || 0) * Math.PI / 180
            };
          })
        };
      }) as Closure;
    };
    const canMove = (arms: Closure) => arms.some(({ hinges }) => hinges.length > 0);

    let picks = pair;
    let arms = getArms(pair);
    if (!canMove(arms)) {
      // Several faces can meet at one place, and the click may have taken one that moves together with the other pick.
      const { edgeGroupsByRefKey, vertexGroupsById } = build3DCoincidenceGraph(net, rootId);
      const sameAs = <T extends MagnetVertex | MagnetEdge>(pick: T): T[] => (isEdge(pick)
        ? edgeGroupsByRefKey[faceEdgeRefKey(pick.faceId, pick.edgeIndex)]
        : Object.values(vertexGroupsById).find(({ members }) => members.some(member => (
          member.faceId === pick.faceId && member.vertexIndex === (pick as MagnetVertex).vertexIndex
        )))?.members || [pick]) as T[];
      const others = sameAs(pair[0]).flatMap(first => sameAs(pair[1]).map(second => [first, second] as MagnetPair));
      picks = others.find(other => canMove(getArms(other))) ?? pair;
      arms = getArms(picks);
    }

    const [first, second] = picks;
    if (isEdge(first) && isEdge(second)) {
      const [shapeA, shapeB] = [net.faces[first.faceId].def.vertices, net.faces[second.faceId].def.vertices];
      if (!edgesHaveMatchingLength(shapeA, first.edgeIndex, shapeB, second.edgeIndex, MEET_TOLERANCE)) return fail(t('the two edges of a pair must be equally long.'));
      // Glued edges of two polygons that run the same way round run against each other.
      if (getPolygonSignedArea(shapeA) * getPolygonSignedArea(shapeB) > 0) arms[1].points.reverse();
    }
    if (canMove(arms)) {
      closures.push(arms);
      continue;
    }
    // A pair that nothing can part does not matter if it meets.
    const distance = Math.max(...arms[0].points.map((point, index) => Math.hypot(...point.map((value, k) => value - arms[1].points[index][k]))));
    if (distance > 100 * MEET_TOLERANCE) return fail(t(isEdge(pair[0]) ? 'no marked hinge lies between the two edges of a pair.' : 'no marked hinge lies between the two vertices of a pair.'));
  }
  if (closures.length === 0) return fail(t('the picks already meet.'));

  const moving = new Set(closures.flat().flatMap(({ hinges }) => hinges.map(({ group }) => group)));
  if (moving.size < groups.length) {
    const still = groups.map((_, index) => index + 1).filter(number => !moving.has(number - 1));
    return fail(t(still.length > 1 ? 'the picks do not depend on groups {groups} yet, so pick another pair.' : 'the picks do not depend on group {groups} yet, so pick another pair.', { groups: still.join(', ') }));
  }

  const solutions = new AngleSearch(closures, groups.length).run();
  const fixed = solutions.filter(({ free }) => free === 0);
  if (solutions.length === 0) return fail(t('no equal angles bring the picks together.'));
  if (fixed.length === 0) {
    const free = Math.min(...solutions.map(solution => solution.free));
    return fail(t(free === 1 ? 'one angle is still free, so pick another pair.' : '{n} angles are still free, so pick another pair.', { n: free }));
  }

  // From a flat net, the convex shape comes first and its mirror image second; from a folded one, the nearest shape.
  const isFlat = connections.every(group => group.every(({ foldAngle }) => Math.abs(foldAngle || 0) < 1e-2));
  const body = getConnectedComponent(net, pairs[0][0].faceId);
  const others = net.connections.filter(({ id, faceAId }) => !groupOf.has(id) && body.has(faceAId));
  const side = Math.sign(others.reduce((sum, { foldAngle }) => sum + Math.sign(foldAngle || 0), 0)) || -1; // the other magnets fold a flat net the same way
  const rated = fixed.map(({ angles }) => {
    const degrees = angles.map(angle => angle * 180 / Math.PI);
    const updates = connections.flatMap((group, index) => group.map(({ id, foldAngle }) => ({ connId: id, delta: degrees[index] - (foldAngle || 0) })));
    const isConvex = angles.every(angle => angle > -SAME_ANGLE) || angles.every(angle => angle < SAME_ANGLE);
    return {
      candidate: { updates, angles: degrees },
      isConvex: !isFlat || isConvex,
      turn: Math.hypot(...updates.map(({ delta }) => delta)),
      isTurnedAway: angles.reduce((sum, angle) => sum + angle, 0) * side < 0
    };
  }).filter(({ turn }) => turn > 1e-2);
  if (rated.length === 0) return fail(t('the picks already meet.'));
  rated.sort((a, b) => (
    Number(b.isConvex) - Number(a.isConvex)
    || (Math.abs(a.turn - b.turn) > 1e-3 ? a.turn - b.turn : Number(a.isTurnedAway) - Number(b.isTurnedAway))
  ));
  return { candidates: rated.slice(0, MAX_CANDIDATES).map(({ candidate }) => candidate) };
}

/** The hinges of the same body that join the same two kinds of faces along an equally long edge. */
export function getHingesOfSameKind(net: PolyNet, edge: MagnetEdge): MagnetEdge[] {
  const hinge = getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex);
  if (!hinge) return [];
  const body = getConnectedComponent(net, edge.faceId);
  const shapeOf = (faceId: string) => net.faces[faceId].def;
  const [shapeA, shapeB] = [shapeOf(hinge.faceAId), shapeOf(hinge.faceBId)];
  const known = new Map<string, boolean>();
  const isCongruent = (faceId: string, shape: typeof shapeA) => {
    const key = `${faceId}|${shape === shapeA ? 'a' : 'b'}`;
    if (!known.has(key)) known.set(key, areFaceDefinitionsEquivalent(shapeOf(faceId), shape, MEET_TOLERANCE));
    return known.get(key)!;
  };
  return net.connections
    .filter(({ faceAId, edgeAIndex, faceBId }) => (
      body.has(faceAId) && !!net.faces[faceBId]
      && ((isCongruent(faceAId, shapeA) && isCongruent(faceBId, shapeB)) || (isCongruent(faceAId, shapeB) && isCongruent(faceBId, shapeA)))
      && edgesHaveMatchingLength(shapeOf(faceAId).vertices, edgeAIndex, shapeA.vertices, hinge.edgeAIndex, MEET_TOLERANCE)
    ))
    .map(({ faceAId, edgeAIndex }) => ({ faceId: faceAId, edgeIndex: edgeAIndex }));
}

const hingeKey = (net: PolyNet, { faceId, edgeIndex }: MagnetEdge) => getConnectionForFaceEdge(net, faceId, edgeIndex)?.id;

const takeOut = (net: PolyNet, picks: EqualAnglePicks, hinges: MagnetEdge[]): EqualAnglePicks => {
  const removed = new Set(hinges.map(hinge => hingeKey(net, hinge)));
  return {
    ...picks,
    groups: picks.groups
      .map(group => group.filter(hinge => !removed.has(hingeKey(net, hinge))))
      .filter((group, index) => index === picks.groups.length - 1 || group.length > 0)
  };
};
const addToLast = (picks: EqualAnglePicks, hinges: MagnetEdge[]): EqualAnglePicks => (
  { ...picks, groups: picks.groups.map((group, index) => (index === picks.groups.length - 1 ? [...group, ...hinges] : group)) }
);
const getMarked = (net: PolyNet, { groups }: EqualAnglePicks) => new Set(groups.flat().map(hinge => hingeKey(net, hinge)));

/** Adds a hinge to the last group, or takes it out of its group if it is marked already. */
export function toggleHinge(net: PolyNet, picks: EqualAnglePicks, edge: MagnetEdge): EqualAnglePicks {
  const id = hingeKey(net, edge);
  if (!id) return picks;
  return getMarked(net, picks).has(id) ? takeOut(net, picks, [edge]) : addToLast(picks, [edge]);
}

/** The second click of a double click: what the first one did to its hinge happens to all others of its kind. */
export function toggleKind(net: PolyNet, picks: EqualAnglePicks, edge: MagnetEdge): EqualAnglePicks {
  const id = hingeKey(net, edge);
  if (!id) return picks;
  const hinges = getHingesOfSameKind(net, edge);
  const marked = getMarked(net, picks);
  return marked.has(id) ? addToLast(picks, hinges.filter(hinge => !marked.has(hingeKey(net, hinge)))) : takeOut(net, picks, hinges);
}

/** Enter: closes a group and opens the next one, or ends the picking of hinges when the open one is empty. */
export function confirmHinges(picks: EqualAnglePicks): EqualAnglePicks {
  const { groups } = picks;
  if (groups[groups.length - 1].length > 0) return { ...picks, groups: [...groups, []] };
  return groups.length > 1 ? { ...picks, groups: groups.slice(0, -1), picksPairs: true } : picks;
}

const isSamePick = (a: MagnetEdge | MagnetVertex, b: MagnetEdge | MagnetVertex) => (
  a.faceId === b.faceId && (isEdge(a) ? isEdge(b) && a.edgeIndex === b.edgeIndex : !isEdge(b) && a.vertexIndex === b.vertexIndex)
);

/** Adds an edge or a vertex that has to meet the one picked before it. A pick made twice takes its pair away. */
export function togglePairPick(picks: EqualAnglePicks, pick: MagnetEdge | MagnetVertex): EqualAnglePicks {
  const { pairs, waiting } = picks;
  if (waiting && isSamePick(waiting, pick)) return { ...picks, waiting: null };
  if (pairs.some(pair => pair.some(other => isSamePick(other, pick)))) {
    return { ...picks, pairs: pairs.filter(pair => !pair.some(other => isSamePick(other, pick))) };
  }
  if (!waiting || isEdge(waiting) !== isEdge(pick)) return { ...picks, waiting: pick };
  return { ...picks, pairs: [...pairs, [waiting, pick] as MagnetPair], waiting: null };
}
