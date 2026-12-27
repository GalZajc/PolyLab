// Splits a polyhedron surface into as few flat, non-overlapping nets as it can find.
//
// The state is always valid: every net is a tree of faces laid out without overlaps. A move joins two faces across an
// edge that is currently cut and lays the moved part out at its new place. Faces that are in the way come loose and look
// for another place. Simulated annealing on an energy that prefers few nets, and small nets that shrink further, decides
// which moves to keep.

// ---- Parameters ----
const OVERLAP_TOLERANCE = 1e-3;      // depth that still counts as touching (a typical edge is 60 long)
const SIZE_EXPONENT = 0.35;          // energy of a net is (its share of faces)^exponent
const START_TEMPERATURE = 0.05;
const END_TEMPERATURE = 0.002;
const CYCLE_MOVES_PER_FACE = 220;    // length of one cooling cycle
const START_LAYOUTS = 12;            // greedy layouts tried before annealing
const REATTACH_TRIES = 24;           // edges tried for each loose part
const MAX_BLOCKING = 12;             // a move that pushes away more faces than this is dropped

export interface UnfoldProblem {
  /** Corners of all faces, x and y in turn, each face counterclockwise (positive area) and centred on its own origin. */
  corners: Float64Array;
  /** Index of each face's first corner, with the total at the end. */
  faceStart: Int32Array;
  /** Convex parts of the faces as corner indices relative to the face, and where each part and face begins. */
  partCorners: Int32Array;
  partStart: Int32Array;
  facePartStart: Int32Array;
  /** Joinable edges as faceA, edgeA, faceB, edgeB. */
  edges: Int32Array;
}

export interface UnfoldSolution {
  netCount: number;
  /** 1 for every edge that stays joined. */
  joined: Uint8Array;
}

function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Unfolder {
  readonly faceCount: number;
  readonly edgeCount: number;
  /** No solution can have fewer nets than the surface has unconnected bodies. */
  readonly lowerBound: number;
  best: UnfoldSolution;

  protected readonly random: () => number;
  protected readonly edges: Int32Array;
  protected readonly corners: Float64Array;
  protected readonly radius: Float64Array;
  // Position of face B in the frame of face A for every edge, as cos, sin, x, y; and the inverse.
  private readonly toB: Float64Array;
  private readonly toA: Float64Array;
  protected readonly incidentStart: Int32Array;
  protected readonly incident: Int32Array;
  protected readonly bodyOf: Int32Array;
  private readonly bodySize: number[] = [];

  protected readonly place: Float64Array;
  protected readonly world: Float64Array;
  protected readonly netOf: Int32Array;
  protected readonly netSize: Int32Array;
  protected readonly freeNets: number[] = [];
  protected readonly joined: Uint8Array;
  protected netCount: number;
  private energy = 0;
  private bestEnergy = Infinity;
  private moves = 0;

  // Scratch space for walks over nets
  private readonly mark: Int32Array;
  private readonly queue: Int32Array;
  private markId = 0;
  protected readonly parentFace: Int32Array;
  protected readonly parentEdge: Int32Array;

  constructor(protected readonly problem: UnfoldProblem, seed: number) {
    const { corners, faceStart, edges } = problem;
    const F = this.faceCount = faceStart.length - 1;
    const E = this.edgeCount = edges.length / 4;
    this.random = createRandom(seed);
    this.edges = edges;
    this.corners = corners;
    this.radius = new Float64Array(F);
    for (let f = 0; f < F; f += 1) {
      for (let i = faceStart[f]; i < faceStart[f + 1]; i += 1) {
        this.radius[f] = Math.max(this.radius[f], Math.hypot(corners[2 * i], corners[2 * i + 1]));
      }
    }

    this.toB = new Float64Array(4 * E);
    this.toA = new Float64Array(4 * E);
    const degree = new Int32Array(F + 1);
    for (let e = 0; e < E; e += 1) {
      const [a, ea, b, eb] = [edges[4 * e], edges[4 * e + 1], edges[4 * e + 2], edges[4 * e + 3]];
      this.writeAlignment(this.toB, e, a, ea, b, eb);
      this.writeAlignment(this.toA, e, b, eb, a, ea);
      degree[a] += 1;
      degree[b] += 1;
    }
    this.incidentStart = new Int32Array(F + 1);
    for (let f = 0; f < F; f += 1) this.incidentStart[f + 1] = this.incidentStart[f] + degree[f];
    this.incident = new Int32Array(2 * E);
    const fill = this.incidentStart.slice();
    for (let e = 0; e < E; e += 1) {
      this.incident[fill[edges[4 * e]]++] = e;
      this.incident[fill[edges[4 * e + 2]]++] = e;
    }

    this.bodyOf = new Int32Array(F).fill(-1);
    for (let f = 0; f < F; f += 1) {
      if (this.bodyOf[f] >= 0) continue;
      const body = this.bodySize.length;
      const queue = [f];
      this.bodyOf[f] = body;
      for (let i = 0; i < queue.length; i += 1) {
        for (let k = this.incidentStart[queue[i]]; k < this.incidentStart[queue[i] + 1]; k += 1) {
          const other = this.otherFace(this.incident[k], queue[i]);
          if (this.bodyOf[other] < 0) {
            this.bodyOf[other] = body;
            queue.push(other);
          }
        }
      }
      this.bodySize.push(queue.length);
    }
    this.lowerBound = this.bodySize.length;

    this.place = new Float64Array(4 * F);
    this.world = new Float64Array(corners.length);
    this.netOf = new Int32Array(F);
    this.netSize = new Int32Array(F);
    this.joined = new Uint8Array(E);
    this.mark = new Int32Array(F);
    this.queue = new Int32Array(F);
    this.parentFace = new Int32Array(F);
    this.parentEdge = new Int32Array(F);
    this.netCount = F;
    this.reset();
    this.best = { netCount: F, joined: this.joined.slice() };
  }

  /** Improves the solution for about the given time. Returns true when a better one was found. */
  run(milliseconds: number): boolean {
    const deadline = performance.now() + milliseconds;
    const before = this.best.netCount;
    if (this.moves === 0) this.startWithGreedyLayout(deadline);
    const cycle = CYCLE_MOVES_PER_FACE * this.faceCount;
    while (this.best.netCount > this.lowerBound) {
      for (let i = 0; i < 32; i += 1) {
        const phase = (this.moves % cycle) / cycle;
        if (this.moves % cycle === 0 && this.moves > 0) this.load(this.best.joined);
        this.moves += 1;
        this.step(START_TEMPERATURE * Math.pow(END_TEMPERATURE / START_TEMPERATURE, phase));
        if (this.netCount === this.lowerBound) break;
      }
      if (performance.now() > deadline) break;
    }
    return this.best.netCount < before;
  }

  /** Takes over a better solution another worker found. The next cooling cycle starts from it. */
  adopt(solution: UnfoldSolution) {
    if (solution.netCount >= this.best.netCount) return;
    this.best = solution;
    this.bestEnergy = Infinity;
  }

  // ---- Geometry ----

  protected otherFace(edge: number, face: number) {
    return this.edges[4 * edge] === face ? this.edges[4 * edge + 2] : this.edges[4 * edge];
  }

  // Placement of `moving` in the frame of `fixed` so that the two edges meet with opposite directions.
  private writeAlignment(target: Float64Array, edge: number, fixed: number, fixedEdge: number, moving: number, movingEdge: number) {
    const { corners, faceStart } = this.problem;
    const corner = (face: number, index: number) => {
      const count = faceStart[face + 1] - faceStart[face];
      const at = 2 * (faceStart[face] + index % count);
      return [corners[at], corners[at + 1]];
    };
    const p0 = corner(fixed, fixedEdge);
    const p1 = corner(fixed, fixedEdge + 1);
    const q0 = corner(moving, movingEdge);
    const q1 = corner(moving, movingEdge + 1);
    const [px, py] = [p0[0] - p1[0], p0[1] - p1[1]];
    const [qx, qy] = [q1[0] - q0[0], q1[1] - q0[1]];
    const length = Math.hypot(px, py) * Math.hypot(qx, qy);
    const c = (px * qx + py * qy) / length;
    const s = (py * qx - px * qy) / length;
    const norm = Math.hypot(c, s);
    target[4 * edge] = c / norm;
    target[4 * edge + 1] = s / norm;
    // The middles of both edges meet, which halves the error when the lengths differ in the last digits.
    const [mx, my] = [(q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2];
    target[4 * edge + 2] = (p0[0] + p1[0]) / 2 - (c * mx - s * my) / norm;
    target[4 * edge + 3] = (p0[1] + p1[1]) / 2 - (s * mx + c * my) / norm;
  }

  protected placeNextTo(face: number, parent: number, edge: number) {
    const relative = this.edges[4 * edge] === parent ? this.toB : this.toA;
    const [c, s, x, y] = [relative[4 * edge], relative[4 * edge + 1], relative[4 * edge + 2], relative[4 * edge + 3]];
    const p = this.place;
    const [pc, ps, px, py] = [p[4 * parent], p[4 * parent + 1], p[4 * parent + 2], p[4 * parent + 3]];
    this.setPlace(face, pc * c - ps * s, ps * c + pc * s, pc * x - ps * y + px, ps * x + pc * y + py);
  }

  protected setPlace(face: number, c: number, s: number, x: number, y: number) {
    const { corners, faceStart } = this.problem;
    this.place[4 * face] = c;
    this.place[4 * face + 1] = s;
    this.place[4 * face + 2] = x;
    this.place[4 * face + 3] = y;
    for (let i = 2 * faceStart[face]; i < 2 * faceStart[face + 1]; i += 2) {
      this.world[i] = c * corners[i] - s * corners[i + 1] + x;
      this.world[i + 1] = s * corners[i] + c * corners[i + 1] + y;
    }
  }

  protected facesOverlap(a: number, b: number): boolean {
    const p = this.place;
    const dx = p[4 * a + 2] - p[4 * b + 2];
    const dy = p[4 * a + 3] - p[4 * b + 3];
    const reach = this.radius[a] + this.radius[b];
    if (dx * dx + dy * dy >= reach * reach) return false;
    const { facePartStart } = this.problem;
    for (let i = facePartStart[a]; i < facePartStart[a + 1]; i += 1) {
      for (let j = facePartStart[b]; j < facePartStart[b + 1]; j += 1) {
        if (!this.partsSeparated(a, i, b, j) && !this.partsSeparated(b, j, a, i)) return true;
      }
    }
    return false;
  }

  // True when some side of convex part i keeps all of part j on its outside.
  private partsSeparated(a: number, i: number, b: number, j: number): boolean {
    const { faceStart, partStart, partCorners } = this.problem;
    const w = this.world;
    const [aFirst, bFirst] = [faceStart[a], faceStart[b]];
    let prev = 2 * (aFirst + partCorners[partStart[i + 1] - 1]);
    for (let k = partStart[i]; k < partStart[i + 1]; k += 1) {
      const next = 2 * (aFirst + partCorners[k]);
      const ex = w[next] - w[prev];
      const ey = w[next + 1] - w[prev + 1];
      const limit = OVERLAP_TOLERANCE * Math.sqrt(ex * ex + ey * ey);
      let outside = true;
      for (let l = partStart[j]; l < partStart[j + 1]; l += 1) {
        const q = 2 * (bFirst + partCorners[l]);
        if (ex * (w[q + 1] - w[prev + 1]) - ey * (w[q] - w[prev]) > limit) {
          outside = false;
          break;
        }
      }
      if (outside) return true;
      prev = next;
    }
    return false;
  }

  // ---- State ----

  private reset() {
    this.joined.fill(0);
    this.freeNets.length = 0;
    this.netCount = this.faceCount;
    this.energy = 0;
    for (let f = 0; f < this.faceCount; f += 1) {
      this.netOf[f] = f;
      this.netSize[f] = 1;
      this.setPlace(f, 1, 0, 0, 0);
      this.energy += this.netEnergy(f, 1);
    }
  }

  protected load(joined: Uint8Array) {
    this.joined.set(joined);
    this.freeNets.length = 0;
    this.netOf.fill(-1);
    this.netSize.fill(0);
    this.netCount = 0;
    this.energy = 0;
    for (let f = 0; f < this.faceCount; f += 1) {
      if (this.netOf[f] >= 0) continue;
      const net = this.netCount;
      this.netCount += 1;
      this.setPlace(f, 1, 0, 0, 0);
      const faces = this.walk(f, -1, true);
      for (const face of faces) this.netOf[face] = net;
      this.netSize[net] = faces.length;
      this.energy += this.netEnergy(f, faces.length);
    }
    for (let net = this.faceCount - 1; net >= this.netCount; net -= 1) this.freeNets.push(net);
  }

  private netEnergy(face: number, size: number) {
    return size === 0 ? 0 : Math.pow(size / this.bodySize[this.bodyOf[face]], SIZE_EXPONENT);
  }

  private remember() {
    if (this.netCount > this.best.netCount || (this.netCount === this.best.netCount && this.energy >= this.bestEnergy - 1e-9)) return;
    this.best = { netCount: this.netCount, joined: this.joined.slice() };
    this.bestEnergy = this.energy;
  }

  // Faces reachable from `start` over joined edges without crossing `blockedEdge`, in breadth-first order.
  protected walk(start: number, blockedEdge: number, lay: boolean): Int32Array {
    const { edges, incident, incidentStart, joined, mark, parentEdge, parentFace, queue } = this;
    const id = this.markId += 1;
    let count = 1;
    queue[0] = start;
    mark[start] = id;
    parentFace[start] = -1;
    parentEdge[start] = -1;
    for (let i = 0; i < count; i += 1) {
      const face = queue[i];
      const end = incidentStart[face + 1];
      for (let k = incidentStart[face]; k < end; k += 1) {
        const edge = incident[k];
        if (joined[edge] === 0 || edge === blockedEdge) continue;
        const other = edges[4 * edge] === face ? edges[4 * edge + 2] : edges[4 * edge];
        if (mark[other] === id) continue;
        mark[other] = id;
        parentFace[other] = face;
        parentEdge[other] = edge;
        if (lay) this.placeNextTo(other, face, edge);
        queue[count] = other;
        count += 1;
      }
    }
    return queue.slice(0, count);
  }

  // ---- Moves ----

  private startWithGreedyLayout(deadline: number) {
    const lengths = new Float64Array(this.edgeCount);
    const { corners, faceStart } = this.problem;
    let mean = 0;
    for (let e = 0; e < this.edgeCount; e += 1) {
      const f = this.edges[4 * e];
      const count = faceStart[f + 1] - faceStart[f];
      const i = 2 * (faceStart[f] + this.edges[4 * e + 1]);
      const j = 2 * (faceStart[f] + (this.edges[4 * e + 1] + 1) % count);
      lengths[e] = Math.hypot(corners[i] - corners[j], corners[i + 1] - corners[j + 1]);
      mean += lengths[e] / this.edgeCount;
    }
    const order = Array.from({ length: this.edgeCount }, (_, e) => e);
    const key = new Float64Array(this.edgeCount);
    for (let round = 0; round < START_LAYOUTS && this.best.netCount > this.lowerBound; round += 1) {
      if (round > 0 && performance.now() > deadline) break;
      // Long edges first, with a different amount of chance each time.
      const chance = mean * 0.4 * (round % 4);
      for (let e = 0; e < this.edgeCount; e += 1) key[e] = lengths[e] + chance * this.random();
      order.sort((a, b) => key[b] - key[a]);
      this.reset();
      for (const edge of order) {
        const [a, b] = [this.edges[4 * edge], this.edges[4 * edge + 2]];
        if (this.netOf[a] !== this.netOf[b]) this.tryJoin(edge);
      }
      this.remember();
    }
    this.load(this.best.joined);
    this.moves = 1;
  }

  // Joins two whole nets when they fit without any overlap.
  private tryJoin(edge: number): boolean {
    let fixed = this.edges[4 * edge];
    let moving = this.edges[4 * edge + 2];
    if (this.netSize[this.netOf[moving]] > this.netSize[this.netOf[fixed]]) [fixed, moving] = [moving, fixed];
    const target = this.walk(fixed, -1, false);
    this.placeNextTo(moving, fixed, edge);
    const part = this.walk(moving, -1, true);
    for (const face of part) for (const other of target) if (this.facesOverlap(face, other)) return false;

    const net = this.netOf[fixed];
    const oldNet = this.netOf[moving];
    this.energy -= this.netEnergy(fixed, target.length) + this.netEnergy(moving, part.length);
    this.energy += this.netEnergy(fixed, target.length + part.length);
    for (const face of part) this.netOf[face] = net;
    this.netSize[net] = target.length + part.length;
    this.netSize[oldNet] = 0;
    this.freeNets.push(oldNet);
    this.netCount -= 1;
    this.joined[edge] = 1;
    return true;
  }

  // Gives the part beyond `edge` its own net.
  private split(part: Int32Array, edge: number) {
    this.joined[edge] = 0;
    const oldNet = this.netOf[part[0]];
    const net = this.freeNets.pop()!;
    this.energy -= this.netEnergy(part[0], this.netSize[oldNet]);
    this.netSize[oldNet] -= part.length;
    this.netSize[net] = part.length;
    this.energy += this.netEnergy(part[0], this.netSize[oldNet]) + this.netEnergy(part[0], part.length);
    for (const face of part) this.netOf[face] = net;
    this.netCount += 1;
  }

  // A cut edge, most often one at a net that is not the largest of its body.
  private pickCutEdge(): number {
    if (this.random() < 0.65) {
      let chosen = -1;
      let seen = 0;
      const largest = this.largestNets();
      for (let f = 0; f < this.faceCount; f += 1) {
        if (this.netOf[f] === largest[this.bodyOf[f]]) continue;
        seen += 1;
        if (this.random() * seen < 1) chosen = f;
      }
      if (chosen >= 0) {
        const first = this.incidentStart[chosen];
        const count = this.incidentStart[chosen + 1] - first;
        const offset = Math.floor(this.random() * count);
        for (let k = 0; k < count; k += 1) {
          const edge = this.incident[first + (offset + k) % count];
          if (this.netOf[this.edges[4 * edge]] !== this.netOf[this.edges[4 * edge + 2]]) return edge;
        }
      }
    }
    for (let i = 0; i < 50; i += 1) {
      const edge = Math.floor(this.random() * this.edgeCount);
      if (!this.joined[edge]) return edge;
    }
    return -1;
  }

  private largestNets(): Int32Array {
    const largest = new Int32Array(this.bodySize.length).fill(-1);
    for (let f = 0; f < this.faceCount; f += 1) {
      const body = this.bodyOf[f];
      if (largest[body] < 0 || this.netSize[this.netOf[f]] > this.netSize[largest[body]]) largest[body] = this.netOf[f];
    }
    return largest;
  }

  private step(temperature: number) {
    const edge = this.pickCutEdge();
    if (edge < 0) return;
    let fixed = this.edges[4 * edge];
    let moving = this.edges[4 * edge + 2];
    const energyBefore = this.energy;
    const cut: number[] = [];
    const undo: number[] = [];

    if (this.netOf[fixed] === this.netOf[moving]) {
      // Both faces are in one net: open the loop somewhere else, so that a part of the net swings around.
      this.walk(fixed, -1, false);
      const path: number[] = [];
      for (let face = moving; face !== fixed; face = this.parentFace[face]) path.push(this.parentEdge[face]);
      const opened = path[Math.floor(this.random() * path.length)];
      let part = this.walk(moving, opened, false);
      if (part.length * 2 > this.netSize[this.netOf[fixed]]) {
        [fixed, moving] = [moving, fixed];
        part = this.walk(moving, opened, false);
      }
      this.split(part, opened);
      undo.push(opened);
    } else if ((this.netSize[this.netOf[moving]] > this.netSize[this.netOf[fixed]]) !== (this.random() < 0.05)) {
      [fixed, moving] = [moving, fixed];
    }

    const target = this.walk(fixed, -1, false);
    const parents = target.map(face => this.parentEdge[face]);
    this.placeNextTo(moving, fixed, edge);
    const part = this.walk(moving, -1, true);
    const blocked = new Set<number>();
    for (let i = 0; i < target.length; i += 1) {
      for (const face of part) {
        if (this.facesOverlap(face, target[i])) {
          if (i === 0) {
            this.revert(undo, energyBefore);
            return;
          }
          blocked.add(i);
          break;
        }
      }
      if (blocked.size > MAX_BLOCKING) {
        this.revert(undo, energyBefore);
        return;
      }
    }

    // Everything that hangs on a blocking face comes loose with it.
    const loose: number[] = [];
    for (const i of blocked) {
      const parentEdge = parents[i];
      if (!this.joined[parentEdge]) continue;
      const branch = this.walk(target[i], parentEdge, false);
      this.split(branch, parentEdge);
      cut.push(parentEdge);
      loose.push(target[i]);
    }
    this.mergeInto(fixed, moving, edge);

    const added: number[] = [edge];
    loose.sort((a, b) => this.netSize[this.netOf[b]] - this.netSize[this.netOf[a]]);
    for (const face of loose) this.reattach(face, added);

    const change = this.energy - energyBefore;
    if (change > 0 && this.random() >= Math.exp(-change / temperature)) {
      for (const item of added) this.joined[item] = 0;
      for (const item of cut) this.joined[item] = 1;
      for (const item of undo) this.joined[item] = 1;
      this.relabel(energyBefore, [...added, ...cut, ...undo]);
      return;
    }
    this.remember();
  }

  // Undo for a move that stopped before joining anything: closes the opened edges again.
  private revert(opened: number[], energy: number) {
    for (const edge of opened) {
      const [a, b] = [this.edges[4 * edge], this.edges[4 * edge + 2]];
      const [small, large] = this.netSize[this.netOf[a]] < this.netSize[this.netOf[b]] ? [a, b] : [b, a];
      this.mergeInto(large, small, edge);
      this.placeNextTo(small, large, edge);
      this.walk(small, edge, true);
    }
    this.energy = energy;
  }

  private mergeInto(fixed: number, moving: number, edge: number) {
    const net = this.netOf[fixed];
    const oldNet = this.netOf[moving];
    this.energy -= this.netEnergy(fixed, this.netSize[net]) + this.netEnergy(moving, this.netSize[oldNet]);
    for (const face of this.walk(moving, -1, false)) this.netOf[face] = net;
    this.netSize[net] += this.netSize[oldNet];
    this.netSize[oldNet] = 0;
    this.freeNets.push(oldNet);
    this.energy += this.netEnergy(fixed, this.netSize[net]);
    this.netCount -= 1;
    this.joined[edge] = 1;
  }

  private reattach(face: number, added: number[]) {
    const part = this.walk(face, -1, false);
    const candidates: number[] = [];
    for (const item of part) {
      for (let k = this.incidentStart[item]; k < this.incidentStart[item + 1]; k += 1) {
        const edge = this.incident[k];
        if (this.netOf[this.otherFace(edge, item)] !== this.netOf[item]) candidates.push(edge);
      }
    }
    for (let i = 0; i < Math.min(REATTACH_TRIES, candidates.length); i += 1) {
      const pick = i + Math.floor(this.random() * (candidates.length - i));
      [candidates[i], candidates[pick]] = [candidates[pick], candidates[i]];
      if (this.tryJoin(candidates[i])) {
        added.push(candidates[i]);
        return;
      }
    }
  }

  // Rebuilds the nets and places around the edges a rejected move had changed.
  private relabel(energy: number, changedEdges: number[]) {
    const nets = new Set<number>();
    const faces: number[] = [];
    const seen = new Set<number>();
    for (const edge of changedEdges) {
      for (const seed of [this.edges[4 * edge], this.edges[4 * edge + 2]]) {
        if (seen.has(seed)) continue;
        for (const face of this.walk(seed, -1, false)) {
          nets.add(this.netOf[face]);
          seen.add(face);
          faces.push(face);
        }
      }
    }
    for (const net of nets) {
      if (this.netSize[net] > 0) {
        this.netSize[net] = 0;
        this.freeNets.push(net);
        this.netCount -= 1;
      }
    }
    for (const face of faces) this.netOf[face] = -1;
    for (const face of faces) {
      if (this.netOf[face] >= 0) continue;
      const net = this.freeNets.pop()!;
      const component = this.walk(face, -1, true);
      for (const item of component) this.netOf[item] = net;
      this.netSize[net] = component.length;
      this.netCount += 1;
    }
    this.energy = energy;
  }
}
