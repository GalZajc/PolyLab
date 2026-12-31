// Folding hinges in rings of faces, such as six triangles around a point where nothing is cut.
//
// Going around every inner point or hole of the net, the folds together have to lead back to the first face. That leaves
// only some of the angles free: for one point with n hinges n - 3 of them. For entangled points it depends on the shape,
// and a net that lies flat can go on in ways that differ in what is free. So the freedom is not counted by a formula but
// measured at random folded shapes that can be reached from the present one.
import { Connection, Point3D, PolyNet } from '../types';
import { applyMatrix4, from2DTo3D, getConnectionForFaceEdge, normalize3, sub3 } from './math';
import { getRings } from './cuts';

// ---- Parameters ----
const EDGE = 60;             // length of an ordinary edge, so that gaps weigh about as much as angles
const CLOSED = 1e-13;        // the gap that is aimed at, in radians and in edge lengths
const CLOSED_ENOUGH = 1e-9;  // the largest gap of a solution
const MAX_STEPS = 80;
const SOFTNESS = 1e-11;      // keeps equations solvable when some of them follow from the others
const SAME_SHAPE = 1e-4;     // radians
const SAME_FREE_SHAPE = 0.02; // radians, for shapes that are only the nearest ones of many
const DEPENDENT = 1e-6;      // a hinge moves on its own if at least this part of it is independent
const SAMPLE_FOLD = 0.45;    // radians, how far the random shapes are from the present one
const SMALL_FOLD = 0.02;     // radians, for checking that a shape really goes on in a direction
const SAMPLES = 4;           // random shapes that are measured before looking for hinges that none of them moves
const SEARCH_TIME = 1500;    // ms, for finding hinges that move only in special ways
const NEARLY_UNCHANGED = [0.03, 1e-4]; // radians, hinges that moved less are put back exactly if the rest allows it
const FOLDED_BACK = 1e-3;    // radians from half a turn, where one face lies on the other
const FOLD_STEP = 0.15;      // radians, the chosen hinges are turned bit by bit so that the others can follow
const MAX_SHAPES = 24;
const STARTS = 400;          // for finding all shapes with the chosen angles
const SETTLED = 60;          // the search ends when this many starts find nothing new
const TIME_LIMIT = 250;      // ms, for finding shapes
const LONG_TIME_LIMIT = 700; // ms, as long as none was found

type Vector = Float64Array;

interface Turn {
  hinge: number;
  sign: 1 | -1;
  origin: Point3D;
  axis: Point3D;
}

interface Loop {
  turns: Turn[];
  /** Around a point the last face is in place as soon as it is turned the right way. Around a hole it could also be shifted. */
  isHole: boolean;
  row: number;        // the first of its 3 or 6 equations
  size: 3 | 6;
  slopes: Vector;     // how fast each turn changes each equation, row by row
}

/** Two loops that share hinges. */
interface Overlap {
  first: Loop;
  second: Loop;
  shared: [number, number, number][]; // the turn in the first loop, the one in the second and the hinge
}

const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
const toDegrees = 180 / Math.PI;

export class RingFold {
  /** Ids of all hinges that are entangled with the one given, including it. */
  readonly hinges: string[];
  private readonly loops: Loop[] = [];
  private readonly overlaps: Overlap[] = [];
  private readonly start: Vector;
  private rows = 0;
  private lines: Vector[] = [];   // the triangular factor of the equations, each line from its first number other than zero
  private firsts: number[] = [];
  /** For every way of moving that was found: perpendicular unit changes of the angles that keep all rings closed. */
  private readonly motions: Vector[][] = [];
  private seed = 1;

  constructor(net: PolyNet, hingeId: string) {
    this.hinges = getRings(net).get(hingeId) ?? [];
    const indexOf = new Map(this.hinges.map((id, index) => [id, index]));
    const connections = net.connections.filter(({ id }) => indexOf.has(id));
    this.start = new Float64Array(this.hinges.length);
    connections.forEach(conn => { this.start[indexOf.get(conn.id)!] = (conn.foldAngle || 0) / toDegrees; });
    this.findLoops(net, connections, indexOf);
    this.prepareEquations();
    this.findMotions();
  }

  private findLoops(net: PolyNet, connections: Connection[], indexOf: Map<string, number>) {
    const lines = connections.map(conn => {
      const { def, transform } = net.faces[conn.faceAId];
      const flat = from2DTo3D(transform.x, transform.y, transform.rotation);
      const [p, q] = [def.vertices[conn.edgeAIndex], def.vertices[(conn.edgeAIndex + 1) % def.vertices.length]].map(({ x, y }) => applyMatrix4({ x, y, z: 0 }, flat));
      return { origin: p, axis: normalize3(sub3(q, p)) };
    });
    const lineOf = new Map(connections.map((conn, index) => [conn.id, lines[index]]));
    const turn = (conn: Connection, fromFace: string): Turn => ({ hinge: indexOf.get(conn.id)!, sign: conn.faceAId === fromFace ? 1 : -1, ...lineOf.get(conn.id)! });

    // Around every inner point: from each corner over the edge that starts there to the next corner at the same point.
    const seen = new Set<string>();
    const faceIds = new Set(connections.flatMap(conn => [conn.faceAId, conn.faceBId]));
    faceIds.forEach(startFace => net.faces[startFace].def.vertices.forEach((_, startCorner) => {
      const turns: Turn[] = [];
      let [face, corner] = [startFace, startCorner];
      do {
        const key = `${face}:${corner}`;
        const conn = getConnectionForFaceEdge(net, face, corner);
        if (seen.has(key) || !conn || !indexOf.has(conn.id)) return;
        seen.add(key);
        turns.push(turn(conn, face));
        const crossesFromA = conn.faceAId === face && conn.edgeAIndex === corner;
        [face, corner] = crossesFromA ? [conn.faceBId, conn.edgeBIndex] : [conn.faceAId, conn.edgeAIndex];
        corner = (corner + 1) % net.faces[face].def.vertices.length;
      } while (face !== startFace || corner !== startCorner);
      this.addLoop(turns, false);
    }));
    if (this.loops.length >= connections.length - faceIds.size + 1) return;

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
      this.addLoop([...there.map(step => turn(step.conn, step.from)), turn(conn, conn.faceAId), ...back.reverse().map(step => turn(step.conn, step.to))], true);
    });
  }

  private addLoop(turns: Turn[], isHole: boolean) {
    const size = isHole ? 6 : 3;
    this.loops.push({ turns, isHole, row: 0, size, slopes: new Float64Array(size * turns.length) });
  }

  /** Neighbors get equations close to each other, so that the factor has few numbers other than zero. */
  private prepareEquations() {
    const { loops } = this;
    const points = loops.flatMap(({ turns }) => turns.map(({ origin }) => origin));
    const getSpread = (axis: 'x' | 'y') => points.reduce((most, point) => Math.max(most, point[axis]), -Infinity) - points.reduce((least, point) => Math.min(least, point[axis]), Infinity);
    const longer = getSpread('x') > getSpread('y') ? 'x' : 'y';
    const place = new Map(loops.map(loop => [loop, loop.isHole ? Infinity : loop.turns.reduce((sum, { origin }) => sum + origin[longer], 0) / loop.turns.length]));
    loops.sort((a, b) => (a.isHole || b.isHole ? Number(a.isHole) - Number(b.isHole) : place.get(a)! - place.get(b)!));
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

  private random() { // the same results every time
    this.seed = (this.seed * 1103515245 + 12345) % 2147483648;
    return this.seed / 2147483648;
  }

  /** Gaps of all loops, and how fast every hinge changes them. Returns the largest gap. */
  private evaluate(angles: Vector, gaps: Vector): number {
    let largest = 0;
    for (const { turns, isHole, row, size, slopes } of this.loops) {
      const count = turns.length;
      let a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1, tx = 0, ty = 0, tz = 0;
      const placed = isHole ? turns.map(() => [0, 0, 0]) : null;
      for (let n = 0; n < turns.length; n += 1) {
        const { hinge, sign, origin: o, axis: u } = turns[n];
        slopes[n] = sign * (a * u.x + b * u.y + c * u.z);
        slopes[count + n] = sign * (d * u.x + e * u.y + f * u.z);
        slopes[2 * count + n] = sign * (g * u.x + h * u.y + i * u.z);
        if (placed) placed[n] = [a * o.x + b * o.y + c * o.z + tx, d * o.x + e * o.y + f * o.z + ty, g * o.x + h * o.y + i * o.z + tz];
        const cos = Math.cos(angles[hinge]), sin = sign * Math.sin(angles[hinge]), rest = 1 - cos;
        const q0 = cos + u.x * u.x * rest, q1 = u.x * u.y * rest - u.z * sin, q2 = u.x * u.z * rest + u.y * sin;
        const q3 = u.y * u.x * rest + u.z * sin, q4 = cos + u.y * u.y * rest, q5 = u.y * u.z * rest - u.x * sin;
        const q6 = u.z * u.x * rest - u.y * sin, q7 = u.z * u.y * rest + u.x * sin, q8 = cos + u.z * u.z * rest;
        if (isHole) {
          const sx = o.x - q0 * o.x - q1 * o.y - q2 * o.z, sy = o.y - q3 * o.x - q4 * o.y - q5 * o.z, sz = o.z - q6 * o.x - q7 * o.y - q8 * o.z;
          tx += a * sx + b * sy + c * sz; ty += d * sx + e * sy + f * sz; tz += g * sx + h * sy + i * sz;
        }
        const a1 = a * q0 + b * q3 + c * q6, b1 = a * q1 + b * q4 + c * q7, c1 = a * q2 + b * q5 + c * q8;
        const d1 = d * q0 + e * q3 + f * q6, e1 = d * q1 + e * q4 + f * q7, f1 = d * q2 + e * q5 + f * q8;
        const g1 = g * q0 + h * q3 + i * q6, h1 = g * q1 + h * q4 + i * q7, i1 = g * q2 + h * q5 + i * q8;
        a = a1; b = b1; c = c1; d = d1; e = e1; f = f1; g = g1; h = h1; i = i1;
      }
      const wx = (h - f) / 2, wy = (c - g) / 2, wz = (d - b) / 2;
      const sine = Math.hypot(wx, wy, wz);
      const scale = sine > 1e-9 ? Math.atan2(sine, (a + e + i - 1) / 2) / sine : a + e + i > 0 ? 1 : 1e9; // half a turn is as far off as possible
      gaps[row] = wx * scale; gaps[row + 1] = wy * scale; gaps[row + 2] = wz * scale;
      if (placed) {
        // Measured at the first hinge of the loop, not at the corner of the canvas.
        const { x, y, z } = turns[0].origin;
        const [px, py, pz] = [a * x + b * y + c * z + tx, d * x + e * y + f * z + ty, g * x + h * y + i * z + tz];
        gaps[row + 3] = (px - x) / EDGE; gaps[row + 4] = (py - y) / EDGE; gaps[row + 5] = (pz - z) / EDGE;
        // A turn moves the end of the loop around its own line.
        for (let n = 0; n < count; n += 1) {
          const [vx, vy, vz] = [slopes[n], slopes[count + n], slopes[2 * count + n]];
          const [rx, ry, rz] = [px - placed[n][0], py - placed[n][1], pz - placed[n][2]];
          slopes[3 * count + n] = (vy * rz - vz * ry) / EDGE;
          slopes[4 * count + n] = (vz * rx - vx * rz) / EDGE;
          slopes[5 * count + n] = (vx * ry - vy * rx) / EDGE;
        }
      }
      for (let k = row; k < row + size; k += 1) largest = Math.max(largest, Math.abs(gaps[k]));
    }
    return largest;
  }

  /** Factors slopes * slopes^T for the angles evaluated last. */
  private factor(held: boolean[], softness: number) {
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
  private keepClosed(move: Vector, held: boolean[]) {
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

  /** Closes all loops with small changes of angles, leaving the held ones as they are. Null if that leads nowhere. */
  private close(from: Vector, held: boolean[]): Vector | null {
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

  private createMove = () => Float64Array.from(this.hinges, () => this.random() - 0.5);

  /** Perpendicular unit changes that keep all rings closed. */
  private getFreeChanges(angles: Vector, held: boolean[]): Vector[] {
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

  /**
   * How the net can move at a random shape near `from`. Points that lie flat seem to leave more free than they do, so
   * every direction is tried out. Null if the random shapes lead nowhere.
   */
  private getMotionNear(from: Vector, held: boolean[]): Vector[] | null {
    let angles = from;
    for (let step = 0; step < 4; step += 1) {
      const move = this.createMove();
      this.evaluate(angles, new Float64Array(this.rows));
      this.factor(held, SOFTNESS);
      this.keepClosed(move, held);
      const longest = getLargest(move);
      if (longest < 1e-6) return null; // nothing moves here
      angles = this.close(angles.map((angle, k) => angle + move[k] * SAMPLE_FOLD / 2 / longest), held) ?? angles;
    }
    const changes = this.getFreeChanges(angles, held);
    for (let n = 0; n < 2; n += 1) {
      const move = new Float64Array(angles.length);
      changes.forEach(change => { const part = this.random() - 0.5; change.forEach((value, k) => { move[k] += part * value; }); });
      const scale = SMALL_FOLD / getLargest(move);
      const goal = angles.map((angle, k) => angle + scale * move[k]);
      const next = this.close(goal, held);
      if (!next || getLargest(next.map((angle, k) => angle - goal[k])) > SMALL_FOLD / 4) return null;
    }
    return changes;
  }

  private findMotions() {
    const { hinges, start, motions } = this;
    const begin = performance.now();
    const fixed = hinges.map(() => false);
    const isMoved = (index: number) => motions.some(motion => getPart(motion, index) > DEPENDENT);
    const isFlat = start.every(angle => angle === 0); // then every shape has a mirror image
    // Hinges that cannot turn at all make everything else look singular, so the rest is measured again without them.
    for (let hasNew = true; hasNew;) {
      hasNew = false;
      for (let n = 0; n < SAMPLES; n += 1) {
        const motion = this.getMotionNear(start, fixed);
        if (motion) motions.push(motion);
        else if (n > 0 && motions.length === 0) break;
      }
      // A flat net can go on in several ways. Each hinge that did not move yet is turned to find the way that moves it.
      for (let index = 0; index < hinges.length; index += 1) {
        if (fixed[index] || isMoved(index)) continue;
        const held = fixed.map((isFixed, k) => isFixed || k === index);
        let canTurn = false;
        for (const fold of isFlat ? [SAMPLE_FOLD, SAMPLE_FOLD / 5] : [SAMPLE_FOLD, -SAMPLE_FOLD, SAMPLE_FOLD / 5, -SAMPLE_FOLD / 5]) {
          if (performance.now() - begin > SEARCH_TIME) break;
          const turned = this.close(start.map((angle, k) => (k === index ? angle + fold : angle)), held);
          if (!turned) continue;
          canTurn = true;
          const motion = this.getMotionNear(turned, fixed);
          if (motion) motions.push(motion);
          if (isMoved(index)) break;
        }
        if (!canTurn) fixed[index] = hasNew = true;
      }
      if (motions.length > 0 || fixed.every(Boolean)) break;
    }
  }

  /** How many more angles have to be chosen, and which hinges can still be chosen. */
  getChoices(chosen: string[]): { left: number; isOpen: (id: string) => boolean } {
    const indices = chosen.map(id => this.hinges.indexOf(id));
    const rests = this.motions.flatMap(motion => {
      let rest = motion;
      for (const index of indices) {
        if (getPart(rest, index) <= DEPENDENT) return [];
        rest = hold(rest, index);
      }
      return [rest];
    });
    return {
      left: Math.max(0, ...rests.map(rest => rest.length)),
      isOpen: id => {
        const index = this.hinges.indexOf(id);
        return index >= 0 && !indices.includes(index) && rests.some(rest => getPart(rest, index) > DEPENDENT);
      }
    };
  }

  private getDistance(angles: Vector) {
    return angles.reduce((sum, angle, k) => sum + (angle - this.start[k]) ** 2, 0);
  }

  /** The shape with the held angles that is nearest to the present one, as far as small steps lead there. */
  private relax(from: Vector, held: boolean[], until: number): Vector {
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
  private tidy(angles: Vector, held: boolean[]): Vector {
    for (const limit of NEARLY_UNCHANGED) {
      const isBack = angles.map((angle, k) => (!held[k] && Math.abs(angle - this.start[k]) < limit ? 1 : 0));
      if (!isBack.includes(1)) return angles;
      const tidied = this.close(angles.map((angle, k) => (isBack[k] ? this.start[k] : angle)), held.map((isHeld, k) => isHeld || !!isBack[k]));
      if (tidied && getLargest(tidied.map((angle, k) => angle - angles[k])) < 2 * limit) return tidied;
    }
    return angles;
  }

  /** Turns the held hinges bit by bit from a closed shape to their goal, with smaller steps where it gets difficult. */
  private foldTo(from: Vector, goal: Vector, held: boolean[], until: number): Vector | null {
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
  private wander(from: Vector, size: number): Vector {
    const held = Array.from(from, () => false);
    const move = this.createMove();
    this.evaluate(from, new Float64Array(this.rows));
    this.factor(held, SOFTNESS);
    this.keepClosed(move, held);
    const longest = getLargest(move);
    return longest < 1e-6 ? from : this.close(from.map((angle, k) => angle + move[k] * size / longest), held) ?? from;
  }

  /**
   * Shapes with the chosen angles, the one nearest to the present shape first. If some angles are still free, each shape
   * is the nearest one around. Shapes are angles in degrees in the order of the hinges. `last` is the shape shown so
   * far: angles that are given one after another are followed from there.
   */
  solve(chosen: Map<string, number>, findsAll: boolean, last?: number[]): number[][] {
    const begin = performance.now();
    const until = begin + TIME_LIMIT;
    const { hinges, start } = this;
    const held = hinges.map(id => chosen.has(id));
    const goal = start.map((angle, k) => (held[k] ? wrap(chosen.get(hinges[k])! / toDegrees) : angle));
    const isComplete = this.getChoices([...chosen.keys()]).left === 0;
    const shapes: Vector[] = [];
    const add = (angles: Vector | null) => {
      if (!angles) return false;
      const shape = angles.map((angle, k) => (held[k] ? goal[k] : wrap(angle)));
      if (shapes.some(other => other.every((angle, k) => Math.abs(wrap(angle - shape[k])) < (isComplete ? SAME_SHAPE : SAME_FREE_SHAPE)))) return false;
      shapes.push(shape);
      return true;
    };
    const finish = (angles: Vector | null) => angles && this.tidy(isComplete ? angles : this.relax(angles, held, until), held);

    add(finish(this.foldTo(start, goal, held, until)));
    const shown = last && Float64Array.from(last, angle => angle / toDegrees);
    if (shown) add(finish(this.foldTo(shown, goal, held, until)));
    add(finish(this.close(goal, held))); // paper can get stuck on the way, although the shape exists
    if (findsAll || shapes.length === 0) {
      let lastNew = 0;
      for (let n = 1; n <= STARTS && n - lastNew < SETTLED && shapes.length < MAX_SHAPES; n += 1) {
        if (performance.now() > (shapes.length > 0 ? until : begin + LONG_TIME_LIMIT)) break;
        const kind = n % 4;
        const found = kind < 2
          ? this.foldTo(this.wander(shown && n % 8 < 4 ? shown : start, kind === 0 ? 0.3 : 0.8), goal, held, begin + LONG_TIME_LIMIT)
          : this.close(goal.map((angle, k) => (held[k] ? angle : kind === 2 ? angle + this.random() - 0.5 : (2 * this.random() - 1) * Math.PI)), held);
        if (add(finish(found))) lastNew = n;
      }
    }
    shapes.sort((a, b) => this.getDistance(a) - this.getDistance(b));
    // Faces that lie on each other are shown only if nothing else is possible.
    const open = shapes.filter(shape => shape.every((angle, k) => held[k] || Math.abs(angle) < Math.PI - FOLDED_BACK));
    return (open.length > 0 ? open : shapes).map(angles => (
      Array.from(angles, (angle, k) => (held[k] ? chosen.get(hinges[k])! : Math.abs(angle * toDegrees) < 1e-9 ? 0 : angle * toDegrees))
    ));
  }
}

let lastFold: { net: PolyNet; fold: RingFold } | null = null;

/** The rings that a hinge belongs to, or null if it can turn alone. */
export function getRingFold(net: PolyNet, hingeId: string): RingFold | null {
  if (!getRings(net).has(hingeId)) return null;
  if (lastFold?.net !== net || !lastFold.fold.hinges.includes(hingeId)) lastFold = { net, fold: new RingFold(net, hingeId) };
  return lastFold.fold;
}

/** Takes the part along the unit vector `direction` out of `row`. */
function remove(row: Vector, direction: Vector) {
  let sum = 0;
  for (let k = 0; k < row.length; k += 1) sum += row[k] * direction[k];
  for (let k = 0; k < row.length; k += 1) row[k] -= sum * direction[k];
}

const getSquare = (row: Vector) => { let sum = 0; for (const value of row) sum += value * value; return sum; };
const getLargest = (row: Vector) => { let largest = 0; for (const value of row) largest = Math.max(largest, Math.abs(value)); return largest; };

/** How much of a hinge can move in perpendicular unit changes, from 0 to 1. */
const getPart = (changes: Vector[], index: number) => changes.reduce((sum, change) => sum + change[index] ** 2, 0);

/** The changes that leave a hinge as it is, again perpendicular to each other. */
function hold(changes: Vector[], index: number): Vector[] {
  const length = Math.sqrt(getPart(changes, index));
  // A reflection after which only the first change moves the hinge.
  const mirror = changes.map(change => change[index]);
  mirror[0] += mirror[0] < 0 ? -length : length;
  const square = mirror.reduce((sum, value) => sum + value * value, 0);
  const mixed = new Float64Array(changes[0].length);
  changes.forEach((change, n) => change.forEach((value, k) => { mixed[k] += mirror[n] * value; }));
  return changes.slice(1).map((change, n) => {
    const kept = change.map((value, k) => value - 2 * mirror[n + 1] * mixed[k] / square);
    kept[index] = 0;
    return kept;
  });
}
