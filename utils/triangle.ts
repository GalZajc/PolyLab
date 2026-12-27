export const TRIANGLE_LENGTH_KEYS = ['a', 'b', 'c', 'ha', 'hb', 'hc'] as const;
export const TRIANGLE_ANGLE_KEYS = ['A', 'B', 'C'] as const;
export type TriangleKey = typeof TRIANGLE_LENGTH_KEYS[number] | typeof TRIANGLE_ANGLE_KEYS[number];
export type TriangleValues = Record<TriangleKey, number>;
export type TriangleGiven = Partial<Record<TriangleKey, number>>;

const RAD = Math.PI / 180;

export const isTriangleLength = (key: string) => (TRIANGLE_LENGTH_KEYS as readonly string[]).includes(key);

export function measureTriangle(a: number, b: number, c: number): TriangleValues | null {
  if (!(a > 0 && b > 0 && c > 0 && a + b > c && b + c > a && c + a > b)) return null;
  const angle = (opposite: number, p: number, q: number) =>
    Math.acos(Math.max(-1, Math.min(1, (p * p + q * q - opposite * opposite) / (2 * p * q)))) / RAD;
  const area = Math.sqrt((a + b + c) * (-a + b + c) * (a - b + c) * (a + b - c)) / 4;
  return { a, b, c, A: angle(a, b, c), B: angle(b, c, a), C: angle(c, a, b), ha: 2 * area / a, hb: 2 * area / b, hc: 2 * area / c };
}

function solveLinear3(m: number[][], r: number[]): number[] | null {
  const rows = m.map((row, i) => [...row, r[i]]);
  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 3; row += 1) if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    if (Math.abs(rows[pivot][col]) < 1e-14) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue;
      const factor = rows[row][col] / rows[col][col];
      for (let k = col; k < 4; k += 1) rows[row][k] -= factor * rows[col][k];
    }
  }
  return rows.map((row, i) => row[3] / row[i]);
}

/** Solves a triangle from any three independent values, at least one of them a length. */
export function solveTriangle(given: TriangleGiven): TriangleValues | null {
  const entries = Object.entries(given) as [TriangleKey, number][];
  if (entries.length !== 3 || entries.some(([, value]) => !(value > 0))) return null;
  const { a, b, c, A, B, C } = given;

  // Exact formulas for the usual cases, so that typed side lengths stay exact.
  if (a && b && c) return measureTriangle(a, b, c);
  const third = (p: number, q: number, angle: number) =>
    angle < 180 ? Math.sqrt(p * p + q * q - 2 * p * q * Math.cos(angle * RAD)) : 0;
  if (a && b && C) return measureTriangle(a, b, third(a, b, C));
  if (b && c && A) return measureTriangle(third(b, c, A), b, c);
  if (c && a && B) return measureTriangle(a, third(c, a, B), c);
  const side = a ?? b ?? c;
  if (side && [A, B, C].filter(Boolean).length === 2) {
    const angles = [A ?? 180 - B! - C!, B ?? 180 - A! - C!, C ?? 180 - A! - B!];
    if (angles.some(angle => angle <= 0)) return null;
    const scale = side / Math.sin(angles[a ? 0 : b ? 1 : 2] * RAD);
    return measureTriangle(a ?? scale * Math.sin(angles[0] * RAD), b ?? scale * Math.sin(angles[1] * RAD), c ?? scale * Math.sin(angles[2] * RAD));
  }

  // Everything else (heights, two sides and a non-included angle): Newton on the logarithms of the sides.
  const lengths = entries.filter(([key]) => isTriangleLength(key)).map(([, value]) => value);
  if (lengths.length === 0) return null;
  const size = Math.max(...lengths);
  const residual = (x: number[]) => {
    const measured = measureTriangle(Math.exp(x[0]), Math.exp(x[1]), Math.exp(x[2]));
    return measured && entries.map(([key, value]) =>
      isTriangleLength(key) ? Math.log(measured[key] / value) : (measured[key] - value) * RAD);
  };
  const norm = (r: number[]) => Math.hypot(...r);

  for (const angleA of [60, 90, 40, 20, 120, 150, 75, 8]) {
    for (const share of [0.5, 0.3, 0.7, 0.1, 0.9]) {
      const angles = [angleA, (180 - angleA) * share, (180 - angleA) * (1 - share)];
      let x = angles.map(angle => Math.log(1.3 * size * Math.sin(angle * RAD)));
      let r = residual(x);
      for (let iteration = 0; r && iteration < 60 && norm(r) > 1e-15; iteration += 1) {
        const step = 1e-7;
        const columns = [0, 1, 2].map(i => residual(x.map((value, k) => value + (k === i ? step : 0))));
        if (columns.some(column => !column)) break;
        const delta = solveLinear3([0, 1, 2].map(row => columns.map(column => (column![row] - r![row]) / step)), r.map(value => -value));
        if (!delta) break;
        let damping = 1;
        let next: number[] | null = null;
        let nextX = x;
        while (damping > 1e-4) {
          nextX = x.map((value, k) => value + damping * Math.max(-1, Math.min(1, delta[k])));
          next = residual(nextX);
          if (next && norm(next) < norm(r)) break;
          next = null;
          damping /= 2;
        }
        if (!next) break;
        x = nextX;
        r = next;
      }
      if (r && norm(r) < 1e-9) {
        const solved = x.map(Math.exp);
        return measureTriangle(a ?? solved[0], b ?? solved[1], c ?? solved[2]);
      }
    }
  }
  return null;
}
