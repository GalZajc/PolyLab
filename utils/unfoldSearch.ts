// Runs the searches for nets on several processor cores and decides when to stop looking for something better.
import type { PackPage, PackPiece, PackResult } from './packing';
import { t } from './i18n';
import type { UnfoldProblem, UnfoldSolution } from './unfold';
import type { NetLayout, UnfoldWorkerInput } from './unfold.worker';

// ---- Parameters ----
const MAX_WORKERS = 6;
const FREE_CORES = 2;                       // left for the rest of the computer
const FEWEST = { patience: 30, limit: 180 }; // seconds without a better solution, or as long as the last better one took; and in all
const COMPACT = { patience: 8, patiencePerFace: 0.02, limit: 30 };
const PACKING = { shortest: 1.5, perEdge: 0.005, longest: 7 }; // seconds, by the number of outline edges and tabs
const MIN_GAIN = 1.01;                      // more nets have to make the model this much larger than fewer nets
/** Nets allowed beyond the fewest possible, for every step of the slider. */
export const EXTRA_NETS = [0, 1, 2, 4, 7, 12];

export interface NetSearchStatus {
  phase: 'fewest' | 'compact' | 'pack' | 'done';
  solution: UnfoldSolution | null;
  /** The places on the page, once they are known. */
  layout: NetLayout | null;
}

function startWorkers<T>(createInput: (seed: number) => UnfoldWorkerInput, onResult: (result: T, worker: Worker) => void, onError: (error: Error) => void) {
  const count = Math.max(1, Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 4) - FREE_CORES));
  const workers = Array.from({ length: count }, (_, index) => {
    const worker = new Worker(new URL('./unfold.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<T>) => onResult(event.data, worker);
    worker.onerror = event => onError(new Error(event.message || t('The search for nets failed.')));
    worker.postMessage(createInput(index + 1));
    return worker;
  });
  return { workers, stop: () => workers.forEach(worker => worker.terminate()) };
}

/** Arranges fixed pieces on a page. Returns a function that stops the search. */
export function startPacking(pieces: PackPiece[], page: PackPage, onBetter: (result: PackResult) => void, onEnd: (error?: Error) => void): () => void {
  let bestScale = 0;
  const edgeCount = pieces.reduce((sum, piece) => sum + (piece.edges.length + (piece.tabEdges?.length ?? 0)) / 4, 0);
  const seconds = Math.min(PACKING.longest, PACKING.shortest + PACKING.perEdge * edgeCount);
  const pool = startWorkers<PackResult>(
    seed => ({ kind: 'pack', pieces, page, seed, seconds }),
    result => {
      if (result.scale <= bestScale) return;
      bestScale = result.scale;
      onBetter(result);
      if (pieces.length === 1) end();
    },
    error => end(error)
  );
  const timer = window.setTimeout(() => end(), 1000 * (seconds + 0.5));
  const stop = () => {
    window.clearTimeout(timer);
    pool.stop();
  };
  const end = (error?: Error) => {
    stop();
    onEnd(error);
  };
  return stop;
}

/** Finds the fewest nets first, and then compact ones for the chosen step of the slider. */
export class NetSearch {
  private level: number;
  private fewest: UnfoldSolution | null = null;
  private isFewestDone = false;
  private readonly layouts = new Map<number, NetLayout>();
  private readonly finished = new Set<number>();
  private stopWork: () => void = () => {};

  constructor(
    private readonly problem: UnfoldProblem,
    private readonly lowerBound: number,
    private readonly page: PackPage,
    level: number,
    private readonly onStatus: (status: NetSearchStatus) => void,
    private readonly onError: (error: Error) => void
  ) {
    this.level = level;
    this.findFewest();
  }

  setLevel(level: number) {
    this.level = level;
    if (this.isFewestDone) this.findLayout();
  }

  stop() {
    this.stopWork();
  }

  private report(phase: NetSearchStatus['phase']) {
    const layout = this.layouts.get(this.level) ?? null;
    this.onStatus({ phase, solution: layout ?? this.fewest, layout });
  }

  private fail = (error: Error) => {
    this.stopWork();
    this.onError(error);
  };

  // Runs until isOver says so.
  private watch(isOver: (now: number) => boolean, stopPool: () => void, next: () => void) {
    const start = performance.now();
    const timer = window.setInterval(() => {
      if (isOver((performance.now() - start) / 1000)) end();
    }, 200);
    this.stopWork = () => {
      window.clearInterval(timer);
      stopPool();
    };
    const end = () => {
      this.stopWork();
      next();
    };
  }

  private findFewest() {
    const start = performance.now();
    let bestAt = 0;
    const pool = startWorkers<UnfoldSolution>(
      seed => ({ kind: 'fewest', problem: this.problem, seed }),
      (solution, sender) => {
        if (this.fewest && solution.netCount >= this.fewest.netCount) return;
        this.fewest = solution;
        bestAt = (performance.now() - start) / 1000;
        this.report('fewest');
        pool.workers.forEach(worker => { if (worker !== sender) worker.postMessage({ kind: 'adopt', solution } as UnfoldWorkerInput); });
      },
      this.fail
    );
    this.report('fewest');
    this.watch(
      now => !!this.fewest && (this.fewest.netCount <= this.lowerBound || now > FEWEST.limit || now - bestAt > Math.max(FEWEST.patience, bestAt)),
      pool.stop,
      () => {
        this.isFewestDone = true;
        this.findLayout();
      }
    );
  }

  private findLayout() {
    this.stopWork();
    const level = this.level;
    if (this.finished.has(level)) {
      this.report('done');
      return;
    }
    const faceCount = this.problem.faceStart.length - 1;
    const maxNets = Math.min(faceCount, this.fewest!.netCount + EXTRA_NETS[level]);
    const start = performance.now();
    let bestAt = 0;
    const pool = startWorkers<NetLayout>(
      seed => ({ kind: 'compact', problem: this.problem, seed, start: this.fewest!, maxNets, page: this.page }),
      layout => {
        if (layout.scale <= (this.layouts.get(level)?.scale ?? 0)) return;
        this.layouts.set(level, layout);
        bestAt = (performance.now() - start) / 1000;
        this.report('compact');
      },
      this.fail
    );
    this.report('compact');
    const patience = COMPACT.patience + Math.min(COMPACT.limit / 3, COMPACT.patiencePerFace * faceCount);
    this.watch(
      now => this.layouts.has(level) && (now > COMPACT.limit || now - bestAt > Math.min(patience, 1 + 0.3 * faceCount)),
      pool.stop,
      () => this.packLayout(level)
    );
  }

  private packLayout(level: number) {
    const layout = this.layouts.get(level)!;
    const finish = () => {
      // Fewer nets are better when more of them gain nothing.
      for (let lower = 0; lower < level; lower += 1) {
        const other = this.layouts.get(lower);
        if (other && this.layouts.get(level)!.scale < MIN_GAIN * other.scale) this.layouts.set(level, other);
      }
      this.finished.add(level);
      this.report('done');
    };
    if (layout.pieces.length === 1) {
      finish();
      return;
    }
    this.report('pack');
    this.stopWork = startPacking(layout.pieces, this.page, result => {
      if (result.scale <= this.layouts.get(level)!.scale) return;
      this.layouts.set(level, { ...layout, ...result });
      this.report('pack');
    }, error => (error ? this.fail(error) : finish()));
  }
}
