// The folds around one corner from which at most three are still unknown. Walking around the corner, every hinge is a
// turn around x by its fold and every face a turn around z by its angle, and together they have to be no turn at all.
// That is enough for three unknown folds: there are two ways, like a bump and a dent.

// ---- Parameters ----
const SETTLED = 2e-3;        // radians, gap that is accepted around a corner
const OUT_OF_REACH = 1e-4;   // by how much a cosine may be above 1
const UNDETERMINED = 1e-5;   // hinges in one line, which can share their fold in any way

type Matrix = number[]; // by rows

const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const transpose = (m: Matrix): Matrix => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const multiply = (a: Matrix, b: Matrix): Matrix => a.map((_, k) => {
  const [row, column] = [3 * Math.floor(k / 3), k % 3];
  return a[row] * b[column] + a[row + 1] * b[column + 3] + a[row + 2] * b[column + 6];
});
const turnX = (m: Matrix, angle: number): Matrix => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [m[0], m[1] * c + m[2] * s, m[2] * c - m[1] * s, m[3], m[4] * c + m[5] * s, m[5] * c - m[4] * s, m[6], m[7] * c + m[8] * s, m[8] * c - m[7] * s];
};
const turnZ = (m: Matrix, angle: number): Matrix => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [m[0] * c + m[1] * s, m[1] * c - m[0] * s, m[2], m[3] * c + m[4] * s, m[4] * c - m[3] * s, m[5], m[6] * c + m[7] * s, m[7] * c - m[6] * s, m[8]];
};
const inRange = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

/**
 * The possible folds for the unknown hinges (undefined in the list), in their order. Empty if the corner cannot be closed,
 * and null if that cannot be said yet. Hinge k comes before the face with angle k.
 */
export function foldCorner(folds: (number | undefined)[], angles: number[]): number[][] | null {
  const count = folds.length;
  const unknown = folds.flatMap((fold, k) => (fold === undefined ? [k] : []));
  if (unknown.length > 3) return null;
  /** From after hinge `from` until before hinge `until`. */
  const walk = (from: number, until: number): Matrix => {
    let m = turnZ(IDENTITY, -angles[from]);
    for (let k = (from + 1) % count; k !== until; k = (k + 1) % count) m = turnZ(turnX(m, folds[k]!), -angles[k]);
    return m;
  };
  const isNone = (m: Matrix) => Math.hypot(m[7] - m[5], m[2] - m[6], m[3] - m[1]) / 2 < SETTLED && m[0] + m[4] + m[8] > 1;
  if (unknown.length === 0) return isNone(turnX(walk(0, 0), folds[0]!)) ? [[]] : [];
  const parts = unknown.map((from, k) => walk(from, unknown[(k + 1) % unknown.length]));
  const order = (found: number[]) => found.map(inRange);
  if (unknown.length === 1) {
    const a = -Math.atan2(parts[0][7], parts[0][4]);
    return isNone(turnX(parts[0], a)) ? [order([a])] : [];
  }
  const last = transpose(parts[parts.length - 1]);
  // The folds before and after a middle part that has to become the last one, turned back
  const getOuter = (middle: Matrix) => {
    if (Math.hypot(last[3], last[6]) < UNDETERMINED || Math.hypot(last[1], last[2]) < UNDETERMINED) return null;
    return [Math.atan2(last[6], last[3]) - Math.atan2(middle[6], middle[3]), Math.atan2(middle[2], middle[1]) - Math.atan2(last[2], last[1])];
  };
  if (unknown.length === 2) {
    const outer = getOuter(parts[0]);
    if (!outer) return null;
    const [a, b] = outer;
    return isNone(multiply(turnX(IDENTITY, a), multiply(turnX(parts[0], b), parts[1]))) ? [order([a, b])] : [];
  }
  const [first, second] = parts;
  const along = first[1] * second[3] + first[2] * second[6];
  const across = first[2] * second[3] - first[1] * second[6];
  const reach = Math.hypot(along, across);
  if (reach < UNDETERMINED) return null;
  const cosine = (last[0] - first[0] * second[0]) / reach;
  if (Math.abs(cosine) > 1 + OUT_OF_REACH) return [];
  const half = Math.acos(Math.max(-1, Math.min(1, cosine)));
  const found: number[][] = [];
  for (const sign of half < 1e-6 || half > Math.PI - 1e-6 ? [1] : [1, -1]) {
    const b = Math.atan2(across, along) + sign * half;
    const outer = getOuter(multiply(turnX(first, b), second));
    if (!outer) return null;
    found.push(order([outer[0], b, outer[1]]));
  }
  return found;
}
