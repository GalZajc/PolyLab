// Hinges that depend on each other, because they lie in rings of faces or because a magnet has to bring something together.
//
// Everything that has to hold is written as gaps that have to become zero: every ring has to lead back to its first face,
// points have to meet, hinges have to turn by the same angle. All of it is solved for the angles at once.
import { Connection, Point3D, PolyNet } from '../types';
import { getRings } from './cuts';
import { applyMatrix4, compute3DLayout, getConnectionForFaceEdge, normalize3, sub3 } from './math';

// ---- Parameters ----
const EDGE = 60;             // length of an ordinary edge, so that gaps weigh about as much as angles
const CLOSED = 1e-13;        // the gap that is aimed at, in radians and in edge lengths
const CLOSED_ENOUGH = 1e-9;  // the largest gap of a solution
const MAX_STEPS = 80;
const SETTLE_STEPS = 40;     // while a shape is only looked for
export const SOFTNESS = 1e-11;      // keeps equations solvable when some of them follow from the others
const NEARLY_UNCHANGED = [0.03, 1e-4]; // radians, hinges that moved less are put back exactly if the rest allows it
const FOLD_STEP = 0.15;      // radians, the chosen hinges are turned bit by bit so that the others can follow
export const SAME_SHAPE = 1e-4;      // radians
export const SAME_FREE_SHAPE = 0.02; // radians, for shapes that are only the nearest ones of many
export const FOLDED_BACK = 1e-3;     // radians from half a turn, where one face lies on the other
export const FOLD_TIME = 250;       // ms, for one way of folding
const FLIP_NOISE = 0.6;      // radians
const RANDOM_FOLD = 1.5;     // radians
const PATIENCE = 25;         // flips that do not lower the gaps, before the search starts anew; every 2nd time twice as many, every 4th time four times ...

export type Vector = Float64Array;

export interface Turn {
  hinge: number;
  sign: 1 | -1;
  origin: Point3D;
  axis: Point3D;
}

/** Hinges one after another, and what has to hold behind the last of them. */
export interface Loop {
  turns: Turn[];
  /** ring: the last face is the first one again. meeting: only its points have to be somewhere. tie: two hinges with the same angle. */
  kind: 'ring' | 'meeting' | 'tie';
  /** Points behind the last hinge and where they have to be. A ring around a point needs none, one around a hole could also be shifted. */
  points: { from: Point3D; to: Point3D }[];
  row: number;        // the first of its equations
  size: number;
  slopes: Vector;     // how fast each turn changes each equation, row by row
}

/** Two loops that share hinges. */
interface Overlap {
  first: Loop;
  second: Loop;
  shared: [number, number, number][]; // the turn in the first loop, the one in the second and the hinge
}

export const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
export const toDegrees = 180 / Math.PI;

export interface Meeting {
  /** The points are given in the flat net, those behind the last hinge and where the first face has them. */
  path: { conn: Connection; fromFace: string }[];
  points: { from: Point3D; to: Point3D }[];
}

export class FoldSystem {
  protected readonly loops: Loop[] = [];
  private readonly overlaps: Overlap[] = [];
  protected readonly start: Vector;
  protected rows = 0;
  private lines: Vector[] = [];   // the triangular factor of the equations, each line from its first number other than zero
  private firsts: number[] = [];
  private seed = 1;

  /** `flat` is where every face lies as long as nothing is folded. */
  constructor(net: PolyNet, readonly hinges: string[], flat: Record<string, number[]>, meetings: Meeting[] = [], ties: [string, string][] = []) {
    const indexOf = new Map(hinges.map((id, index) => [id, index]));
    const connections = net.connections.filter(({ id }) => indexOf.has(id));
    this.start = new Float64Array(hinges.length);
    connections.forEach(conn => { this.start[indexOf.get(conn.id)!] = (conn.foldAngle || 0) / toDegrees; });
    const lineOf = new Map(connections.map(conn => {
      const { vertices } = net.faces[conn.faceAId].def;
      const [p, q] = [vertices[conn.edgeAIndex], vertices[(conn.edgeAIndex + 1) % vertices.length]].map(({ x, y }) => applyMatrix4({ x, y, z: 0 }, flat[conn.faceAId]));
      return [conn.id, { origin: p, axis: normalize3(sub3(q, p)) }];
    }));
    const turn = (conn: Connection, fromFace: string): Turn => ({ hinge: indexOf.get(conn.id)!, sign: conn.faceAId === fromFace ? 1 : -1, ...lineOf.get(conn.id)! });
    const byId = new Map(connections.map(conn => [conn.id, conn]));
    const rings = getRings(net);
    // Rings with hinges that are not here do not move.
    new Set(hinges.map(id => rings.get(id))).forEach(ring => {
      if (ring?.every(id => byId.has(id))) this.findLoops(net, ring.map(id => byId.get(id)!), turn);
    });
    meetings.forEach(({ path, points }) => this.addLoop(path.map(({ conn, fromFace }) => turn(conn, fromFace)), 'meeting', points));
    ties.forEach(ids => this.addLoop(ids.map(id => turn(byId.get(id)!, byId.get(id)!.faceAId)), 'tie'));
    this.prepareEquations();
  }

  private findLoops(net: PolyNet, connections: Connection[], turn: (conn: Connection, fromFace: string) => Turn) {
    const ids = new Set(connections.map(({ id }) => id));
    const before = this.loops.length;

    // Around every inner point: from each corner over the edge that starts there to the next corner at the same point.
    const seen = new Set<string>();
    const faceIds = new Set(connections.flatMap(conn => [conn.faceAId, conn.faceBId]));
    faceIds.forEach(startFace => net.faces[startFace].def.vertices.forEach((_, startCorner) => {
      const turns: Turn[] = [];
      let [face, corner] = [startFace, startCorner];
      do {
        const key = `${face}:${corner}`;
        const conn = getConnectionForFaceEdge(net, face, corner);
        if (seen.has(key) || !conn || !ids.has(conn.id)) return;
        seen.add(key);
        turns.push(turn(conn, face));
        const crossesFromA = conn.faceAId === face && conn.edgeAIndex === corner;
        [face, corner] = crossesFromA ? [conn.faceBId, conn.edgeBIndex] : [conn.faceAId, conn.edgeAIndex];
        corner = (corner + 1) % net.faces[face].def.vertices.length;
      } while (face !== startFace || corner !== startCorner);
      this.addLoop(turns, 'ring');
    }));
    if (this.loops.length - before >= connections.length - faceIds.size + 1) return;

    // Around the holes: every hinge outside a tree of faces closes one more ring.
    const parents = new Map<string, Connection | null>();
    const root = connections[0].faceAId;
    parents.set(root, null);
    const isInTree = new Set<Connection>();
    for (const [face] of parents) {
      connections.forEach(conn => {
        if (conn.faceAId !== face && conn.faceBId !== face) return;
        const other = conn.faceAId === face ? conn.faceBId : conn.faceAId;
        if (parents.has(other)) return;
        parents.set(other, conn);
        isInTree.add(conn);
      });
    }
    const pathTo = (face: string) => {
      const steps: { conn: Connection; from: string; to: string }[] = [];
      for (let conn = parents.get(face); conn; conn = parents.get(face)) {
        const from = conn.faceAId === face ? conn.faceBId : conn.faceAId;
        steps.unshift({ conn, from, to: face });
        face = from;
      }
      return steps;
    };
    connections.filter(conn => !isInTree.has(conn)).forEach(conn => {
      const [there, back] = [pathTo(conn.faceAId), pathTo(conn.faceBId)];
      while (there.length > 0 && back.length > 0 && there[0].conn === back[0].conn) { there.shift(); back.shift(); }
      const turns = [...there.map(step => turn(step.conn, step.from)), turn(conn, conn.faceAId), ...back.reverse().map(step => turn(step.conn, step.to))];
      this.addLoop(turns, 'ring', [{ from: turns[0].origin, to: turns[0].origin }]);
    });
  }

  private addLoop(turns: Turn[], kind: Loop['kind'], points: Loop['points'] = []) {
    const size = kind === 'tie' ? 1 : (kind === 'ring' ? 3 : 0) + 3 * points.length;
    this.loops.push({ turns, kind, points, row: 0, size, slopes: new Float64Array(size * turns.length) });
  }

  /** Neighbors get equations close to each other, so that the factor has few numbers other than zero. */
  private prepareEquations() {
    const { loops } = this;
    const points = loops.flatMap(({ turns }) => turns.map(({ origin }) => origin));
    const getSpread = (axis: 'x' | 'y') => points.reduce((most, point) => Math.max(most, point[axis]), -Infinity) - points.reduce((least, point) => Math.min(least, point[axis]), Infinity);
    const longer = getSpread('x') > getSpread('y') ? 'x' : 'y';
    const isLast = ({ kind, points: { length } }: Loop) => Number(kind !== 'ring' || length > 0); // these reach far across the net
    const place = new Map(loops.map(loop => [loop, loop.turns.reduce((sum, { origin }) => sum + origin[longer], 0) / loop.turns.length]));
    loops.sort((a, b) => isLast(a) - isLast(b) || place.get(a)! - place.get(b)!);
    loops.forEach(loop => { loop.row = this.rows; this.rows += loop.size; });
    const byHinge = this.hinges.map((): [Loop, number][] => []);
    loops.forEach(loop => loop.turns.forEach(({ hinge }, n) => byHinge[hinge].push([loop, n])));
    const found = new Map<Loop, Map<Loop, Overlap>>();
    byHinge.forEach((places, hinge) => places.forEach(([first, a]) => places.forEach(([second, b]) => {
      if (second.row > first.row) return;
      if (!found.has(first)) found.set(first, new Map());
      const overlap = found.get(first)!.get(second) ?? { first, second, shared: [] };
      if (overlap.shared.length === 0) { found.get(first)!.set(second, overlap); this.overlaps.push(overlap); }
      overlap.shared.push([a, b, hinge]);
    })));
    loops.forEach(loop => {
      const first = Math.min(...[...found.get(loop)!.keys()].map(({ row }) => row));
      for (let k = 0; k < loop.size; k += 1) {
        this.firsts.push(first);
        this.lines.push(new Float64Array(loop.row + k + 1 - first));
      }
    });
  }

  protected random() { // the same results every time
    this.seed = (this.seed * 1103515245 + 12345) % 2147483648;
    return this.seed / 2147483648;
  }

  /** Gaps of all loops, and how fast every hinge changes them. Returns the largest gap. */
  protected evaluate(angles: Vector, gaps: Vector): number {
    let largest = 0;
    for (const { turns, kind, points, row, size, slopes } of this.loops) {
      if (kind === 'tie') {
        gaps[row] = wrap(angles[turns[0].hinge] - angles[turns[1].hinge]);
        [slopes[0], slopes[1]] = [1, -1];
        largest = Math.max(largest, Math.abs(gaps[row]));
        continue;
      }
      const count = turns.length;
      const isRing = kind === 'ring';
      let a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1, tx = 0, ty = 0, tz = 0;
      const placed = points.length > 0 ? turns.map(() => [0, 0, 0]) : null;
      const directions = isRing ? slopes : new Float64Array(3 * count);
      for (let n = 0; n < turns.length; n += 1) {
        const { hinge, sign, origin: o, axis: u } = turns[n];
        directions[n] = sign * (a * u.x + b * u.y + c * u.z);
        directions[count + n] = sign * (d * u.x + e * u.y + f * u.z);
        directions[2 * count + n] = sign * (g * u.x + h * u.y + i * u.z);
        if (placed) placed[n] = [a * o.x + b * o.y + c * o.z + tx, d * o.x + e * o.y + f * o.z + ty, g * o.x + h * o.y + i * o.z + tz];
        const cos = Math.cos(angles[hinge]), sin = sign * Math.sin(angles[hinge]), rest = 1 - cos;
        const q0 = cos + u.x * u.x * rest, q1 = u.x * u.y * rest - u.z * sin, q2 = u.x * u.z * rest + u.y * sin;
        const q3 = u.y * u.x * rest + u.z * sin, q4 = cos + u.y * u.y * rest, q5 = u.y * u.z * rest - u.x * sin;
        const q6 = u.z * u.x * rest - u.y * sin, q7 = u.z * u.y * rest + u.x * sin, q8 = cos + u.z * u.z * rest;
        if (placed) {
          const sx = o.x - q0 * o.x - q1 * o.y - q2 * o.z, sy = o.y - q3 * o.x - q4 * o.y - q5 * o.z, sz = o.z - q6 * o.x - q7 * o.y - q8 * o.z;
          tx += a * sx + b * sy + c * sz; ty += d * sx + e * sy + f * sz; tz += g * sx + h * sy + i * sz;
        }
        const a1 = a * q0 + b * q3 + c * q6, b1 = a * q1 + b * q4 + c * q7, c1 = a * q2 + b * q5 + c * q8;
        const d1 = d * q0 + e * q3 + f * q6, e1 = d * q1 + e * q4 + f * q7, f1 = d * q2 + e * q5 + f * q8;
        const g1 = g * q0 + h * q3 + i * q6, h1 = g * q1 + h * q4 + i * q7, i1 = g * q2 + h * q5 + i * q8;
        a = a1; b = b1; c = c1; d = d1; e = e1; f = f1; g = g1; h = h1; i = i1;
      }
      if (isRing) {
        const wx = (h - f) / 2, wy = (c - g) / 2, wz = (d - b) / 2;
        const sine = Math.hypot(wx, wy, wz);
        const scale = sine > 1e-9 ? Math.atan2(sine, (a + e + i - 1) / 2) / sine : 1;
        const isHalfTurn = sine <= 1e-9 && a + e + i < 0; // as far off as possible, around any axis
        gaps[row] = isHalfTurn ? Math.PI : wx * scale; gaps[row + 1] = wy * scale; gaps[row + 2] = wz * scale;
      }
      for (let index = 0; index < points.length; index += 1) {
        const { from: { x, y, z }, to } = points[index];
        const at = (isRing ? 3 : 0) + 3 * index;
        const [px, py, pz] = [a * x + b * y + c * z + tx, d * x + e * y + f * z + ty, g * x + h * y + i * z + tz];
        gaps[row + at] = (px - to.x) / EDGE; gaps[row + at + 1] = (py - to.y) / EDGE; gaps[row + at + 2] = (pz - to.z) / EDGE;
        // A turn moves the end of the loop around its own line.
        for (let n = 0; n < count; n += 1) {
          const [vx, vy, vz] = [directions[n], directions[count + n], directions[2 * count + n]];
          const [rx, ry, rz] = [px - placed![n][0], py - placed![n][1], pz - placed![n][2]];
          slopes[at * count + n] = (vy * rz - vz * ry) / EDGE;
          slopes[(at + 1) * count + n] = (vz * rx - vx * rz) / EDGE;
          slopes[(at + 2) * count + n] = (vx * ry - vy * rx) / EDGE;
        }
      }
      for (let k = row; k < row + size; k += 1) largest = Math.max(largest, Math.abs(gaps[k]));
    }
    return largest;
  }

  /** Factors slopes * slopes^T for the angles evaluated last. */
  protected factor(held: boolean[], softness: number) {
    const { lines, firsts } = this;
    lines.forEach(line => line.fill(0));
    for (const { first, second, shared } of this.overlaps) {
      const [m, n] = [first.turns.length, second.turns.length];
      for (const [a, b, hinge] of shared) {
        if (held[hinge]) continue;
        for (let j = 0; j < first.size; j += 1) {
          const value = first.slopes[j * m + a];
          const line = lines[first.row + j];
          const from = second.row - firsts[first.row + j];
          const until = first === second ? j + 1 : second.size;
          for (let k = 0; k < until; k += 1) line[from + k] += value * second.slopes[k * n + b];
        }
      }
    }
    for (let j = 0; j < lines.length; j += 1) {
      const line = lines[j];
      const first = firsts[j];
      for (let k = first; k <= j; k += 1) {
        const other = lines[k];
        const otherFirst = firsts[k];
        let sum = line[k - first] + (j === k ? softness : 0);
        for (let m = Math.max(first, otherFirst); m < k; m += 1) sum -= line[m - first] * other[m - otherFirst];
        line[k - first] = j === k ? Math.sqrt(Math.max(sum, softness / 2)) : sum / other[k - otherFirst];
      }
    }
  }

  /** The smallest change of the angles that changes the equations by `right`, with the last factor. */
  private getChange(right: Vector, held: boolean[]): Vector {
    const { lines, firsts } = this;
    const y = Float64Array.from(right);
    for (let j = 0; j < y.length; j += 1) {
      const line = lines[j];
      const first = firsts[j];
      let sum = y[j];
      for (let k = first; k < j; k += 1) sum -= line[k - first] * y[k];
      y[j] = sum / line[j - first];
    }
    for (let j = y.length - 1; j >= 0; j -= 1) {
      const line = lines[j];
      const first = firsts[j];
      y[j] /= line[j - first];
      for (let k = first; k < j; k += 1) y[k] -= line[k - first] * y[j];
    }
    const change = new Float64Array(held.length);
    for (const { turns, row, size, slopes } of this.loops) {
      turns.forEach(({ hinge }, n) => {
        if (held[hinge]) return;
        for (let k = 0; k < size; k += 1) change[hinge] += slopes[k * turns.length + n] * y[row + k];
      });
    }
    return change;
  }

  /** Leaves only what keeps the rings closed, for the angles evaluated and factored last. */
  protected keepClosed(move: Vector, held: boolean[]) {
    for (let k = 0; k < move.length; k += 1) if (held[k]) move[k] = 0;
    for (let again = 0; again < 2; again += 1) {
      const right = new Float64Array(this.rows);
      for (const { turns, row, size, slopes } of this.loops) {
        turns.forEach(({ hinge }, n) => {
          for (let k = 0; k < size; k += 1) right[row + k] += slopes[k * turns.length + n] * move[hinge];
        });
      }
      const change = this.getChange(right, held);
      for (let k = 0; k < move.length; k += 1) move[k] -= change[k];
    }
  }

  /** Lowers the gaps with small changes of angles, leaving the held ones as they are, as long as that goes well. */
  protected settle(from: Vector, held: boolean[]): { angles: Vector; error: number } {
    let angles = from;
    let gaps = new Float64Array(this.rows), nextGaps = new Float64Array(this.rows);
    let largest = this.evaluate(angles, gaps);
    let error = getSquare(gaps);
    for (let step = 0, softness = 1e-6; step < SETTLE_STEPS && largest > CLOSED_ENOUGH; step += 1) {
      const before = error;
      for (let attempt = 0; attempt < 8 && error === before; attempt += 1) {
        if (attempt > 0) this.evaluate(angles, gaps); // the slopes belong to the failed attempt
        this.factor(held, softness);
        const change = this.getChange(gaps.map(gap => -gap), held);
        const longest = getLargest(change);
        const shorten = longest > 0.5 ? 0.5 / longest : 1;
        const next = angles.map((angle, k) => angle + shorten * change[k]);
        const nextLargest = this.evaluate(next, nextGaps);
        const nextError = getSquare(nextGaps);
        if (nextError < 0.9999 * error) {
          [gaps, nextGaps] = [nextGaps, gaps];
          [angles, error, largest] = [next, nextError, nextLargest];
          softness = Math.max(softness / 30, SOFTNESS);
        } else softness *= 30;
      }
      if (error === before || (error > 0.9 * before && error > 1e-6)) break;
    }
    return { angles: angles.map(wrap), error: Math.sqrt(error) };
  }

  /** Closes all loops with small changes of angles, leaving the held ones as they are. Null if that leads nowhere. */
  protected close(from: Vector, held: boolean[]): Vector | null {
    let angles = from;
    let gaps = new Float64Array(this.rows), nextGaps = new Float64Array(this.rows);
    let largest = this.evaluate(angles, gaps);
    let error = getSquare(gaps);
    let softness = 1e-8;
    let checked = error;
    for (let step = 1; step <= MAX_STEPS && largest > CLOSED; step += 1) {
      const right = gaps.map(gap => -gap);
      let improved = false;
      for (let attempt = 0; attempt < 10 && !improved; attempt += 1) {
        if (attempt > 0) this.evaluate(angles, gaps); // the slopes belong to the failed attempt
        this.factor(held, softness);
        const change = this.getChange(right, held);
        const longest = getLargest(change);
        const shorten = longest > 0.5 ? 0.5 / longest : 1;
        const next = angles.map((angle, k) => angle + shorten * change[k]);
        const nextLargest = this.evaluate(next, nextGaps);
        const nextError = getSquare(nextGaps);
        if (nextError < 0.9999 * error) {
          [gaps, nextGaps] = [nextGaps, gaps];
          [angles, error, largest, improved] = [next, nextError, nextLargest, true];
          softness = Math.max(softness / 30, SOFTNESS);
        } else {
          if (largest < CLOSED_ENOUGH) break;
          softness *= 30;
        }
      }
      if (!improved) break;
      if (step % 10 === 0) {
        if (error > checked / 4) break;
        checked = error;
      }
    }
    return largest <= CLOSED_ENOUGH ? angles : null;
  }

  protected createMove = () => Float64Array.from(this.hinges, () => this.random() - 0.5);

  /** Perpendicular unit changes that keep all rings closed. */
  protected getFreeChanges(angles: Vector, held: boolean[]): Vector[] {
    this.evaluate(angles, new Float64Array(this.rows));
    this.factor(held, SOFTNESS);
    const changes: Vector[] = [];
    while (changes.length < angles.length) {
      const move = this.createMove();
      this.keepClosed(move, held);
      for (let again = 0; again < 2; again += 1) changes.forEach(other => remove(move, other));
      const length = Math.sqrt(getSquare(move));
      if (length < 1e-5) break;
      changes.push(move.map(value => value / length));
    }
    return changes;
  }

  protected getDistance(angles: Vector) {
    return angles.reduce((sum, angle, k) => sum + (angle - this.start[k]) ** 2, 0);
  }

  /** The shape with the held angles that is nearest to the present one, as far as small steps lead there. */
  protected relax(from: Vector, held: boolean[], until: number): Vector {
    let angles = from;
    let distance = this.getDistance(angles);
    for (let step = 0, size = 1; step < 40 && size > 0.02 && performance.now() < until; step += 1) {
      const move = angles.map((angle, k) => this.start[k] - angle);
      this.evaluate(angles, new Float64Array(this.rows));
      this.factor(held, SOFTNESS);
      this.keepClosed(move, held);
      if (getLargest(move) < 1e-7) break;
      const next = this.close(angles.map((angle, k) => angle + size * move[k]), held);
      const nextDistance = next ? this.getDistance(next) : Infinity;
      if (nextDistance < distance * (1 - 1e-9)) [angles, distance] = [next!, nextDistance];
      else size /= 2;
    }
    return angles;
  }

  /** Puts hinges back that hardly moved. Near flat points, where several ways of folding meet, small rests stay otherwise. */
  protected tidy(angles: Vector, held: boolean[]): Vector {
    for (const limit of NEARLY_UNCHANGED) {
      const isBack = angles.map((angle, k) => (!held[k] && Math.abs(angle - this.start[k]) < limit ? 1 : 0));
      if (!isBack.includes(1)) return angles;
      const tidied = this.close(angles.map((angle, k) => (isBack[k] ? this.start[k] : angle)), held.map((isHeld, k) => isHeld || !!isBack[k]));
      if (tidied && getLargest(tidied.map((angle, k) => angle - angles[k])) < 2 * limit) return tidied;
    }
    return angles;
  }

  /** Turns the held hinges bit by bit from a closed shape to their goal, with smaller steps where it gets difficult. */
  protected foldTo(from: Vector, goal: Vector, held: boolean[], until: number): Vector | null {
    let angles = from;
    let done = 0;
    let step = Math.min(1, FOLD_STEP / Math.max(1e-9, getLargest(goal.map((angle, k) => (held[k] ? angle - from[k] : 0)))));
    let failures = 0;
    while (done < 1) {
      const next = Math.min(1, done + step);
      const closed = this.close(angles.map((angle, k) => (held[k] ? from[k] + (goal[k] - from[k]) * next : angle)), held);
      // A jump to another shape is not a way that paper could go.
      if (closed && getLargest(closed.map((angle, k) => angle - angles[k])) < 1) {
        [angles, done] = [closed, next];
        step *= 1.5;
      } else {
        failures += 1;
        step /= 3;
        if (failures > 6 || performance.now() > until) return null;
      }
    }
    return angles;
  }

  /** A random closed shape near `from`. */
  protected wander(from: Vector, size: number): Vector {
    const held = Array.from(from, () => false);
    const move = this.createMove();
    this.evaluate(from, new Float64Array(this.rows));
    this.factor(held, SOFTNESS);
    this.keepClosed(move, held);
    const longest = getLargest(move);
    return longest < 1e-6 ? from : this.close(from.map((angle, k) => angle + move[k] * size / longest), held) ?? from;
  }

  /** Turns the free hinges of a ring roughly to the mirror image of what they are, a step that paper could not make. */
  protected flip(angles: Vector, held: boolean[], loop: Loop): Vector {
    const flipped = Float64Array.from(angles);
    loop.turns.forEach(({ hinge }) => {
      if (!held[hinge]) flipped[hinge] = -flipped[hinge] * (0.5 + this.random()) + (this.random() - 0.5) * FLIP_NOISE;
    });
    return flipped;
  }

  protected pick = <T>(list: T[]) => list[Math.floor(this.random() * list.length)];

  /** A ring or meeting that is not closed yet, rather one with a large gap, or one next to it. */
  private pickOpenLoop(angles: Vector): Loop {
    const { loops } = this;
    const gaps = new Float64Array(this.rows);
    this.evaluate(angles, gaps);
    const sizes = loops.map(({ row, size }) => 1e-3 + Math.sqrt(getSquare(gaps.subarray(row, row + size))));
    let rest = this.random() * sizes.reduce((sum, size) => sum + size, 0);
    const open = loops[Math.max(0, sizes.findIndex(size => (rest -= size) <= 0))];
    if (this.random() < 0.5) return open;
    const hinges = new Set(open.turns.map(({ hinge }) => hinge));
    return this.pick(loops.filter(({ turns }) => turns.some(({ hinge }) => hinges.has(hinge))));
  }

  /**
   * Looks for angles without gaps, the held ones as in `goal`. Rings are flipped where the gaps are, and what lowers them
   * is kept. After too many flips in vain it starts anew. Every attempt yields a shape or null.
   */
  protected * descend(goal: Vector, held: boolean[], known: Vector[]): Generator<Vector | null, never> {
    for (let round = 1; ; round += 1) {
      const from = round > 1 && this.random() < 0.5 ? goal.map(() => (2 * this.random() - 1) * RANDOM_FOLD) : this.pick(known);
      let { angles, error } = this.settle(from.map((angle, k) => (held[k] ? goal[k] : angle)), held);
      for (let failures = 0; error > CLOSED_ENOUGH && failures <= PATIENCE * (round & -round);) {
        yield null;
        const next = this.settle(this.flip(angles, held, this.pickOpenLoop(angles)), held);
        failures = next.error < 0.99 * error ? 0 : failures + 1;
        // A little worse is taken sometimes in the short rounds, otherwise they get stuck.
        if (next.error < error * (round % 2 ? 1 + 0.3 * this.random() ** 4 : 1)) ({ angles, error } = next);
      }
      yield error > CLOSED_ENOUGH ? null : this.close(angles, held);
    }
  }
}

/** Where every face of a body lies as long as nothing is folded. Linked nets touch along their link then. */
export const getFlatLayout = (net: PolyNet, rootId: string) => (
  compute3DLayout({ ...net, connections: net.connections.map(conn => (conn.foldAngle ? { ...conn, foldAngle: 0 } : conn)) }, rootId).matrices
);

/** Takes the part along the unit vector `direction` out of `row`. */
export function remove(row: Vector, direction: Vector) {
  let sum = 0;
  for (let k = 0; k < row.length; k += 1) sum += row[k] * direction[k];
  for (let k = 0; k < row.length; k += 1) row[k] -= sum * direction[k];
}

export const getSquare = (row: Vector) => { let sum = 0; for (const value of row) sum += value * value; return sum; };
export const getLargest = (row: Vector) => { let largest = 0; for (const value of row) largest = Math.max(largest, Math.abs(value)); return largest; };
