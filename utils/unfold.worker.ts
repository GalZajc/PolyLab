import { Compactor } from './compact';
import { PackPage, PackPiece, PackResult, Packer } from './packing';
import { UnfoldProblem, UnfoldSolution, Unfolder } from './unfold';

// ---- Parameters ----
const SLICE_MS = 150;                       // work between two looks at the messages from outside
const CYCLE_SECONDS_PER_FACE = 0.015;       // length of one cooling cycle of the compact nets,
const CYCLE_SECONDS = [0.3, 12];            // within these limits
const CYCLE_HEATS = [1, 3, 0.4];            // cycles take turns between these starting temperatures
const TRY_PACKING_SECONDS = 0.8;            // packing time for every set of compact nets
const TRY_PACKING_SHARE = 0.7;              // stays with the coarser bitmaps

/** Nets with their places on a page. */
export interface NetLayout extends UnfoldSolution, PackResult {
  pieces: PackPiece[];
}

export type UnfoldWorkerInput =
  /** Look for as few nets as possible. */
  | { kind: 'fewest'; problem: UnfoldProblem; seed: number }
  /** A better solution from another worker. */
  | { kind: 'adopt'; solution: UnfoldSolution }
  /** Reshape the nets, with at most maxNets of them, so that they get as large as possible on the page. */
  | { kind: 'compact'; problem: UnfoldProblem; seed: number; start: UnfoldSolution; maxNets: number; page: PackPage }
  /** Only arrange the pieces on the page. */
  | { kind: 'pack'; pieces: PackPiece[]; seed: number; page: PackPage; seconds: number };

let job: Generator<void> | null = null;
let unfolder: Unfolder | null = null;

self.onmessage = ({ data }: MessageEvent<UnfoldWorkerInput>) => {
  if (data.kind === 'adopt') {
    unfolder?.adopt(data.solution);
    return;
  }
  job = data.kind === 'fewest' ? findFewest(data.problem, data.seed)
    : data.kind === 'compact' ? compact(data.problem, data.seed, data.start, data.maxNets, data.page)
      : pack(data.pieces, data.page, data.seed, data.seconds);
  work();
};

// Jobs run in slices, so that messages can come in between.
function work() {
  if (!job!.next().done) setTimeout(work);
}

function* findFewest(problem: UnfoldProblem, seed: number): Generator<void> {
  unfolder = new Unfolder(problem, seed);
  unfolder.run(SLICE_MS);
  self.postMessage(unfolder.best);
  while (unfolder.best.netCount > unfolder.lowerBound) {
    yield;
    if (unfolder.run(SLICE_MS)) self.postMessage(unfolder.best);
  }
}

function* compact(problem: UnfoldProblem, seed: number, start: UnfoldSolution, maxNets: number, page: PackPage): Generator<void> {
  const compactor = new Compactor(problem, seed, start, maxNets);
  const duration = 1000 * Math.min(CYCLE_SECONDS[1], Math.max(CYCLE_SECONDS[0], CYCLE_SECONDS_PER_FACE * compactor.faceCount));
  let best: NetLayout | null = null;
  const evaluate = function* (): Generator<void> {
    const pieces = compactor.getPieces();
    const packer = new Packer(pieces, page, seed);
    const slices = pieces.length === 1 ? 1 : Math.ceil(1000 * TRY_PACKING_SECONDS / SLICE_MS);
    for (let i = 0; i < slices; i += 1) {
      packer.run(SLICE_MS, TRY_PACKING_SHARE * i / slices, TRY_PACKING_SHARE * (i + 1) / slices);
      yield;
    }
    if (!packer.best || (best && packer.best.scale <= best.scale)) return;
    best = { ...compactor.solution, ...packer.best, pieces };
    self.postMessage(best);
  };

  if (seed === 1 && start.netCount <= maxNets) yield* evaluate();
  for (let cycle = 0; ; cycle += 1) {
    // Every other cycle improves the best layout, the rest look for a different one.
    compactor.setNets(cycle % 2 === 1 && best ? (best as NetLayout).joined : start.joined);
    const heat = CYCLE_HEATS[(cycle + seed) % CYCLE_HEATS.length];
    let spent = 0;
    while (spent < duration) {
      const begin = performance.now();
      while (performance.now() - begin < SLICE_MS) {
        compactor.anneal(50, Math.min(1, (spent + performance.now() - begin) / duration), heat);
      }
      spent += performance.now() - begin;
      yield;
    }
    yield* evaluate();
  }
}

function* pack(pieces: PackPiece[], page: PackPage, seed: number, seconds: number): Generator<void> {
  const packer = new Packer(pieces, page, seed);
  const slices = pieces.length === 1 ? 1 : Math.ceil(1000 * seconds / SLICE_MS);
  for (let i = 0; i < slices; i += 1) {
    if (packer.run(SLICE_MS, i / slices, (i + 1) / slices)) self.postMessage(packer.best);
    yield;
  }
}
