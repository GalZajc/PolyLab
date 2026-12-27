// Arranges nets on one page so that they can be printed as large as possible.
//
// The page and every net, turned to many angles, are bitmaps. A net's bitmap covers each cell it touches, so nets whose
// bitmaps do not meet cannot overlap. For one angle all positions in a row of the page are tested at once with bit
// operations. Each time all nets fit, the scale grows a little and the search goes on in other orders.

// ---- Parameters ----
const CELL_MM = [2.4, 1.2, 0.7];            // bitmap resolution, from the first quick tries to the final ones
const STAGE_SHARE = [0.3, 0.75, 1];         // part of the time after which the next resolution starts
const ANGLES = 48;                          // directions tried for every net
const START_FILL = 0.6;                     // first guess: this share of the page is covered
const FIRST_STEP = 0.1;                     // growth of the scale after a success,
const LAST_STEP = 0.004;                    // which halves after a few failures until it reaches this
const FAILURES_PER_STEP = 4;
const SHRINK = 0.85;                        // while nothing fits at all

export interface PackPiece {
  /** Outline as separate edges x1, y1, x2, y2, in any order. */
  edges: Float64Array;
  /** Edges x1, y1, x2, y2 that get a glue tab on their right-hand side. */
  tabEdges?: Float64Array;
}

/** All lengths in millimetres. */
export interface PackPage {
  width: number;
  height: number;
  gap: number;
  tabHeight?: number;
  tabAngle?: number;
}

export interface PackResult {
  /** Millimetres per unit of the pieces. */
  scale: number;
  /** Every point of a piece is scaled, turned by the angle and then moved by x and y from the corner of the page. */
  places: { angle: number; x: number; y: number }[];
}

interface Mask {
  width: number;
  height: number;
  /** Position of the piece's origin relative to the mask's corner, in cells. */
  originX: number;
  originY: number;
  /** Filled cells as row, first, last. */
  runs: Int32Array;
}

export class Packer {
  best: PackResult | null = null;

  private readonly random: () => number;
  private readonly areas: number[];
  private readonly masks = new Map<string, Mask | null>();
  private order: number[];
  private bestOrder: number[];
  private failures = 0;
  private step = FIRST_STEP;
  private scale: number;
  private stage = -1;

  // Bitmap of the page. Level k tells for every cell whether one of the next 2^k cells is taken.
  private columns = 0;
  private rows = 0;
  private words = 0;
  private taken: Uint32Array[] = [];

  constructor(private readonly pieces: PackPiece[], private readonly page: PackPage, seed: number) {
    let state = seed >>> 0;
    this.random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return ((state ^ (state >>> 15)) >>> 0) / 4294967296;
    };
    this.areas = pieces.map(piece => {
      let area = 0;
      for (let i = 0; i < piece.edges.length; i += 4) {
        area += (piece.edges[i] * piece.edges[i + 3] - piece.edges[i + 2] * piece.edges[i + 1]) / 2;
      }
      return Math.abs(area);
    });
    this.order = pieces.map((_, index) => index).sort((a, b) => this.areas[b] - this.areas[a]);
    this.bestOrder = this.order.slice();
    // Tabs keep their height in millimetres, so their area only grows with the scale and not with its square.
    const area = this.areas.reduce((sum, value) => sum + value, 0);
    const tabArea = (page.tabHeight ?? 0) * pieces.reduce((sum, { tabEdges = new Float64Array() }) => {
      for (let i = 0; i < tabEdges.length; i += 4) sum += Math.hypot(tabEdges[i + 2] - tabEdges[i], tabEdges[i + 3] - tabEdges[i + 1]);
      return sum;
    }, 0);
    this.scale = (Math.sqrt(tabArea * tabArea + 4 * area * START_FILL * page.width * page.height) - tabArea) / (2 * area);
  }

  /** Works for the given time, which is `share` (0 to 1) of all the time there is. Returns true when the scale grew. */
  run(milliseconds: number, fromShare: number, toShare: number): boolean {
    const before = this.best?.scale ?? 0;
    const start = performance.now();
    if (this.pieces.length === 1) {
      if (!this.best) this.fitSingle();
      return !!this.best && this.best.scale > before;
    }
    let share = fromShare;
    do {
      this.useStage(STAGE_SHARE.findIndex(limit => share <= limit));
      if (this.arrange()) {
        this.bestOrder = this.order.slice();
        this.failures = 0;
        this.scale = this.best!.scale * (1 + this.step);
        this.masks.clear();
      } else {
        this.failures += 1;
        if (!this.best) {
          // Nothing fits yet: smaller until something does.
          this.scale *= SHRINK;
          this.masks.clear();
        } else if (this.failures % FAILURES_PER_STEP === 0 && this.step > LAST_STEP) {
          this.step = Math.max(LAST_STEP, this.step / 2);
          this.scale = this.best.scale * (1 + this.step);
          this.masks.clear();
        }
        this.order = this.bestOrder.slice();
        const swaps = 1 + Math.floor(this.random() * 3);
        for (let i = 0; i < swaps; i += 1) {
          const a = Math.floor(this.random() * this.order.length);
          const b = Math.min(this.order.length - 1, Math.floor(this.random() * this.order.length));
          [this.order[a], this.order[b]] = [this.order[b], this.order[a]];
        }
      }
      share = fromShare + (toShare - fromShare) * (performance.now() - start) / milliseconds;
    } while (share < toShare);
    return !!this.best && this.best.scale > before;
  }

  private useStage(stage: number) {
    const next = stage < 0 ? CELL_MM.length - 1 : stage;
    if (next === this.stage) return;
    this.stage = next;
    this.masks.clear();
    const cell = CELL_MM[next];
    this.columns = Math.floor(this.page.width / cell);
    this.rows = Math.floor(this.page.height / cell);
    this.words = Math.ceil(this.columns / 32) + 1;
    const levels = Math.ceil(Math.log2(this.columns)) + 1;
    this.taken = Array.from({ length: levels }, () => new Uint32Array(this.words * this.rows));
  }

  // ---- One piece only: the best direction of its bounding box ----

  private fitSingle() {
    const piece = this.pieces[0];
    const { width, height } = this.page;
    let scale = this.scale;
    for (let round = 0; round < 6; round += 1) {
      const points = this.getPoints(piece, scale);
      let best = { scale: 0, angle: 0, x: 0, y: 0 };
      for (let step = 0; step < 720; step += 1) {
        const angle = step * Math.PI / 720;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
        for (let i = 0; i < points.length; i += 2) {
          const x = c * points[i] - s * points[i + 1];
          const y = s * points[i] + c * points[i + 1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        const fit = Math.min(width / (maxX - minX), height / (maxY - minY));
        if (fit > best.scale) best = { scale: fit, angle, x: width / 2 - fit * (minX + maxX) / 2, y: height / 2 - fit * (minY + maxY) / 2 };
      }
      this.best = { scale: best.scale, places: [{ angle: best.angle, x: best.x, y: best.y }] };
      // Tabs keep their height in millimetres, so their share of the net changes with the scale.
      if (!piece.tabEdges || Math.abs(best.scale / scale - 1) < 1e-4) break;
      scale = best.scale;
    }
  }

  private getPoints(piece: PackPiece, scale: number): number[] {
    const points = Array.from(piece.edges);
    this.getTabs(piece, scale).forEach(tab => points.push(...tab));
    return points;
  }

  /** Corners of the tabs in units of the piece. */
  private getTabs(piece: PackPiece, scale: number): number[][] {
    if (!piece.tabEdges || !this.page.tabHeight) return [];
    const tabs: number[][] = [];
    for (let i = 0; i < piece.tabEdges.length; i += 4) {
      const [x1, y1, x2, y2] = piece.tabEdges.subarray(i, i + 4);
      tabs.push(getTabCorners(x1, y1, x2, y2, this.page.tabHeight / scale, this.page.tabAngle ?? 45));
    }
    return tabs;
  }

  // ---- Several pieces ----

  private arrange(): boolean {
    this.taken.forEach(level => level.fill(0));
    const places: PackResult['places'] = new Array(this.pieces.length);
    const cell = CELL_MM[this.stage];
    // Sometimes the pieces gather at the top of the page, sometimes more at its left side.
    const sideWeight = this.failures === 0 ? 0.02 : this.random() ** 2;
    const offset = this.failures === 0 ? 0 : Math.floor(this.random() * ANGLES);
    const stride = this.stage === 0 && this.pieces.length > 12 ? 2 : 1;

    for (const index of this.order) {
      let bestCost = Infinity;
      let bestMask: Mask | null = null;
      let bestAngle = 0;
      let [bestX, bestY] = [0, 0];
      for (let step = 0; step < ANGLES; step += stride) {
        const angleIndex = (step + offset) % ANGLES;
        const mask = this.getMask(index, angleIndex);
        if (!mask) continue;
        const found = this.findPlace(mask, sideWeight, bestCost);
        if (!found) continue;
        bestCost = found.cost;
        [bestMask, bestAngle, bestX, bestY] = [mask, angleIndex, found.x, found.y];
      }
      if (!bestMask) return false;
      this.occupy(bestMask, bestX, bestY);
      places[index] = {
        angle: bestAngle * 2 * Math.PI / ANGLES,
        x: (bestX + bestMask.originX) * cell,
        y: (bestY + bestMask.originY) * cell
      };
    }
    this.best = { scale: this.scale, places };
    return true;
  }

  private readonly blocked = new Uint32Array(64);

  private findPlace(mask: Mask, sideWeight: number, limit: number): { cost: number; x: number; y: number } | null {
    const { words, blocked, taken } = this;
    const { runs } = mask;
    const lastX = this.columns - mask.width;
    const lastY = this.rows - mask.height;
    if (lastX < 0 || lastY < 0) return null;
    const usedWords = (lastX >> 5) + 1;
    const tail = (lastX & 31) === 31 ? 0 : (0xffffffff << ((lastX & 31) + 1)) >>> 0;
    let best: { cost: number; x: number; y: number } | null = null;

    for (let y = 0; y <= lastY; y += 1) {
      const rowCost = y + mask.height;
      if (rowCost + sideWeight * mask.width >= limit) break;
      blocked.fill(0, 0, usedWords);
      blocked[usedWords - 1] = tail;
      let isFull = false;
      for (let i = 0; i < runs.length; i += 3) {
        const row = (y + runs[i]) * words;
        const first = runs[i + 1];
        const length = runs[i + 2] - first + 1;
        const level = 31 - Math.clz32(length);
        const table = taken[level];
        for (let part = 0; part < 2; part += 1) {
          const shift = part === 0 ? first : first + length - (1 << level);
          const skip = shift >> 5;
          const bits = shift & 31;
          for (let w = 0; w < usedWords; w += 1) {
            const at = row + w + skip;
            blocked[w] |= bits === 0 ? table[at] : (table[at] >>> bits) | (w + skip + 1 < words ? table[at + 1] << (32 - bits) : 0);
          }
          if (1 << level === length) break;
        }
        if ((i & 15) === 0) {
          isFull = true;
          for (let w = 0; w < usedWords; w += 1) {
            if (blocked[w] !== 0xffffffff) {
              isFull = false;
              break;
            }
          }
          if (isFull) break;
        }
      }
      if (isFull) continue;
      for (let w = 0; w < usedWords; w += 1) {
        const free = ~blocked[w] >>> 0;
        if (free === 0) continue;
        const x = 32 * w + 31 - Math.clz32(free & -free);
        const cost = rowCost + sideWeight * (x + mask.width);
        if (cost < limit) {
          limit = cost;
          best = { cost, x, y };
        }
        break;
      }
    }
    return best;
  }

  private occupy(mask: Mask, x: number, y: number) {
    const { runs } = mask;
    const { taken, words } = this;
    for (let i = 0; i < runs.length; i += 3) {
      const row = (y + runs[i]) * words;
      for (let column = x + runs[i + 1]; column <= x + runs[i + 2]; column += 1) taken[0][row + (column >> 5)] |= 1 << (column & 31);
    }
    for (let row = y; row < y + mask.height; row += 1) {
      for (let level = 1; level < taken.length; level += 1) {
        const shift = 1 << (level - 1);
        const skip = shift >> 5;
        const bits = shift & 31;
        const [from, to] = [taken[level - 1], taken[level]];
        for (let w = 0; w < words; w += 1) {
          const at = row * words + w;
          const moved = w + skip >= words ? 0
            : bits === 0 ? from[at + skip]
              : (from[at + skip] >>> bits) | (w + skip + 1 < words ? from[at + skip + 1] << (32 - bits) : 0);
          to[at] = from[at] | moved;
        }
      }
    }
  }

  private getMask(index: number, angleIndex: number): Mask | null {
    const key = `${index}|${angleIndex}`;
    let mask = this.masks.get(key);
    if (mask === undefined) {
      mask = this.createMask(this.pieces[index], angleIndex * 2 * Math.PI / ANGLES);
      this.masks.set(key, mask);
    }
    return mask;
  }

  private createMask(piece: PackPiece, angle: number): Mask | null {
    const cell = CELL_MM[this.stage];
    // A cell counts as touched when its centre is this close, so two pieces can never share a point.
    const reach = Math.SQRT1_2 + this.page.gap / 2 / cell;
    const factor = this.scale / cell;
    const [c, s] = [Math.cos(angle) * factor, Math.sin(angle) * factor];
    const shapes: Float64Array[] = [piece.edges, ...this.getTabs(piece, this.scale).map(toEdges)];
    let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
    const turned = shapes.map(edges => {
      const result = new Float64Array(edges.length);
      for (let i = 0; i < edges.length; i += 2) {
        const x = c * edges[i] - s * edges[i + 1];
        const y = s * edges[i] + c * edges[i + 1];
        result[i] = x;
        result[i + 1] = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return result;
    });
    // The page border needs no gap: only the piece itself has to stay inside.
    const width = Math.ceil(maxX - minX) + 1;
    const height = Math.ceil(maxY - minY) + 1;
    if (maxX - minX > this.columns || maxY - minY > this.rows) return null;
    const maskWidth = Math.min(width, this.columns);
    const maskHeight = Math.min(height, this.rows);
    const cells = new Uint8Array(maskWidth * maskHeight);
    const fillRun = (row: number, from: number, to: number) => {
      const first = Math.max(0, Math.ceil(from - minX - 0.5));
      const last = Math.min(maskWidth - 1, Math.floor(to - minX - 0.5));
      if (last >= first) cells.fill(1, row * maskWidth + first, row * maskWidth + last + 1);
    };
    turned.forEach(edges => {
      const crossings: number[][] = Array.from({ length: maskHeight }, () => []);
      for (let i = 0; i < edges.length; i += 4) {
        const [x1, y1, x2, y2] = [edges[i], edges[i + 1] - minY, edges[i + 2], edges[i + 3] - minY];
        const length = Math.hypot(x2 - x1, y2 - y1) || 1;
        const [nx, ny] = [-(y2 - y1) / length * reach, (x2 - x1) / length * reach];
        const firstRow = Math.max(0, Math.ceil(Math.min(y1, y2) - reach - 0.5));
        const lastRow = Math.min(maskHeight - 1, Math.floor(Math.max(y1, y2) + reach - 0.5));
        for (let row = firstRow; row <= lastRow; row += 1) {
          const y = row + 0.5;
          // The part of this row that lies within reach of the edge: two discs and the band between them.
          let [from, to] = [Infinity, -Infinity];
          const add = (x: number) => {
            if (x < from) from = x;
            if (x > to) to = x;
          };
          for (const [px, py] of [[x1, y1], [x2, y2]]) {
            const rest = reach * reach - (y - py) * (y - py);
            if (rest >= 0) {
              add(px - Math.sqrt(rest));
              add(px + Math.sqrt(rest));
            }
          }
          const band = [x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny];
          for (let k = 0; k < 8; k += 2) {
            const [ax, ay, bx, by] = [band[k], band[k + 1], band[(k + 2) % 8], band[(k + 3) % 8]];
            if ((ay <= y) !== (by <= y)) add(ax + (bx - ax) * (y - ay) / (by - ay));
          }
          if (to >= from) fillRun(row, from, to);
          if ((y1 <= y) !== (y2 <= y)) crossings[row].push(x1 + (x2 - x1) * (y - y1) / (y2 - y1));
        }
      }
      crossings.forEach((list, row) => {
        list.sort((a, b) => a - b);
        for (let i = 0; i + 1 < list.length; i += 2) fillRun(row, list[i], list[i + 1]);
      });
    });

    const runs: number[] = [];
    for (let row = 0; row < maskHeight; row += 1) {
      let first = -1;
      for (let column = 0; column <= maskWidth; column += 1) {
        const isFilled = column < maskWidth && cells[row * maskWidth + column] === 1;
        if (isFilled && first < 0) first = column;
        if (!isFilled && first >= 0) {
          runs.push(row, first, column - 1);
          first = -1;
        }
      }
    }
    return { width: maskWidth, height: maskHeight, originX: -minX, originY: -minY, runs: Int32Array.from(runs) };
  }
}

const toEdges = (corners: number[]) => Float64Array.from(
  { length: corners.length * 2 },
  (_, i) => corners[(2 * Math.floor(i / 4) + (i % 4)) % corners.length]
);

/** The same trapezoid as generateGlueTab in math.ts, as a flat list of corners. */
function getTabCorners(x1: number, y1: number, x2: number, y2: number, height: number, angle: number): number[] {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const slope = Math.tan(angle * Math.PI / 180);
  const inset = Math.min(height / slope, length / 2);
  height = inset * slope;
  return [
    x1, y1,
    x1 + ux * inset + uy * height, y1 + uy * inset - ux * height,
    x2 - ux * inset + uy * height, y2 - uy * inset - ux * height,
    x2, y2
  ];
}
