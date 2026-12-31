// Reshapes nets so that they sit well on a page: every net is pulled together into a compact piece.
//
// Starting from nets without overlaps, parts of a net swing over to another of their edges, move to a neighbouring net,
// or come off as a net of their own while the allowed number of nets is not reached. Simulated annealing keeps the moves
// that lower the second moment of area of the nets, which is smallest for round pieces of equal size.
import type { PackPiece } from './packing';
import { UnfoldProblem, UnfoldSolution, Unfolder } from './unfold';

// ---- Parameters ----
const START_TEMPERATURE = 0.03;       // in units of the energy, which is 1 for perfect discs of equal size
const END_TEMPERATURE = 0.0005;
const SPLIT_CHANCE = 0.05;
const CLIMB_CHANCE = 0.8;             // the larger, the bigger the parts that change nets; a whole net frees one for a split

export class Compactor extends Unfolder {
  /** 1 for ideal pieces, larger the longer and more spread out they are. */
  compactEnergy = 0;

  private readonly area: Float64Array;
  private readonly centre: Float64Array;
  private readonly ownMoment: Float64Array;
  private readonly unit: number;
  // Area, first moments and second moment of every net in its own coordinates
  private readonly sums: Float64Array;
  // Every net as a rooted tree, so that a move only has to look at the part it takes along
  private readonly treeFace: Int32Array;
  private readonly treeEdge: Int32Array;
  private readonly depth: Int32Array;

  constructor(problem: UnfoldProblem, seed: number, start: UnfoldSolution, private readonly maxNets: number) {
    super(problem, seed);
    const { corners, faceStart } = problem;
    const F = this.faceCount;
    this.area = new Float64Array(F);
    this.centre = new Float64Array(2 * F);
    this.ownMoment = new Float64Array(F);
    this.sums = new Float64Array(4 * F);
    this.treeFace = new Int32Array(F);
    this.treeEdge = new Int32Array(F);
    this.depth = new Int32Array(F);
    let total = 0;
    for (let f = 0; f < F; f += 1) {
      let [a, cx, cy, moment] = [0, 0, 0, 0];
      const [first, end] = [faceStart[f], faceStart[f + 1]];
      for (let i = first; i < end; i += 1) {
        const j = i + 1 < end ? i + 1 : first;
        const [x1, y1, x2, y2] = [corners[2 * i], corners[2 * i + 1], corners[2 * j], corners[2 * j + 1]];
        const cross = x1 * y2 - x2 * y1;
        a += cross / 2;
        cx += cross * (x1 + x2) / 6;
        cy += cross * (y1 + y2) / 6;
        moment += cross * (x1 * x1 + x1 * x2 + x2 * x2 + y1 * y1 + y1 * y2 + y2 * y2) / 12;
      }
      this.area[f] = a;
      this.centre[2 * f] = cx / a;
      this.centre[2 * f + 1] = cy / a;
      this.ownMoment[f] = moment - (cx * cx + cy * cy) / a;
      total += a;
    }
    this.unit = total * total / (2 * Math.PI * maxNets);
    this.setNets(start.joined);
  }

  get solution(): UnfoldSolution {
    return { netCount: this.netCount, joined: this.joined.slice() };
  }

  setNets(joined: Uint8Array) {
    this.load(joined);
    this.sums.fill(0);
    this.compactEnergy = 0;
    for (let f = 0; f < this.faceCount; f += 1) this.addFace(this.netOf[f], f);
    for (let net = 0; net < this.netCount; net += 1) this.compactEnergy += this.momentOf(net);
    this.plantTrees();
  }

  /** One share of a cooling run that goes from progress 0 to 1. */
  anneal(moves: number, progress: number, heat: number) {
    const start = heat * START_TEMPERATURE;
    const temperature = start * Math.pow(END_TEMPERATURE / start, progress);
    for (let i = 0; i < moves; i += 1) {
      const limit = -temperature * Math.log(1 - this.random());
      if (this.netCount < this.maxNets && this.random() < SPLIT_CHANCE) this.trySplit(limit);
      else this.tryMove(limit);
    }
  }

  /** The outline of every net in the coordinates that createNet in meshToNet.ts uses as well. */
  getPieces(): PackPiece[] {
    this.setNets(this.joined.slice());
    const { faceStart } = this.problem;
    const isInner = new Uint8Array(faceStart[this.faceCount]);
    for (let e = 0; e < this.edgeCount; e += 1) {
      if (!this.joined[e]) continue;
      isInner[faceStart[this.edges[4 * e]] + this.edges[4 * e + 1]] = 1;
      isInner[faceStart[this.edges[4 * e + 2]] + this.edges[4 * e + 3]] = 1;
    }
    const outlines: number[][] = Array.from({ length: this.netCount }, () => []);
    for (let f = 0; f < this.faceCount; f += 1) {
      for (let i = faceStart[f]; i < faceStart[f + 1]; i += 1) {
        if (isInner[i]) continue;
        const j = i + 1 < faceStart[f + 1] ? i + 1 : faceStart[f];
        outlines[this.netOf[f]].push(this.world[2 * i], this.world[2 * i + 1], this.world[2 * j], this.world[2 * j + 1]);
      }
    }
    return outlines.map(edges => ({ edges: Float64Array.from(edges) }));
  }

  /** Gives every net a random root. */
  private plantTrees() {
    const planted = new Uint8Array(this.netCount);
    const offset = Math.floor(this.random() * this.faceCount);
    for (let i = 0; i < this.faceCount; i += 1) {
      const root = (i + offset) % this.faceCount;
      if (planted[this.netOf[root]]) continue;
      planted[this.netOf[root]] = 1;
      this.plant(this.walk(root, -1, false), -1, -1);
    }
  }

  // Hangs the faces of the last walk under `parent`; the first of them is their root.
  private plant(part: Int32Array, parent: number, edge: number) {
    for (const face of part) {
      this.treeFace[face] = this.parentFace[face];
      this.treeEdge[face] = this.parentEdge[face];
      this.depth[face] = this.treeFace[face] < 0 ? 0 : this.depth[this.treeFace[face]] + 1;
      if (face !== part[0] || parent < 0) continue;
      this.treeFace[face] = parent;
      this.treeEdge[face] = edge;
      this.depth[face] = this.depth[parent] + 1;
    }
  }

  private addFace(net: number, face: number) {
    const p = this.place;
    const [cx, cy] = [this.centre[2 * face], this.centre[2 * face + 1]];
    const x = p[4 * face] * cx - p[4 * face + 1] * cy + p[4 * face + 2];
    const y = p[4 * face + 1] * cx + p[4 * face] * cy + p[4 * face + 3];
    const a = this.area[face];
    this.sums[4 * net] += a;
    this.sums[4 * net + 1] += a * x;
    this.sums[4 * net + 2] += a * y;
    this.sums[4 * net + 3] += a * (x * x + y * y) + this.ownMoment[face];
  }

  private momentOf(net: number) {
    const s = this.sums;
    const i = 4 * net;
    return s[i] > 0 ? (s[i + 3] - (s[i + 1] * s[i + 1] + s[i + 2] * s[i + 2]) / s[i]) / this.unit : 0;
  }

  private readonly partSum = new Float64Array(4);
  private sumPart(part: Int32Array) {
    const net = this.faceCount - 1;
    // The last slot is free unless every face is a net of its own; keep it safe anyway.
    const kept = this.sums.slice(4 * net, 4 * net + 4);
    this.sums.fill(0, 4 * net, 4 * net + 4);
    for (const face of part) this.addFace(net, face);
    this.partSum.set(this.sums.subarray(4 * net, 4 * net + 4));
    this.sums.set(kept, 4 * net);
  }

  private trySplit(limit: number) {
    const face = Math.floor(this.random() * this.faceCount);
    const edge = this.treeEdge[face];
    if (edge < 0) return;
    const part = this.walk(face, edge, false);
    const old = this.netOf[face];
    this.sumPart(part);
    const [a, sx, sy, q] = this.partSum;
    const s = this.sums;
    const [ra, rx, ry, rq] = [s[4 * old] - a, s[4 * old + 1] - sx, s[4 * old + 2] - sy, s[4 * old + 3] - q];
    const after = (q - (sx * sx + sy * sy) / a + rq - (rx * rx + ry * ry) / ra) / this.unit;
    const change = after - this.momentOf(old);
    if (change > limit) return;
    const net = this.freeNets.pop()!;
    s.set([ra, rx, ry, rq], 4 * old);
    s.set([a, sx, sy, q], 4 * net);
    for (const item of part) this.netOf[item] = net;
    this.netSize[old] -= part.length;
    this.netSize[net] = part.length;
    this.netCount += 1;
    this.joined[edge] = 0;
    this.plant(part, -1, -1);
    this.compactEnergy += change;
  }

  /** A random cut edge of the face. */
  private pickCutEdgeOf(face: number): number {
    const first = this.incidentStart[face];
    const count = this.incidentStart[face + 1] - first;
    const offset = Math.floor(this.random() * count);
    for (let k = 0; k < count; k += 1) {
      const edge = this.incident[first + (offset + k) % count];
      if (this.joined[edge] === 0) return edge;
    }
    return -1;
  }

  private tryMove(limit: number) {
    let moving = Math.floor(this.random() * this.faceCount);
    const edge = this.pickCutEdgeOf(moving);
    if (edge < 0) return;
    let fixed = this.otherFace(edge, moving);
    const [netA, netB] = [this.netOf[fixed], this.netOf[moving]];
    const { treeFace, depth } = this;
    let top = moving; // the tree is cut above this face, and everything below it moves
    if (netA === netB) {
      // The new edge closes a loop: open it at a random place on the way between both faces.
      let [a, b] = [moving, fixed];
      let length = 0;
      let isBelowFixed = false;
      while (a !== b) {
        length += 1;
        const climbsFromFixed = depth[b] > depth[a];
        if (this.random() * length < 1) {
          top = climbsFromFixed ? b : a;
          isBelowFixed = climbsFromFixed;
        }
        if (climbsFromFixed) b = treeFace[b];
        else a = treeFace[a];
      }
      if (isBelowFixed) [fixed, moving] = [moving, fixed];
    } else {
      while (treeFace[top] >= 0 && this.random() < CLIMB_CHANCE) top = treeFace[top];
    }
    const opened = this.treeEdge[top];
    const part = this.walk(moving, opened, false);
    this.sumPart(part);
    const [a, sx, sy, q] = this.partSum;
    const p = this.place;
    const [oldC, oldS, oldX, oldY] = [p[4 * moving], p[4 * moving + 1], p[4 * moving + 2], p[4 * moving + 3]];
    this.placeNextTo(moving, fixed, edge);
    // The motion that takes the part to its new place
    const c = p[4 * moving] * oldC + p[4 * moving + 1] * oldS;
    const s = p[4 * moving + 1] * oldC - p[4 * moving] * oldS;
    const tx = p[4 * moving + 2] - c * oldX + s * oldY;
    const ty = p[4 * moving + 3] - s * oldX - c * oldY;
    const [gx, gy] = [sx / a, sy / a];
    const [nx, ny] = [c * gx - s * gy + tx, s * gx + c * gy + ty];
    const inner = q - a * (gx * gx + gy * gy);

    const sums = this.sums;
    const rest = [sums[4 * netB] - a, sums[4 * netB + 1] - sx, sums[4 * netB + 2] - sy, sums[4 * netB + 3] - q];
    const isWhole = part.length === this.netSize[netB];
    const target = netA === netB ? rest : Array.from(sums.subarray(4 * netA, 4 * netA + 4));
    const joinedSum = [target[0] + a, target[1] + a * nx, target[2] + a * ny, target[3] + inner + a * (nx * nx + ny * ny)];
    const moment = (v: number[]) => (v[3] - (v[1] * v[1] + v[2] * v[2]) / v[0]) / this.unit;
    const before = this.momentOf(netA) + (netA === netB ? 0 : this.momentOf(netB));
    const after = moment(joinedSum) + (netA === netB || isWhole ? 0 : moment(rest));
    const change = after - before;

    if (change > limit) {
      this.setPlace(moving, oldC, oldS, oldX, oldY);
      return;
    }
    this.walk(moving, opened, true);
    if (opened >= 0) this.joined[opened] = 0;
    if (this.hitsNet(part, fixed, opened, edge, nx, ny)) {
      if (opened >= 0) this.joined[opened] = 1;
      this.setPlace(moving, oldC, oldS, oldX, oldY);
      this.walk(moving, opened, true);
      return;
    }
    this.joined[edge] = 1;
    this.compactEnergy += change;
    this.walk(moving, edge, false);
    this.plant(part, fixed, edge);
    if (netA === netB) {
      sums.set(joinedSum, 4 * netA);
      return;
    }
    sums.set(joinedSum, 4 * netA);
    sums.set(isWhole ? [0, 0, 0, 0] : rest, 4 * netB);
    for (const face of part) this.netOf[face] = netA;
    this.netSize[netA] += part.length;
    this.netSize[netB] -= part.length;
    if (isWhole) {
      this.freeNets.push(netB);
      this.netCount -= 1;
    }
  }

  // Is the part, at its new place, in the way of the rest of the net it now belongs to?
  private hitsNet(part: Int32Array, fixed: number, opened: number, edge: number, cx: number, cy: number): boolean {
    const p = this.place;
    let reach = 0;
    for (const face of part) reach = Math.max(reach, Math.hypot(p[4 * face + 2] - cx, p[4 * face + 3] - cy) + this.radius[face]);
    for (const face of this.walk(fixed, opened, false)) {
      const distance = reach + this.radius[face] + 1;
      const dx = p[4 * face + 2] - cx;
      const dy = p[4 * face + 3] - cy;
      if (dx * dx + dy * dy >= distance * distance) continue;
      for (const item of part) if (this.facesCollide(face, item, edge)) return true;
    }
    return false;
  }
}
