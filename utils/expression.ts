// Typed numbers: 1/2, sqrt(3), 1,5 or, as in Mathematica, 2 Sqrt[3] and ArcCos[1/3].
// Beside the value they give the same expression for Mathematica, which the exact export needs.

export interface ExpressionResult {
  value: number;
  /** Mathematica InputForm, or null when digits are all that is known. */
  exact: string | null;
}

/** A decimal with this many digits was copied from a result and is not meant to be exact. */
const COPIED_DIGITS = 12;

const CONSTANTS: Record<string, [number, string]> = {
  pi: [Math.PI, 'Pi'],
  π: [Math.PI, 'Pi'],
  e: [Math.E, 'E'],
  degree: [Math.PI / 180, 'Degree'],
  '°': [Math.PI / 180, 'Degree'],
  goldenratio: [(1 + Math.sqrt(5)) / 2, 'GoldenRatio'],
  phi: [(1 + Math.sqrt(5)) / 2, 'GoldenRatio'],
  φ: [(1 + Math.sqrt(5)) / 2, 'GoldenRatio']
};

type Kind = 'plain' | 'angle' | 'inverse'; // takes an angle, gives an angle
const FUNCTIONS: Record<string, [(x: number) => number, string, Kind]> = {
  sqrt: [Math.sqrt, 'Sqrt', 'plain'],
  cbrt: [Math.cbrt, 'CubeRoot', 'plain'],
  cuberoot: [Math.cbrt, 'CubeRoot', 'plain'],
  abs: [Math.abs, 'Abs', 'plain'],
  exp: [Math.exp, 'Exp', 'plain'],
  log: [Math.log, 'Log', 'plain'],
  ln: [Math.log, 'Log', 'plain'],
  floor: [Math.floor, 'Floor', 'plain'],
  ceil: [Math.ceil, 'Ceiling', 'plain'],
  ceiling: [Math.ceil, 'Ceiling', 'plain'],
  round: [Math.round, 'Round', 'plain'],
  sin: [Math.sin, 'Sin', 'angle'],
  cos: [Math.cos, 'Cos', 'angle'],
  tan: [Math.tan, 'Tan', 'angle'],
  cot: [x => 1 / Math.tan(x), 'Cot', 'angle'],
  asin: [Math.asin, 'ArcSin', 'inverse'],
  arcsin: [Math.asin, 'ArcSin', 'inverse'],
  acos: [Math.acos, 'ArcCos', 'inverse'],
  arccos: [Math.acos, 'ArcCos', 'inverse'],
  atan: [Math.atan, 'ArcTan', 'inverse'],
  arctan: [Math.atan, 'ArcTan', 'inverse'],
  arccot: [x => Math.atan(1 / x), 'ArcCot', 'inverse']
};

// Results of Mathematica that only it can read, such as Root[...].
const knownResults = new Map<string, number>();

/** Takes a result of Mathematica and returns the text for a field, in degrees if the field holds an angle. */
export function acceptResult(text: string, value: number, isAngle: boolean): string {
  const exact = isAngle && looksLikeRadians(text) ? `(${text})/Degree` : text;
  const inField = exact === text ? value : value * 180 / Math.PI;
  rememberResult(exact, inField);
  return exact;
}

/** Makes a formula readable in every field, also one that only Mathematica understands. */
export function rememberResult(text: string, value: number) {
  const parsed = evaluateExact(text);
  if (!parsed || Math.abs(parsed.value - value) > 1e-9 * Math.max(1, Math.abs(value))) knownResults.set(text, value);
}

/** Trigonometry counts in radians. With inDegrees sin(30) means degrees, while Sin[...] stays as in Mathematica. */
export function evaluateExact(text: string, inDegrees = false): ExpressionResult | null {
  const source = text.trim().replace(/^(-?\d*),(\d+)$/, '$1.$2');
  if (!source) return null;
  const known = knownResults.get(source);
  if (known !== undefined) return { value: known, exact: source };
  try {
    const result = new Parser(source, inDegrees).parse();
    return Number.isFinite(result.value) ? result : null;
  } catch {
    return null;
  }
}

// An angle in Mathematica comes out in radians, unless it was divided by Degree or Pi on purpose.
const looksLikeRadians = (exact: string) =>
  /\bArc|\bPi\b|\bDegree\b/.test(exact) && !/\/\(?[^+\-/]*\b(?:Degree|Pi)\b|\b(?:Degree|Pi)\^\(-1\)/.test(exact);

const TOKEN = /\s*(?:(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?)|(\*\*|[-+*/^()[\],√×·÷])|([a-zπφ°]+))/iy;

class Parser {
  private readonly tokens: string[] = [];
  private position = 0;

  constructor(source: string, private readonly inDegrees: boolean) {
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.trimEnd().length) {
      const match = TOKEN.exec(source);
      if (!match) throw new Error('Unknown character');
      const [, number, operator, name] = match;
      this.tokens.push(number ?? ({ '**': '^', '×': '*', '·': '*', '÷': '/', '[': '(', ']': ')' }[operator] ?? operator) ?? name);
    }
  }

  parse(): ExpressionResult {
    const result = this.sum();
    if (this.position < this.tokens.length) throw new Error('Unexpected text');
    return result;
  }

  private take(...expected: string[]): string | null {
    const token = this.tokens[this.position];
    if (token === undefined || !expected.includes(token)) return null;
    this.position += 1;
    return token;
  }

  private sum(): ExpressionResult {
    let left = this.product();
    for (let sign = this.take('+', '-'); sign; sign = this.take('+', '-')) {
      const right = this.product();
      left = combine(sign === '+' ? left.value + right.value : left.value - right.value, [left, right], (a, b) => `(${a} ${sign} ${b})`);
    }
    return left;
  }

  private product(): ExpressionResult {
    let left = this.signed();
    while (this.position < this.tokens.length) {
      const operator = this.take('*', '/');
      // 2 Sqrt[3] and 2(1 + x) multiply without a sign.
      if (!operator && [')', ',', '+', '-', '^'].includes(this.tokens[this.position])) break;
      if (!operator && /^[\d.]/.test(this.tokens[this.position]) && /^[\d.]/.test(this.tokens[this.position - 1])) throw new Error('Two numbers in a row');
      const right = operator ? this.signed() : this.power();
      left = operator === '/'
        ? combine(left.value / right.value, [left, right], (a, b) => `(${a}/${b})`)
        : combine(left.value * right.value, [left, right], (a, b) => `(${a}*${b})`);
    }
    return left;
  }

  private signed(): ExpressionResult {
    if (this.take('+')) return this.signed();
    if (!this.take('-')) return this.power();
    const inner = this.signed();
    return combine(-inner.value, [inner], a => `(-${a})`);
  }

  private power(): ExpressionResult {
    const base = this.atom();
    if (!this.take('^')) return base;
    const exponent = this.signed(); // 2^3^2 = 2^(3^2)
    return combine(base.value ** exponent.value, [base, exponent], (a, b) => `(${a}^${b})`);
  }

  private atom(): ExpressionResult {
    const token = this.tokens[this.position++];
    if (token === undefined) throw new Error('Unexpected end');
    if (/^[\d.]/.test(token)) return parseNumber(token);
    if (token === '(') return this.closing(this.sum());
    if (token === '√') return apply(FUNCTIONS.sqrt, this.atom(), false);
    const name = token.toLowerCase();
    const inDegrees = this.inDegrees && name[0] === token[0];
    if (Object.hasOwn(CONSTANTS, name)) return { value: CONSTANTS[name][0], exact: CONSTANTS[name][1] };
    if (!this.take('(')) throw new Error(`Unknown name ${token}`);
    const argument = this.sum();
    if (name === 'pow' || name === 'power') {
      if (!this.take(',')) throw new Error('Two values expected');
      const exponent = this.closing(this.sum());
      return combine(argument.value ** exponent.value, [argument, exponent], (a, b) => `(${a}^${b})`);
    }
    if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`Unknown function ${token}`);
    return apply(FUNCTIONS[name], this.closing(argument), inDegrees);
  }

  private closing(result: ExpressionResult): ExpressionResult {
    if (!this.take(')')) throw new Error('Missing bracket');
    return result;
  }
}

function combine(value: number, parts: ExpressionResult[], write: (...texts: string[]) => string): ExpressionResult {
  const texts = parts.map(part => part.exact);
  return { value, exact: texts.includes(null) ? null : write(...(texts as string[])) };
}

function apply([compute, name, kind]: (typeof FUNCTIONS)[string], argument: ExpressionResult, inDegrees: boolean): ExpressionResult {
  if (!inDegrees || kind === 'plain') return combine(compute(argument.value), [argument], a => `${name}[${a}]`);
  return kind === 'angle'
    ? combine(compute(argument.value * Math.PI / 180), [argument], a => `${name}[${a}*Degree]`)
    : combine(compute(argument.value) * 180 / Math.PI, [argument], a => `(${name}[${a}]/Degree)`);
}

function parseNumber(token: string): ExpressionResult {
  const value = Number(token);
  const [digits, exponent = '0'] = token.toLowerCase().split('e');
  const [whole, fraction = ''] = digits.split('.');
  const significant = (whole + fraction).replace(/^0+/, '');
  if (fraction && significant.length >= COPIED_DIGITS) return { value, exact: null };
  const shift = Number(exponent) - fraction.length;
  if (Math.abs(shift) > 30) return { value, exact: null };
  const integer = significant || '0';
  return { value, exact: shift === 0 ? integer : shift > 0 ? integer + '0'.repeat(shift) : `(${integer}/1${'0'.repeat(-shift)})` };
}
