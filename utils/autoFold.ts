// The automatic magnet: folds a whole net into a closed polyhedron. First it looks for ways to glue the open edges in
// pairs so that a sphere arises, then for the angles of the hinges, with the faces staying flat. A convex polyhedron
// comes first; only if there is none, others that do not run through themselves are looked for.
// As soon as a corner is closed from which at most three folds are unknown, these follow from the others, mostly in two
// ways. So the folds spread from corner to corner while the edges are still being glued, and a wrong gluing shows early.
// Only the folds that are left in the end are looked for all at once.
import { PolyNet } from '../types';
import { foldCorner } from './cornerFold';
import { getConnectedComponent, getPolygonSignedArea } from './math';

// ---- Parameters ----
const LENGTH_TOLERANCE = 1e-3;     // an ordinary edge is 60 long
const ANGLE_TOLERANCE = 1e-5;      // radians, between sums of angles
const KNOWN_TOLERANCE = 1e-3;      // radians, between the folds that two corners ask for
const CONVEX_TIME = 20000;         // ms, for finding a convex polyhedron,
const OTHERS_TIME = 1000;          // ms, for finding another one after the first,
const FLAT_TIME = 6000;            // ms, for one that also has corners in the middle of flat parts,
const NONCONVEX_TIME = 20000;      // ms, and for a polyhedron that is not convex
const NONCONVEX_OTHERS_TIME = 4000;
const SHOWN_AFTER = 500;           // ms after the first polyhedron the best one so far is shown, while others are still looked for
const MAX_SHAPES = 6;
const MAX_TURN = 4 * Math.PI;      // angles around a corner that is not convex
const MAX_SUMS = 20000;            // different sums of angles that are listed
const CONVEX_STARTS = 4;
const NONCONVEX_STARTS = 2;        // at first, and if there are no more gluings
const MAX_STARTS = 1000;
const OUTWARDS = { threeFaces: 0.85, beyondFullTurn: 0.3, others: 0.7 }; // share of the attempts in which a hinge starts that way
const GLUING_SHARE = 0.5;          // of the time at most for finding gluings, the rest for more attempts
const MAX_GLUINGS = 20000;
const FIRST_TURN = 300;            // ms, for each of the two ways to search
const MAX_STEPS = 60;
const CLOSED = 1e-10;              // gap around a corner, radians,
const CLOSED_ENOUGH = 3e-5;        // and what is accepted if the lengths are not exact
const FOLDED_BACK = 1e-3;          // radians from a fold where one face lies on another
const TOUCH = 1e-4;                // of an edge; faces may come this close without running through each other

export interface ClosedShapes {
  /** Fold angles in degrees by connection, the best shape first. */
  shapes: Record<string, number>[];
  isConvex: boolean;
  /** Not everything was tried. */
  isCut: boolean;
  /** The search goes on. The shapes so far stay the first ones. */
  isGoingOn?: boolean;
  problem?: 'holes' | 'lengths';
}

type Round = 'convex' | 'flat' | 'nonconvex';

/** An open border of the net. Corner k is the one where edge k starts. */
interface Border {
  edges: number[];
  sums: number[];
  counts: number[];
  /** The edge with the fewest partners, and these. */
  choice?: { edge: number; partners: number[] };
}

/** A way to glue all edges. Its folds are numbered by edge. */
interface Gluing {
  mates: number[];
  edgeOf: Int32Array;
  loops: CornerLoop[];
  guess: Float64Array;
  /** How likely every edge folds outwards. */
  outwards: Float64Array;
  /** Edges with the same number fold to the same side. */
  groups: Int32Array;
  /** Folds that are settled already. */
  settled: (number | undefined)[];
}

const TWO_PI = 2 * Math.PI;

class Gluer {
  private readonly faces: { id: string; points: { x: number; y: number }[]; first: number }[] = [];
  private readonly next: number[] = [];        // the next side of the same face, counterclockwise
  private readonly angles: number[] = [];      // of the corner where a side starts
  private readonly lengthClasses: number[] = [];
  private readonly lengths: number[] = [];
  private readonly mates: number[] = [];       // the side on the other side of an edge, or -1
  private readonly hinges: { id: string; side: number; sign: number }[] = [];
  private borders: Border[] = [];
  private closedCount = 0;
  private closedDeficit = 0;
  private sideCount = 0;
  private cornerCount = 0;                     // corners of faces around closed corners
  private vertexCount = 0;
  private sums: number[] = [0];                // what a corner can still get, ascending
  private leastDeficit = 0;
  private known: number[] = [];                // folds that corners of three faces ask for, by side
  private readonly corners: number[][] = [];   // the closed ones, as the sides around them
  private readonly cornerOf: number[] = [];    // by side
  private folds: (number | undefined)[] = [];  // that are settled, by side
  private readonly trail: number[] = [];       // sides in the order in which they were settled
  private waiting: number[] = [];              // corners to look at again
  private detours = Infinity;                  // that are still allowed
  private isTrusting = false;                  // the way to search, see searchInTurns
  private isShort = false;                     // something was left out for want of detours
  private gluings: Gluing[] = [];
  private round: Round = 'convex';
  private until = 0;
  private seed = 1;
  private isCut = false;
  private found: { folds: number[]; volume: number }[] = [];
  private tried = new Set<string>();
  private firstFoundAt = 0;
  private shownCount = 0;                      // of the polyhedra that are already shown

  constructor(private readonly net: PolyNet, faceIds: string[], private readonly onFirst?: (shapes: ClosedShapes) => void) {
    const sideOf = new Map<string, number>();
    const orientation = new Map<string, number>();
    const classes: number[] = [];
    faceIds.forEach(id => {
      const { vertices } = net.faces[id].def;
      const isTurned = getPolygonSignedArea(vertices) < 0;
      const count = vertices.length;
      const order = vertices.map((_, k) => (isTurned ? count - 1 - k : k));
      const points = order.map(k => vertices[k]);
      const first = this.next.length;
      this.faces.push({ id, points, first });
      orientation.set(id, isTurned ? -1 : 1);
      points.forEach((p, k) => {
        const [q, r] = [points[(k + 1) % count], points[(k + count - 1) % count]];
        // Side k of the original runs from corner k to k + 1, also if it is walked backwards here.
        sideOf.set(`${id}:${isTurned ? (order[k] + count - 1) % count : k}`, first + k);
        const turn = Math.atan2((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x), (q.x - p.x) * (r.x - p.x) + (q.y - p.y) * (r.y - p.y));
        const length = Math.hypot(q.x - p.x, q.y - p.y);
        let lengthClass = classes.findIndex(other => Math.abs(other - length) < LENGTH_TOLERANCE);
        if (lengthClass < 0) lengthClass = classes.push(length) - 1;
        this.next.push(first + (k + 1) % count);
        this.angles.push(turn < 0 ? turn + TWO_PI : turn);
        this.lengths.push(length);
        this.lengthClasses.push(lengthClass);
        this.mates.push(-1);
      });
    });
    const isHere = new Set(faceIds);
    net.connections.forEach(({ id, faceAId, faceBId, edgeAIndex, edgeBIndex }) => {
      if (!isHere.has(faceAId)) return;
      const [a, b] = [sideOf.get(`${faceAId}:${edgeAIndex}`)!, sideOf.get(`${faceBId}:${edgeBIndex}`)!];
      this.mates[a] = b;
      this.mates[b] = a;
      this.hinges.push({ id, side: a, sign: orientation.get(faceAId)! });
    });
    this.sideCount = this.next.length;
  }

  solve(): ClosedShapes {
    const problem = this.prepare();
    if (problem) return { shapes: [], isConvex: false, isCut: false, problem };
    const rounds: [Round, number, number][] = [['convex', CONVEX_TIME, OTHERS_TIME], ['flat', FLAT_TIME, OTHERS_TIME], ['nonconvex', NONCONVEX_TIME, NONCONVEX_OTHERS_TIME]];
    for (const [round, time, othersTime] of rounds) {
      this.start(round, time);
      this.isCut = false;
      const end = this.until;
      if (round === 'nonconvex') this.until -= (1 - GLUING_SHARE) * time;
      if (round === 'nonconvex') this.searchInTurns(othersTime, end);
      else this.search(othersTime);
      if (round === 'nonconvex' && this.found.length === 0) {
        this.until = end;
        this.tryAgain(othersTime);
      }
      if (this.found.length === 0) continue;
      return this.getShapes();
    }
    return { shapes: [], isConvex: false, isCut: this.isCut };
  }

  /** What is found, the largest first, but after those that are already shown. */
  private getShapes(): ClosedShapes {
    this.found = [...this.found.slice(0, this.shownCount), ...this.found.slice(this.shownCount).sort((a, b) => b.volume - a.volume)];
    const shapes = this.found.map(({ folds }) => Object.fromEntries(this.hinges.map(({ id, side, sign }) => [id, sign * folds[side] * 180 / Math.PI])));
    return { shapes, isConvex: this.round !== 'nonconvex', isCut: this.isCut };
  }

  private showFirst() {
    if (!this.onFirst || this.shownCount > 0 || this.found.length === 0 || performance.now() < this.firstFoundAt + SHOWN_AFTER) return;
    const shapes = this.getShapes();
    this.shownCount = this.found.length;
    this.onFirst({ ...shapes, isGoingOn: true });
  }

  private prepare(): ClosedShapes['problem'] {
    const { next, mates, angles, sideCount } = this;
    const open = mates.flatMap((mate, side) => (mate < 0 ? [side] : []));
    const counts = new Map<number, number>();
    open.forEach(side => counts.set(this.lengthClasses[side], (counts.get(this.lengthClasses[side]) ?? 0) + 1));
    if ([...counts.values()].some(count => count % 2 === 1)) return 'lengths';

    const isSeen = new Uint8Array(sideCount);
    open.forEach(start => {
      if (isSeen[start]) return;
      const border: Border = { edges: [], sums: [], counts: [] };
      let side = start;
      do {
        isSeen[side] = 1;
        let [sum, count] = [0, 0];
        let after = next[side];
        for (;;) {
          sum += angles[after];
          count += 1;
          if (mates[after] < 0) break;
          after = next[mates[after]];
        }
        border.edges.push(after);
        border.sums.push(sum);
        border.counts.push(count);
        side = after;
      } while (side !== start);
      this.borders.push(border);
    });
    // Corners that are closed already
    const openCorners = this.borders.reduce((sum, { counts: list }) => sum + list.reduce((a, b) => a + b, 0), 0);
    const isInner = (corners: number[]) => { // the walk around it came back
      const mate = mates[corners[corners.length - 1]];
      return mate >= 0 && next[mate] === corners[0];
    };
    this.getCornersOfVertices().filter(isInner).forEach(corners => {
      this.closedCount += 1;
      this.closedDeficit += TWO_PI - corners.reduce((sum, side) => sum + angles[side], 0);
      this.cornerCount += corners.length;
      this.addCorner(corners);
    });
    const edgeCount = sideCount / 2;
    this.vertexCount = edgeCount - this.faces.length + 2;
    // A sphere with holes: all corners on the borders count once.
    const borderCorners = this.borders.reduce((sum, { edges }) => sum + edges.length, 0);
    const edgesNow = (sideCount + open.length) / 2;
    const isSphere = this.closedCount + borderCorners - edgesNow + this.faces.length + this.borders.length === 2 && openCorners + this.cornerCount === sideCount;
    return isSphere ? undefined : 'holes';
  }

  /** The corners of faces around every vertex, in the order in which one walks around it. Open ones stop at the border. */
  private getCornersOfVertices(): number[][] {
    const { mates, next, sideCount } = this;
    const isSeen = new Uint8Array(sideCount);
    const vertices: number[][] = [];
    for (let start = 0; start < sideCount; start += 1) {
      if (isSeen[start]) continue;
      const corners: number[] = [];
      for (let side = start; side >= 0 && !isSeen[side]; side = mates[side] < 0 ? -1 : next[mates[side]]) {
        isSeen[side] = 1;
        corners.push(side);
      }
      vertices.push(corners);
    }
    return vertices;
  }

  private start(round: Round, time: number) {
    this.round = round;
    this.isTrusting = false;
    this.detours = Infinity;
    this.until = performance.now() + time;
    this.known = [];
    this.gluings = [];
    this.found = [];
    this.tried.clear();
    this.borders.forEach(border => { border.choice = undefined; });
    // All sums of corners that could still come to a vertex
    const different: number[] = [];
    this.angles.forEach(angle => { if (!different.some(other => Math.abs(other - angle) < ANGLE_TOLERANCE)) different.push(angle); });
    const limit = this.getLimit();
    let sums = [0];
    for (const angle of different) {
      for (let k = 0; k < sums.length && sums.length < MAX_SUMS; k += 1) if (sums[k] + angle <= limit) sums.push(sums[k] + angle);
      sums.sort((a, b) => a - b);
      sums = sums.filter((sum, k) => k === 0 || sum - sums[k - 1] > ANGLE_TOLERANCE);
    }
    this.sums = round === 'nonconvex' || sums.length >= MAX_SUMS ? [] : sums;
    this.leastDeficit = this.getLeastDeficit(0);
    this.folds = new Array(this.sideCount).fill(undefined);
    this.trail.length = 0;
    this.waiting = this.corners.map((_, k) => k);
  }

  private getLimit() {
    return this.round === 'convex' ? TWO_PI - 1e-4 : this.round === 'flat' ? TWO_PI + ANGLE_TOLERANCE : MAX_TURN;
  }

  /** What is missing to a full turn at least when a corner with this sum is closed. */
  private getLeastDeficit(sum: number): number {
    const { sums } = this;
    if (sums.length === 0) return this.round === 'nonconvex' ? -Infinity : 0;
    const room = this.getLimit() - sum;
    let [low, high] = [0, sums.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (sums[middle] <= room) low = middle;
      else high = middle - 1;
    }
    return TWO_PI - sum - sums[low];
  }

  private getSlack() {
    return this.round === 'nonconvex' || this.leastDeficit <= 0 ? Infinity : 2 * TWO_PI - this.closedDeficit - (this.vertexCount - this.closedCount) * this.leastDeficit + 1e-4;
  }

  /** The open corner could still become part of the polyhedron. */
  private canStay(sum: number, slack: number) {
    return sum <= this.getLimit() && (slack === Infinity || this.getLeastDeficit(sum) - this.leastDeficit <= slack);
  }

  private canClose(sum: number, count: number, slack: number) {
    return count >= 3 && sum <= this.getLimit() && (slack === Infinity || TWO_PI - sum - this.leastDeficit <= slack);
  }

  private getPartners(border: Border, first: number, most: number, slack: number): number[] {
    const { edges, sums, counts } = border;
    const { lengthClasses } = this;
    const size = edges.length;
    const partners: number[] = [];
    // Between two glued edges every length has to occur in pairs.
    const odd = new Set<number>();
    for (let step = 1; step < size; step += 1) {
      const second = (first + step) % size;
      const lengthClass = lengthClasses[edges[second]];
      if (odd.size === 0 && lengthClass === lengthClasses[edges[first]]) {
        const [innerStart, outerStart] = [(first + 1) % size, (second + 1) % size];
        const isInnerFine = step === 1 ? this.canClose(sums[second], counts[second], slack) : this.canStay(sums[innerStart] + sums[second], slack);
        const isOuterFine = isInnerFine && (step === size - 1 ? this.canClose(sums[first], counts[first], slack) : this.canStay(sums[first] + sums[outerStart], slack));
        if (isOuterFine) {
          partners.push(second);
          if (partners.length >= most) return partners;
        }
      }
      if (odd.has(lengthClass)) odd.delete(lengthClass);
      else odd.add(lengthClass);
    }
    return partners;
  }

  private getChoice(border: Border, slack: number): NonNullable<Border['choice']> {
    if (border.choice) return border.choice;
    let best: Border['choice'];
    for (let edge = 0; edge < border.edges.length; edge += 1) {
      const partners = this.getPartners(border, edge, best ? best.partners.length : Infinity, slack);
      if (!best || partners.length < best.partners.length) best = { edge, partners };
      if (partners.length <= 1) break;
    }
    // With less slack later, some of these partners fall away. That only costs time.
    border.choice = best!;
    return best!;
  }

  /**
   * Two ways to search in turn, each time for longer, because either can get lost where the other is quick. One tries the
   * edge with the fewest partners and everything that follows from it. The other goes where most is known and trusts the
   * first impression, so gluings that often go against it come later.
   */
  private searchInTurns(othersTime: number, lastEnd: number) {
    let end = this.until;
    let allowed = 0;
    for (let time = FIRST_TURN; ; time *= 2) {
      for (const isTrusting of [true, false]) {
        this.isTrusting = isTrusting;
        const turnEnd = Math.min(end, performance.now() + time);
        do {
          this.until = turnEnd;
          this.isCut = false;
          this.isShort = false;
          this.detours = isTrusting ? allowed : Infinity;
          this.gluings = [];
          this.waiting = this.corners.map((_, k) => k);
          this.search(othersTime);
          if (this.found.length > 0 && this.isShort && !this.isCut) { // the other way also finds all others
            this.isTrusting = false;
            this.isShort = false;
            this.detours = Infinity;
            this.waiting = this.corners.map((_, k) => k);
            this.search(othersTime);
          }
          if (this.found.length > 0 || (!this.isCut && !this.isShort)) return; // or there is nothing
          if (!this.isCut) allowed = Math.max(1, 2 * allowed);
        } while (!this.isCut);
        if (performance.now() >= end && this.gluings.length === 0) end = lastEnd;
        if (performance.now() >= end) return;
      }
    }
  }

  /** What is known about the corner that closes when an edge is glued to the next one. Null if it cannot be closed. */
  private judge({ edges }: Border, edge: number): { unknown: number; isFlat: boolean } | null {
    const { mates, next, angles, folds } = this;
    const [a, b] = [edges[edge], edges[(edge + 1) % edges.length]];
    const sides = [b];
    for (let side = next[a]; side !== b; side = next[mates[side]]) sides.push(side);
    const list = sides.map(side => folds[side]);
    const unknown = list.reduce<number>((sum, fold) => sum + Number(fold === undefined), 0);
    if (unknown > 3) return { unknown, isFlat: false };
    const ways = foldCorner(list, sides.map(side => angles[next[side === b ? a : mates[side]]]));
    if (!ways) return { unknown, isFlat: true };
    const possible = ways.filter(way => way.every(fold => Math.abs(fold) < Math.PI - FOLDED_BACK));
    return possible.length === 0 ? null : { unknown, isFlat: possible.every(way => way.some(fold => Math.abs(fold) < FOLDED_BACK)) };
  }

  /** The edge that closes the corner about which most is known when it is glued to the next one. */
  private getPlainest(slack: number): { index: number; edge: number; partners: number[] } | null {
    const { borders } = this;
    let best: { index: number; edge: number } | null = null;
    let least = 4;
    let fullest = 0;
    borders.forEach((border, index) => border.edges.forEach((a, edge) => {
      const { edges, sums, counts } = border;
      const second = (edge + 1) % edges.length;
      if (second === edge || this.lengthClasses[a] !== this.lengthClasses[edges[second]] || !this.canClose(sums[second], counts[second], slack)) return;
      const judged = this.judge(border, edge);
      if (!judged || judged.isFlat || judged.unknown > least || (judged.unknown === least && sums[second] < fullest + ANGLE_TOLERANCE)) return; // sharp corners are rare
      [best, least, fullest] = [{ index, edge }, judged.unknown, sums[second]];
    }));
    if (!best) return null;
    const { index, edge } = best;
    return { index, edge, partners: this.getPartners(borders[index], edge, Infinity, slack) };
  }

  /** False if it was clear at once that this does not lead on. */
  private search(othersTime: number): boolean {
    if (this.found.length >= MAX_SHAPES) return true;
    this.showFirst();
    if (performance.now() > this.until) { this.isCut = true; return true; }
    const settledBefore = this.trail.length;
    const isFine = this.spread();
    if (isFine) this.searchOn(othersTime);
    this.forget(settledBefore);
    return isFine;
  }

  /** Goes on with a corner that can be folded in two ways, or with an edge to glue. */
  private searchOn(othersTime: number) {
    const { borders } = this;
    if (borders.length === 0) {
      const ways = this.getWays();
      if (ways) this.tryWays(ways, othersTime);
      else this.solveAngles(othersTime);
      return;
    }
    const slack = this.getSlack();
    if (slack < 0 || 3 * (this.vertexCount - this.closedCount) > this.sideCount - this.cornerCount) return;
    let index = 0;
    for (let k = 0; k < borders.length; k += 1) {
      const { length } = this.getChoice(borders[k], slack).partners;
      if (length === 0) return;
      if (length < borders[index].choice!.partners.length) index = k;
    }
    if (borders[index].choice!.partners.length > 1) {
      const ways = this.getWays();
      if (ways) { this.tryWays(ways, othersTime); return; }
    }
    const plainest = this.isTrusting && borders[index].choice!.partners.length > 1 ? this.getPlainest(slack) : null;
    if (plainest) index = plainest.index;
    const border = borders[index];
    const { edge: first, partners } = plainest ?? border.choice!;
    const { edges, sums, counts } = border;
    const size = edges.length;
    const cut = (from: number, until: number, sum: number, count: number): Border => {
      const part: Border = { edges: [], sums: [], counts: [] };
      for (let k = from; k !== until; k = (k + 1) % size) {
        part.edges.push(edges[k]);
        part.sums.push(sums[k]);
        part.counts.push(counts[k]);
      }
      part.sums[0] = sum;
      part.counts[0] = count;
      return part;
    };
    // Edges close to each other first: for a body with arms and dents that is mostly right.
    const distance = (second: number) => Math.min((first - second + size) % size, (second - first + size) % size);
    let order = partners;
    if (this.round === 'nonconvex') {
      const judged = new Map(partners.map(second => [second, size > 2 && distance(second) === 1 ? this.judge(border, (first + 1) % size === second ? first : second) : undefined]));
      // Two faces in one plane are rarely meant, so these come last.
      const rank = (second: number) => (judged.get(second)?.isFlat ? size : distance(second));
      order = partners.filter(second => judged.get(second) !== null).sort((a, b) => rank(a) - rank(b));
    }
    const detours = this.detours;
    let used = 0;
    for (const second of order) {
      if (used > detours) { this.isShort = true; break; }
      const [innerStart, outerStart] = [(first + 1) % size, (second + 1) % size];
      const [a, b] = [edges[first], edges[second]];
      const before = [this.closedCount, this.closedDeficit, this.cornerCount];
      const knownBefore = this.known;
      const cornersBefore = this.corners.length;
      this.mates[a] = b;
      this.mates[b] = a;
      const rest = borders.filter((_, k) => k !== index);
      let isFine = true;
      if (innerStart === second) isFine = this.closeCorner(b, sums[second], counts[second]);
      else rest.push(cut(innerStart, second, sums[innerStart] + sums[second], counts[innerStart] + counts[second]));
      if (isFine) {
        if (outerStart === first) isFine = this.closeCorner(a, sums[first], counts[first]);
        else rest.push(cut(outerStart, first, sums[first] + sums[outerStart], counts[first] + counts[outerStart]));
      }
      if (isFine) {
        this.borders = rest;
        this.detours = detours - used;
        if (this.search(othersTime)) used += 1;
        this.detours = detours;
        this.borders = borders;
      }
      this.known = knownBefore;
      this.waiting = [];
      while (this.corners.length > cornersBefore) this.corners.pop()!.forEach(side => { this.cornerOf[side] = -1; });
      [this.closedCount, this.closedDeficit, this.cornerCount] = before;
      this.mates[a] = -1;
      this.mates[b] = -1;
      if (this.isCut || this.found.length >= MAX_SHAPES) return;
    }
  }

  /** Counts a vertex as closed if its corners can be closed in space. Three corners also say how far their hinges are folded. */
  private closeCorner(start: number, sum: number, count: number): boolean {
    const { angles, mates, next } = this;
    const sides = [start];
    for (let side = next[mates[start]]; side !== start; side = next[mates[side]]) sides.push(side);
    const largest = Math.max(...sides.map(side => angles[side]));
    if (largest > sum - largest - ANGLE_TOLERANCE) return false; // the others do not reach around
    if (count === 3) {
      const isFlat = Math.abs(sum - TWO_PI) < ANGLE_TOLERANCE;
      if (sum > TWO_PI + ANGLE_TOLERANCE) return false;
      const known = this.known.slice();
      for (let k = 0; k < 3; k += 1) {
        // Side k lies between the corners k and k + 1.
        const [a, b, c] = [sides[(k + 2) % 3], sides[k], sides[(k + 1) % 3]].map(side => angles[side]);
        const fold = isFlat ? 0 : Math.PI - Math.acos(Math.max(-1, Math.min(1, (Math.cos(a) - Math.cos(b) * Math.cos(c)) / (Math.sin(b) * Math.sin(c)))));
        for (const side of [sides[k], mates[sides[k]]]) {
          if (known[side] !== undefined && Math.abs(known[side] - fold) > KNOWN_TOLERANCE) return false;
          known[side] = fold;
        }
      }
      this.known = known;
    }
    this.closedCount += 1;
    this.closedDeficit += TWO_PI - sum;
    this.cornerCount += count;
    this.addCorner(sides);
    return true;
  }

  private addCorner(sides: number[]) {
    const index = this.corners.push(sides) - 1;
    sides.forEach(side => { this.cornerOf[side] = index; });
    this.waiting.push(index);
  }

  private foldAround(corner: number) {
    const { mates, next, angles, folds } = this;
    const sides = this.corners[corner];
    return foldCorner(sides.map(side => folds[side]), sides.map(side => angles[next[mates[side]]]));
  }

  /** Takes over the folds of the unknown hinges around a corner. */
  private settle(corner: number, way: number[]): boolean {
    const { mates, folds, cornerOf } = this;
    const unknown = this.corners[corner].filter(side => folds[side] === undefined);
    for (let k = 0; k < unknown.length; k += 1) {
      if (Math.abs(way[k]) > Math.PI - FOLDED_BACK || (this.round !== 'nonconvex' && way[k] < -KNOWN_TOLERANCE)) return false;
      for (const side of [unknown[k], mates[unknown[k]]]) {
        folds[side] = way[k];
        this.trail.push(side);
        if (cornerOf[side] >= 0) this.waiting.push(cornerOf[side]);
      }
    }
    return true;
  }

  private forget(settledBefore: number) {
    while (this.trail.length > settledBefore) this.folds[this.trail.pop()!] = undefined;
  }

  /** Settles what follows without a choice. False if a corner cannot be closed. */
  private spread(): boolean {
    while (this.waiting.length > 0) {
      const corner = this.waiting.pop()!;
      if (this.corners[corner].reduce((sum, side) => sum + Number(this.folds[side] === undefined), 0) > 2) continue;
      const ways = this.foldAround(corner);
      if (ways && (ways.length === 0 || !this.settle(corner, ways[0]))) { this.waiting = []; return false; }
    }
    return true;
  }

  /** A corner with three unknown folds: next to settled ones, or else of three faces on its own. */
  private getWays(): { corner: number; ways: number[][] } | null {
    const isFirst = this.trail.length === 0;
    for (const isNext of isFirst ? [false] : [true, false]) {
      for (let corner = 0; corner < this.corners.length; corner += 1) {
        const sides = this.corners[corner];
        if (sides.reduce((sum, side) => sum + Number(this.folds[side] === undefined), 0) !== 3 || isNext === (sides.length === 3)) continue;
        const ways = this.foldAround(corner);
        if (!ways) continue;
        const getSum = (way: number[]) => way.reduce((sum, fold) => sum + fold, 0);
        const isFull = sides.reduce((sum, side) => sum + this.angles[side], 0) > TWO_PI + ANGLE_TOLERANCE;
        ways.sort((a, b) => (isFull ? -1 : 1) * (getSum(b) - getSum(a))); // outwards first, but inwards with more than a full turn
        return { corner, ways: isFirst ? ways.slice(0, 1) : ways }; // at first the other way is only the mirrored one
      }
    }
    return null;
  }

  private tryWays({ corner, ways }: { corner: number; ways: number[][] }, othersTime: number) {
    const detours = this.detours;
    let used = 0;
    for (const way of ways) {
      if (used > detours) { this.isShort = true; break; }
      const settledBefore = this.trail.length;
      this.detours = detours - used;
      if (this.settle(corner, way) && this.search(othersTime)) used += 1;
      this.detours = detours;
      this.waiting = [];
      this.forget(settledBefore);
      if (this.isCut || this.found.length >= MAX_SHAPES) return;
    }
  }

  private random() { // the same results every time
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let value = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  /** Looks for the angles of all edges, in several attempts. */
  private solveAngles(othersTime: number) {
    const gluing = this.createGluing();
    if (!gluing) return;
    const starts = this.round === 'nonconvex' ? NONCONVEX_STARTS : CONVEX_STARTS;
    if (!gluing.settled.includes(undefined)) { this.tryAngles(gluing, 0, othersTime); return; }
    for (let n = 0; n < starts; n += 1) if (this.tryAngles(gluing, n, othersTime)) return;
    if (this.round === 'nonconvex' && this.gluings.length < MAX_GLUINGS) this.gluings.push(gluing);
  }

  /** What belongs to the present pairs of edges. */
  private createGluing(): Gluing | null {
    const { mates, angles, known } = this;
    const edgeOf = new Int32Array(this.sideCount);
    let edgeCount = 0;
    mates.forEach((mate, side) => { if (side < mate) { edgeOf[side] = edgeCount; edgeOf[mate] = edgeCount; edgeCount += 1; } });
    const vertices = this.getCornersOfVertices();
    if (vertices.length !== this.vertexCount) return null;
    const loops = vertices.map(corners => ({
      edges: corners.map(side => edgeOf[side]),
      turns: corners.map(side => angles[this.next[mates[side]]])
    }));
    // Every corner as if it were regular
    const guess = new Float64Array(edgeCount);
    vertices.forEach(corners => {
      const mean = corners.reduce((sum, side) => sum + angles[side], 0) / corners.length;
      const half = Math.min(1, Math.cos(Math.PI / corners.length) / Math.cos(mean / 2));
      corners.forEach(side => { guess[edgeOf[side]] += (Math.PI - 2 * Math.asin(half)) / 2; });
    });
    known.forEach((fold, side) => { guess[edgeOf[side]] = fold; });
    const settled: Gluing['settled'] = new Array(edgeCount).fill(undefined);
    this.folds.forEach((fold, side) => { settled[edgeOf[side]] = fold; });
    // Around a corner of three faces all hinges fold to the same side, so these go together.
    const groups = Int32Array.from(guess, (_, edge) => edge);
    const getGroup = (edge: number): number => (groups[edge] === edge ? edge : (groups[edge] = getGroup(groups[edge])));
    loops.forEach(({ edges }) => {
      if (edges.length !== 3) return;
      const folded = edges.filter(edge => guess[edge] > 1e-3);
      folded.forEach(edge => { groups[getGroup(edge)] = getGroup(folded[0]); });
    });
    // Around a corner with more than a full turn some hinges have to fold inwards.
    const outwards = new Float64Array(edgeCount).fill(OUTWARDS.others);
    vertices.filter(corners => corners.reduce((sum, side) => sum + angles[side], 0) > TWO_PI + ANGLE_TOLERANCE)
      .forEach(corners => corners.forEach(side => { outwards[edgeOf[side]] = OUTWARDS.beyondFullTurn; }));
    known.forEach((_, side) => { outwards[edgeOf[side]] = OUTWARDS.threeFaces; });
    return { mates: mates.slice(), edgeOf, loops, guess, outwards, groups: groups.map(getGroup), settled };
  }

  /** One attempt, from an angle for every edge. Around every vertex the faces have to come back to the first one. */
  private tryAngles({ mates, edgeOf, loops, guess, outwards, groups, settled }: Gluing, attempt: number, othersTime: number): boolean {
    const isConvexRound = this.round !== 'nonconvex';
    const signs = new Map<number, number>();
    const from = guess.map((value, edge) => {
      if (settled[edge] !== undefined) return settled[edge]!;
      if (isConvexRound) return Math.max(0.02, value) * (attempt === 0 ? 1 : 0.6 + 0.8 * this.random());
      const group = groups[edge];
      if (!signs.has(group)) signs.set(group, this.random() < outwards[edge] ? 1 : -1);
      // Regular corners with more than a full turn would be flat, which says nothing about them.
      const size = outwards[edge] === OUTWARDS.beyondFullTurn ? Math.max(value, 0.2 + 1.4 * this.random()) : value;
      return size * signs.get(group)!;
    });
    const folds = closeCorners(loops, from, from.length);
    if (!folds || (isConvexRound && folds.some(fold => fold < -1e-4))) return false;
    if (folds.some(fold => Math.abs(fold) > Math.PI - FOLDED_BACK)) return false;
    const bySide = Array.from(edgeOf, edge => (Math.abs(folds[edge]) < 1e-7 ? 0 : folds[edge]));
    const placed = this.place(bySide, mates);
    const volume = getVolume(placed);
    if (Math.abs(volume) < 1e-6) return false;
    const sign = volume < 0 ? -1 : 1; // the faces look outwards
    const key = this.hinges.map(({ side }) => Math.round(sign * bySide[side] * 1e4)).join();
    if (this.tried.has(key)) return isConvexRound;
    this.tried.add(key);
    if (!isConvexRound && runsThroughItself(placed, this.faces.map(({ first, points }) => points.map((_, k) => edgeOf[first + k])))) return false;
    this.found.push({ folds: bySide.map(fold => sign * fold), volume: Math.abs(volume) });
    if (this.found.length === 1) {
      this.firstFoundAt = performance.now();
      this.until = this.firstFoundAt + othersTime;
    }
    return isConvexRound; // a convex polyhedron is the only one with this gluing
  }

  /** More attempts for all gluings in turn, when there are no others. */
  private tryAgain(othersTime: number) {
    for (let attempt = NONCONVEX_STARTS; this.gluings.length > 0; attempt += 1) {
      for (const gluing of this.gluings) {
        if (this.found.length >= MAX_SHAPES) return;
        this.showFirst();
        if (performance.now() > this.until || attempt > MAX_STARTS) { this.isCut = true; return; }
        this.tryAngles(gluing, attempt, othersTime);
      }
    }
  }

  /** The faces in space, in units of the longest edge. */
  private place(folds: number[], mates: number[]): Vec[][] {
    const { faces, lengths } = this;
    const unit = Math.max(...lengths);
    const faceOf = new Int32Array(this.sideCount);
    faces.forEach(({ first, points }, face) => points.forEach((_, k) => { faceOf[first + k] = face; }));
    const placed: Vec[][] = [];
    const normals: Vec[] = [];
    placed[0] = faces[0].points.map(({ x, y }): Vec => [x / unit, y / unit, 0]);
    normals[0] = [0, 0, 1];
    const queue = [0];
    for (const face of queue) {
      const { first, points } = faces[face];
      points.forEach((_, k) => {
        const side = first + k;
        const mate = mates[side];
        const other = faceOf[mate];
        if (placed[other]) return;
        // The edge runs from p to q here and from q to p on the other face, which lies to the right of it.
        const [p, q] = [placed[face][k], placed[face][(k + 1) % points.length]];
        const along = scale(subtract(q, p), 1 / Math.hypot(...subtract(q, p)));
        const inwards = cross(normals[face], along);
        const [cos, sin] = [Math.cos(folds[side]), Math.sin(folds[side])];
        const normal = add(scale(normals[face], cos), scale(inwards, -sin));
        const outwards = add(scale(inwards, -cos), scale(normals[face], -sin));
        const shape = faces[other].points;
        const start = mate - faces[other].first;
        const [a, b] = [shape[start], shape[(start + 1) % shape.length]];
        const [ux, uy] = [(b.x - a.x) / lengths[mate], (b.y - a.y) / lengths[mate]];
        placed[other] = shape.map(({ x, y }) => {
          const [s, t] = [((x - a.x) * ux + (y - a.y) * uy) / unit, ((y - a.y) * ux - (x - a.x) * uy) / unit];
          return add(add(q, scale(along, -s)), scale(outwards, t));
        });
        normals[other] = normal;
        queue.push(other);
      });
    }
    return placed;
  }
}

type Vec = [number, number, number];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

interface CornerLoop { edges: number[]; turns: number[] }

/** Damped least squares: walking around every corner has to be no turn at all. Null if that is not reached. */
function closeCorners(loops: CornerLoop[], from: Float64Array, count: number): Float64Array | null {
  const evaluate = (folds: Float64Array, gaps: Float64Array, slopes: Float64Array[]) => {
    let error = 0;
    loops.forEach(({ edges, turns }, index) => {
      let m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const slope = slopes[index];
      edges.forEach((edge, k) => {
        slope[3 * k] = m[0]; slope[3 * k + 1] = m[3]; slope[3 * k + 2] = m[6];
        const [c, s] = [Math.cos(folds[edge]), Math.sin(folds[edge])];
        const [d, e] = [Math.cos(turns[k]), -Math.sin(turns[k])];
        // times a turn around x by the fold and one around z by the corner, clockwise
        const next: number[] = [];
        for (let row = 0; row < 9; row += 3) {
          const [x, y, z] = [m[row], m[row + 1] * c + m[row + 2] * s, m[row + 2] * c - m[row + 1] * s];
          next.push(x * d + y * e, y * d - x * e, z);
        }
        m = next;
      });
      const w = [(m[7] - m[5]) / 2, (m[2] - m[6]) / 2, (m[3] - m[1]) / 2];
      const sine = Math.hypot(...w);
      const trace = m[0] + m[4] + m[8];
      const factor = sine > 1e-9 ? Math.atan2(sine, (trace - 1) / 2) / sine : 1;
      const isHalfTurn = sine <= 1e-9 && trace < 0; // as far off as possible, around any axis
      for (let k = 0; k < 3; k += 1) {
        gaps[3 * index + k] = isHalfTurn ? Math.PI * Number(k === 0) : w[k] * factor;
        error += gaps[3 * index + k] ** 2;
      }
    });
    return error;
  };
  const createSlopes = () => loops.map(({ edges }) => new Float64Array(3 * edges.length));
  let [folds, gaps, slopes] = [from, new Float64Array(3 * loops.length), createSlopes()];
  let [nextGaps, nextSlopes] = [new Float64Array(3 * loops.length), createSlopes()];
  let error = evaluate(folds, gaps, slopes);
  let softness = 1e-3;
  for (let step = 0; step < MAX_STEPS && error > CLOSED ** 2; step += 1) {
    const matrix = new Float64Array(count * count);
    const right = new Float64Array(count);
    loops.forEach(({ edges }, index) => {
      const slope = slopes[index];
      edges.forEach((a, j) => {
        for (let i = 0; i < 3; i += 1) right[a] -= slope[3 * j + i] * gaps[3 * index + i];
        edges.forEach((b, k) => { if (b <= a) matrix[a * count + b] += slope[3 * j] * slope[3 * k] + slope[3 * j + 1] * slope[3 * k + 1] + slope[3 * j + 2] * slope[3 * k + 2]; });
      });
    });
    const before = error;
    for (let attempt = 0; attempt < 8 && error === before; attempt += 1) {
      const change = solveSymmetric(matrix, right, count, softness);
      const longest = change.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0);
      const shorten = longest > 0.6 ? 0.6 / longest : 1;
      const nextFolds = folds.map((fold, k) => fold + shorten * change[k]);
      const nextError = evaluate(nextFolds, nextGaps, nextSlopes);
      if (nextError < error) {
        [folds, error] = [nextFolds, nextError];
        [gaps, nextGaps] = [nextGaps, gaps];
        [slopes, nextSlopes] = [nextSlopes, slopes];
        softness = Math.max(1e-13, softness / 20);
      } else softness *= 20;
    }
    if (error === before || (step > 12 && error > 1e-3 && error > 0.8 * before)) break;
  }
  return error < CLOSED_ENOUGH ** 2 ? folds.map(fold => fold - TWO_PI * Math.round(fold / TWO_PI)) : null;
}

/** Solves (matrix + softness) x = right with the lower half of the matrix. */
function solveSymmetric(matrix: Float64Array, right: Float64Array, count: number, softness: number): Float64Array {
  const lower = Float64Array.from(matrix);
  for (let j = 0; j < count; j += 1) {
    for (let k = 0; k <= j; k += 1) {
      let sum = lower[j * count + k] + (j === k ? softness : 0);
      for (let m = 0; m < k; m += 1) sum -= lower[j * count + m] * lower[k * count + m];
      lower[j * count + k] = j === k ? Math.sqrt(Math.max(sum, softness / 2)) : sum / lower[k * count + k];
    }
  }
  const x = Float64Array.from(right);
  for (let j = 0; j < count; j += 1) {
    for (let k = 0; k < j; k += 1) x[j] -= lower[j * count + k] * x[k];
    x[j] /= lower[j * count + j];
  }
  for (let j = count - 1; j >= 0; j -= 1) {
    for (let k = j + 1; k < count; k += 1) x[j] -= lower[k * count + j] * x[k];
    x[j] /= lower[j * count + j];
  }
  return x;
}

function getVolume(faces: Vec[][]): number {
  const origin = faces[0][0];
  let volume = 0;
  faces.forEach(points => {
    const first = subtract(points[0], origin);
    for (let k = 1; k + 1 < points.length; k += 1) volume += dot(first, cross(subtract(points[k], origin), subtract(points[k + 1], origin))) / 6;
  });
  return volume;
}

/** Whether two faces cut each other anywhere but in a common edge or corner. */
function runsThroughItself(faces: Vec[][], edges: number[][]): boolean {
  const planes = faces.map(points => {
    let normal: Vec = [0, 0, 0];
    points.forEach((p, k) => { normal = add(normal, cross(subtract(p, points[0]), subtract(points[(k + 1) % points.length], points[0]))); });
    normal = scale(normal, 1 / Math.hypot(...normal));
    return { normal, offset: dot(normal, points[0]) };
  });
  const boxes = faces.map(points => [0, 1, 2].map(axis => [Math.min(...points.map(p => p[axis])), Math.max(...points.map(p => p[axis]))]));
  /** The parts of the line at + t * along that lie inside a polygon. */
  const getSpans = (points: Vec[], normal: Vec, at: Vec, along: Vec): [number, number][] => {
    const side = cross(normal, along);
    const heights = points.map(p => { const h = dot(subtract(p, at), side); return Math.abs(h) < 1e-9 ? 1e-9 : h; });
    const places: number[] = [];
    points.forEach((p, k) => {
      const q = points[(k + 1) % points.length];
      const [g, h] = [heights[k], heights[(k + 1) % points.length]];
      if (g * h < 0) places.push(dot(subtract(add(p, scale(subtract(q, p), g / (g - h))), at), along));
    });
    places.sort((a, b) => a - b);
    return places.flatMap((place, k): [number, number][] => (k % 2 === 0 && k + 1 < places.length ? [[place, places[k + 1]]] : []));
  };
  for (let a = 0; a < faces.length; a += 1) {
    for (let b = 0; b < a; b += 1) {
      if (boxes[a].some(([low, high], axis) => low > boxes[b][axis][1] - TOUCH || high < boxes[b][axis][0] + TOUCH) && boxes[a].some(([low, high], axis) => low > boxes[b][axis][1] + TOUCH || high < boxes[b][axis][0] - TOUCH)) continue;
      const along = cross(planes[a].normal, planes[b].normal);
      const sine = Math.hypot(...along);
      if (sine < 1e-6) {
        if (Math.abs(planes[a].offset - Math.sign(dot(planes[a].normal, planes[b].normal)) * planes[b].offset) < TOUCH && overlapInPlane(faces[a], faces[b], planes[a].normal)) return true;
        continue;
      }
      if (edges[a].some(edge => edges[b].includes(edge)) && isConvexPolygon(faces[a], planes[a].normal) && isConvexPolygon(faces[b], planes[b].normal)) continue; // they meet only in that edge
      const [p, q] = [planes[a], planes[b]];
      const at = scale(add(scale(cross(q.normal, along), p.offset), scale(cross(along, p.normal), q.offset)), 1 / sine ** 2);
      const direction = scale(along, 1 / sine);
      // The line is moved a little to both sides in turn, so that edges in the other plane do not count as cuts.
      const spansA = getSpans(shrink(faces[a]), p.normal, at, direction);
      const spansB = getSpans(shrink(faces[b]), q.normal, at, direction);
      if (spansA.some(([s, t]) => spansB.some(([u, v]) => Math.min(t, v) - Math.max(s, u) > TOUCH))) return true;
    }
  }
  return false;
}

const isConvexPolygon = (points: Vec[], normal: Vec) => points.every((p, k) => {
  const [q, r] = [points[(k + 1) % points.length], points[(k + 2) % points.length]];
  return dot(cross(subtract(q, p), subtract(r, q)), normal) > -1e-9;
});

function shrink(points: Vec[]): Vec[] {
  const middle = scale(points.reduce(add, [0, 0, 0] as Vec), 1 / points.length);
  return points.map(p => add(middle, scale(subtract(p, middle), 1 - 5 * TOUCH)));
}

function overlapInPlane(a: Vec[], b: Vec[], normal: Vec): boolean {
  // Two polygons in one plane overlap if an edge of one cuts one of the other, or if one lies inside the other.
  const [first, second] = [shrink(a), shrink(b)];
  const sideOf = (p: Vec, q: Vec, r: Vec) => dot(cross(subtract(q, p), subtract(r, p)), normal);
  const cuts = first.some((p, k) => {
    const q = first[(k + 1) % first.length];
    return second.some((r, m) => {
      const s = second[(m + 1) % second.length];
      return sideOf(p, q, r) * sideOf(p, q, s) < 0 && sideOf(r, s, p) * sideOf(r, s, q) < 0;
    });
  });
  const contains = (points: Vec[], p: Vec) => {
    let sum = 0;
    points.forEach((q, k) => {
      const [u, v] = [subtract(q, p), subtract(points[(k + 1) % points.length], p)];
      sum += Math.atan2(dot(cross(u, v), normal), dot(u, v));
    });
    return Math.abs(sum) > Math.PI;
  };
  return cuts || contains(first, second[0]) || contains(second, first[0]);
}

/** Calls onFirst if the search goes on for a while after something was found. */
export const findClosedShapes = (net: PolyNet, faceId: string, onFirst?: (shapes: ClosedShapes) => void): ClosedShapes => new Gluer(net, [...getConnectedComponent(net, faceId)], onFirst).solve();
