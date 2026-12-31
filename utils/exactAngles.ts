// Finds exact values of angles and lengths: the formula that was typed, or a short one that gives the same number.
import { Connection } from '../types';
import { evaluateExact, rememberResult } from './expression';
import { getExactAngle } from './exactNet';

// ---- Parameters ----
const DEGREE = Math.PI / 180;
const ROUND_DENOMINATOR = 16;  // degrees with at most this denominator are taken as typed
const ROUND_TOLERANCE = 1e-9;  // degrees
const COSINE_TOLERANCE = 1e-11;
const COEFFICIENT_LIMIT = 2e4; // for the product of the integers in a formula; more would fit any number by chance

const NUMBER = /^[-()\d/]+$/;
const DECIMAL = /^[-(]*\d+\/10+\)*$/; // 37.21 is kept as 3721/100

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

/** A short formula for a length. */
export function findLengthFormula(length: number): string | null {
  let formula = recognizeNumber(length);
  if (!formula) {
    const square = recognizeNumber(length * length);
    formula = square && `Sqrt[${square}]`;
  }
  return formula && Math.abs((evaluateExact(formula)?.value ?? NaN) - length) < COSINE_TOLERANCE * Math.max(1, length) ? formula : null;
}

/** A short formula for an angle in degrees. */
export function findDegreesFormula(degrees: number): string | null {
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

/** The fold angle in degrees as Mathematica input, or null if only its digits are known. A typed decimal such as 37.21 is no formula either. */
export function findAngleFormula(conn: Connection): string | null {
  const typed = getExactAngle(conn);
  const recognized = !typed || NUMBER.test(typed) ? findDegreesFormula(conn.foldAngle || 0) : null;
  if (recognized || !typed || DECIMAL.test(typed)) return recognized;
  const text = stripBrackets(typed);
  rememberResult(text, conn.foldAngle);
  return text;
}
