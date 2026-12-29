// Which fold angles are exact, by the rules of mathematica/ExactNet.wl but with ordinary numbers, so the answer comes at once.
// An angle is exact if it was typed as a formula, if a short formula gives it, or if corners that meet in 3D leave it no freedom.
import { Connection, Point3D, PolyNet } from '../types';
import { evaluateExact, rememberResult } from './expression';
import { getExactAngle, hasExactShape } from './exactNet';
import { applyMatrix4, compute3DLayout, getConnectedComponent, normalize3 } from './math';

// ---- Parameters ----
const DEGREE = Math.PI / 180;
const EDGE_LENGTH = 60;
const ROUND_DENOMINATOR = 16;  // degrees with at most this denominator are taken as typed
const ROUND_TOLERANCE = 1e-9;  // degrees
const COSINE_TOLERANCE = 1e-11;
const COEFFICIENT_LIMIT = 2e4; // for the product of the integers in a formula; more would fit any number by chance
const MEET_TOLERANCE = 1e-4;   // corners this close meet
const SAME_ANGLE = 1e-7;       // radians; equal angles of one body share one unknown
const COPIED_ANGLE = 1e-12;    // radians; angles this close in different bodies are copies of one number
const MAX_UNKNOWNS = 150;
const RANK_TOLERANCE = 1e-5;  // a smaller new direction is a rounding error
const HELD_TOLERANCE = 1e-8;  // square of the part of an angle that is still free

export interface ExactAngle {
  /** Degrees as Mathematica input, or null when only the meeting corners define the angle. */
  text: string | null;
}

// ---------------- Formulas ----------------

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** p/q or (p + q Sqrt[n])/r with small integers. */
function recognizeNumber(y: number): string | null {
  for (let q = 1; q <= 300; q++) {
    const p = Math.round(y * q);
    if (Math.abs(y - p / q) < COSINE_TOLERANCE && (1 + Math.abs(p)) * q < COEFFICIENT_LIMIT) return q === 1 ? `${p}` : `${p}/${q}`;
  }
  let best: [number, number, number] | null = null;
  let bestSize = COEFFICIENT_LIMIT;
  for (let a = 1; 2 * (1 + a) < bestSize; a++) {
    const square = a * y * y;
    const limit = Math.floor(bestSize / (2 * (1 + a)));
    for (let b = -limit; b <= limit; b++) {
      const sum = square + b * y;
      const c = -Math.round(sum);
      if (Math.abs(sum + c) > COSINE_TOLERANCE) continue;
      const size = (1 + a) * (1 + Math.abs(b)) * (1 + Math.abs(c));
      if (size < bestSize) { bestSize = size; best = [a, b, c]; }
    }
  }
  if (!best) return null;
  const [a, b, c] = best;
  let rest = b * b - 4 * a * c;
  if (rest <= 0) return null;
  let factor = 1;
  for (let p = 2; p * p <= rest; p++) while (rest % (p * p) === 0) { rest /= p * p; factor *= p; }
  const common = gcd(gcd(b, factor), 2 * a);
  const whole = -b / common || 0;
  const roots = (Math.abs((-b + factor * Math.sqrt(rest)) / (2 * a) - y) < Math.abs((-b - factor * Math.sqrt(rest)) / (2 * a) - y) ? 1 : -1) * factor / common;
  const root = `${Math.abs(roots) === 1 ? '' : `${Math.abs(roots)}*`}Sqrt[${rest}]`;
  const top = whole === 0 ? `${roots < 0 ? '-' : ''}${root}` : `${whole}${roots < 0 ? '-' : '+'}${root}`;
  const bottom = 2 * a / common;
  return bottom === 1 ? top : `${whole === 0 ? top : `(${top})`}/${bottom}`;
}

const formulas = new Map<number, string | null>();

/** A short formula for an angle in degrees. */
function findFormula(degrees: number): string | null {
  const known = formulas.get(degrees);
  if (known !== undefined) return known;
  let formula: string | null = null;
  for (let q = 1; q <= ROUND_DENOMINATOR && !formula; q++) {
    const p = Math.round(degrees * q);
    if (Math.abs(degrees - p / q) < ROUND_TOLERANCE) formula = q === 1 ? `${p}` : `${p}/${q}`;
  }
  if (!formula) {
    const cosine = Math.cos(degrees * DEGREE);
    let inside = recognizeNumber(cosine);
    if (!inside) {
      const square = recognizeNumber(cosine * cosine);
      if (square) inside = `${cosine < 0 ? '-' : ''}Sqrt[${square}]`;
    }
    formula = inside && `${degrees < 0 ? '-' : ''}ArcCos[${inside}]/Degree`;
    if (formula && !(Math.abs((evaluateExact(formula)?.value ?? NaN) - degrees) < ROUND_TOLERANCE)) formula = null;
  }
  if (formulas.size > 1000) formulas.clear();
  formulas.set(degrees, formula);
  return formula;
}

const stripBrackets = (text: string): string => {
  if (!text.startsWith('(') || !text.endsWith(')')) return text;
  let depth = 0;
  for (let i = 0; i < text.length - 1; i++) {
    depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
    if (depth === 0) return text;
  }
  return stripBrackets(text.slice(1, -1));
};

/** The typed formula, or a recognized one. */
function getFormula(conn: Connection): string | null {
  const typed = getExactAngle(conn);
  if (!typed) return findFormula(conn.foldAngle || 0);
  const digits = String(conn.foldAngle);
  if (evaluateExact(digits)?.exact) return digits;
  const text = stripBrackets(typed);
  rememberResult(text, conn.foldAngle);
  return text;
}

// ---------------- Angles that meeting corners determine ----------------

/** One body: the directions in which its angles are held, as an orthonormal basis with one coordinate per unknown angle. */
class Body {
  private readonly hinges: Connection[];
  private readonly classes: number[]; // the unknown angles, without sign, in radians
  private readonly held: Float64Array[] = [];
  private readonly closes: boolean = false;

  constructor(net: PolyNet, faceId: string) {
    const ids = getConnectedComponent(net, faceId);
    const connections = net.connections.filter(conn => ids.has(conn.faceAId) && ids.has(conn.faceBId));
    this.hinges = connections;
    this.classes = connections.map(conn => Math.abs(conn.foldAngle || 0) * DEGREE).sort((a, b) => a - b)
      .filter((angle, i, all) => i === 0 || angle - all[i - 1] >= SAME_ANGLE);
    const count = this.classes.length;
    if (count === 0 || count > MAX_UNKNOWNS || ![...ids].every(id => hasExactShape(net.faces[id].def))) return;
    this.closes = true;

    // How every face moves when an unknown grows: a turn w and a shift v per unknown, so that a point p moves by w x p + v.
    const { matrices } = compute3DLayout(net, faceId);
    const byFace = new Map<string, Connection[]>();
    connections.forEach(conn => [conn.faceAId, conn.faceBId].forEach(id => byFace.set(id, [...(byFace.get(id) || []), conn])));
    const motions = new Map<string, Float64Array>([[faceId, new Float64Array(6 * count)]]);
    const queue = [faceId];
    for (const parentId of queue) {
      for (const conn of byFace.get(parentId) || []) {
        const [childId, edge] = conn.faceAId === parentId ? [conn.faceBId, conn.edgeAIndex] : [conn.faceAId, conn.edgeBIndex];
        if (motions.has(childId)) continue;
        const { vertices } = net.faces[parentId].def;
        const [from, to] = [vertices[edge], vertices[(edge + 1) % vertices.length]].map(point => applyMatrix4({ ...point, z: 0 }, matrices[parentId]));
        const axis = normalize3({ x: to.x - from.x, y: to.y - from.y, z: to.z - from.z });
        const sign = (conn.foldAngle || 0) < 0 ? -1 : 1;
        const motion = motions.get(parentId)!.slice();
        const at = 6 * this.classOf(conn);
        [axis.x, axis.y, axis.z, from.y * axis.z - from.z * axis.y, from.z * axis.x - from.x * axis.z, from.x * axis.y - from.y * axis.x]
          .forEach((value, i) => { motion[at + i] += sign * value; });
        motions.set(childId, motion);
        queue.push(childId);
      }
    }

    // Corners that meet have to move together. Those joined by a hinge always do and add nothing.
    const cells = new Map<string, { point: Point3D; motion: Float64Array }[]>();
    motions.forEach((motion, id) => net.faces[id].def.vertices.forEach(vertex => {
      if (this.held.length === count) return;
      const point = applyMatrix4({ ...vertex, z: 0 }, matrices[id]);
      const [x, y, z] = [point.x, point.y, point.z].map(Math.floor);
      for (let i = 0; i < 27; i++) {
        const other = cells.get(`${x + i % 3 - 1},${y + Math.floor(i / 3) % 3 - 1},${z + Math.floor(i / 9) - 1}`)
          ?.find(corner => Math.hypot(corner.point.x - point.x, corner.point.y - point.y, corner.point.z - point.z) < MEET_TOLERANCE);
        if (!other) continue;
        if (other.motion !== motion) this.holdTogether(point, motion, other.motion);
        return;
      }
      const key = `${x},${y},${z}`;
      cells.set(key, [...(cells.get(key) || []), { point, motion }]);
    }));
  }

  /** Whether the corners determine this angle, with the help of the other angles that are exact by themselves. */
  determines(angle: number, isExactElsewhere: (angle: number) => boolean = () => false): boolean {
    if (!this.closes || this.held.length === 0) return false;
    const target = this.classes.findIndex(value => Math.abs(value - Math.abs(angle) * DEGREE) < SAME_ANGLE);
    if (target < 0) return false;
    const held = [...this.held];
    if (this.isHeld(target, held)) return true;
    const tried = new Set([target]);
    for (const hinge of this.hinges) {
      const index = this.classOf(hinge);
      if (tried.has(index)) continue;
      tried.add(index);
      if (this.isHeld(index, held)) continue;
      if (getExactAngle(hinge) || findFormula(hinge.foldAngle || 0) || isExactElsewhere(hinge.foldAngle)) addDirection(held, this.unit(index));
    }
    return this.isHeld(target, held);
  }

  private classOf(conn: Connection): number {
    const angle = Math.abs(conn.foldAngle || 0) * DEGREE;
    let best = 0;
    this.classes.forEach((value, i) => { if (Math.abs(value - angle) < Math.abs(this.classes[best] - angle)) best = i; });
    return best;
  }

  private unit(index: number): Float64Array {
    const row = new Float64Array(this.classes.length);
    row[index] = 1;
    return row;
  }

  private isHeld(index: number, held: Float64Array[]): boolean {
    return 1 - held.reduce((sum, row) => sum + row[index] ** 2, 0) < HELD_TOLERANCE;
  }

  private holdTogether({ x, y, z }: Point3D, a: Float64Array, b: Float64Array) {
    const rows = [0, 1, 2].map(() => new Float64Array(this.classes.length));
    for (let i = 0; i < this.classes.length; i++) {
      const [wx, wy, wz, vx, vy, vz] = [0, 1, 2, 3, 4, 5].map(k => (a[6 * i + k] - b[6 * i + k]) / EDGE_LENGTH);
      rows[0][i] = wy * z - wz * y + vx;
      rows[1][i] = wz * x - wx * z + vy;
      rows[2][i] = wx * y - wy * x + vz;
    }
    rows.forEach(row => addDirection(this.held, row));
  }
}

/** Adds the part of a row that the basis does not contain yet. */
function addDirection(basis: Float64Array[], row: Float64Array) {
  for (let pass = 0; pass < 2; pass++) { // the second pass removes the rounding errors of the first
    basis.forEach(other => {
      let along = 0;
      for (let i = 0; i < row.length; i++) along += row[i] * other[i];
      for (let i = 0; i < row.length; i++) row[i] -= along * other[i];
    });
  }
  const length = Math.hypot(...row);
  if (length > RANK_TOLERANCE) basis.push(row.map(value => value / length));
}

/** The exact form of a fold angle, or null if it is only a number. */
export function findExactAngle(net: PolyNet, conn: Connection): ExactAngle | null {
  const text = getFormula(conn);
  if (text) return { text };
  const bodies = new Map<string, Body>();
  const bodyOf = (faceId: string) => {
    const known = bodies.get(faceId);
    if (known) return known;
    const body = new Body(net, faceId);
    getConnectedComponent(net, faceId).forEach(id => bodies.set(id, body));
    return body;
  };
  const own = bodyOf(conn.faceAId);
  // A copy of an angle that another body determines is exact too.
  const isExactElsewhere = (angle: number) => net.connections.some(other => (
    Math.abs(Math.abs(other.foldAngle || 0) - Math.abs(angle)) * DEGREE < COPIED_ANGLE
    && bodyOf(other.faceAId) !== own && bodyOf(other.faceAId).determines(angle)
  ));
  return own.determines(conn.foldAngle, isExactElsewhere) || isExactElsewhere(conn.foldAngle) ? { text: null } : null;
}
