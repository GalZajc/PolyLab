// Folding hinges in rings of faces, such as six triangles around a point where nothing is cut.
//
// Going around every inner point or hole of the net, the folds together have to lead back to the first face. That leaves
// only some of the angles free: for one point with n hinges n - 3 of them. For entangled points it depends on the shape,
// and a net that lies flat can go on in ways that differ in what is free. So the freedom is not counted by a formula but
// measured at random folded shapes that can be reached from the present one.
import { Point3D, PolyNet } from '../types';
import { getRings } from './cuts';
import { FOLDED_BACK, FOLD_TIME, FoldSystem, getFlatLayout, getLargest, remove, SAME_FREE_SHAPE, SAME_SHAPE, SOFTNESS, toDegrees, Vector, wrap } from './foldSystem';

// ---- Parameters ----
const DEPENDENT = 1e-6;      // a hinge moves on its own if at least this part of it is independent
const SAMPLE_FOLD = 0.45;    // radians, how far the random shapes are from the present one
const SMALL_FOLD = 0.02;     // radians, for checking that a shape really goes on in a direction
const SAMPLES = 4;           // random shapes that are measured before looking for hinges that none of them moves
const SEARCH_TIME = 1500;    // ms, for finding hinges that move only in special ways
const SEARCH_LIMIT = 60000;  // ms, for finding the first shape with the chosen angles
const MAX_SHAPES = 24;
const SETTLED = 90;          // the search for other shapes ends when this many attempts find nothing new
const SETTLED_TIME = 800;    // ms, or when they take this long
const MAX_KNOWN = 40;
const IMPOSSIBLE = 1e-7;     // radians by which the side of a polygon on the sphere has to be too long

export class RingFold extends FoldSystem {
  /** For every way of moving that was found: perpendicular unit changes of the angles that keep all rings closed. */
  private readonly motions: Vector[][] = [];

  /** Holds all hinges that are entangled with the one given, including it. */
  constructor(net: PolyNet, hingeId: string) {
    const hinges = getRings(net).get(hingeId) ?? [];
    const root = net.connections.find(({ id }) => id === hingeId)?.faceAId ?? '';
    super(net, hinges, getFlatLayout(net, root));
    this.findMotions();
  }

  /**
   * How the net can move at a random shape near `from`. Points that lie flat seem to leave more free than they do, so
   * every direction is tried out. Null if the random shapes lead nowhere.
   */
  private getMotionNear(from: Vector, held: boolean[]): Vector[] | null {
    let angles = from;
    for (let step = 0; step < 4; step += 1) {
      const move = this.createMove();
      this.evaluate(angles, new Float64Array(this.rows));
      this.factor(held, SOFTNESS);
      this.keepClosed(move, held);
      const longest = getLargest(move);
      if (longest < 1e-6) return null; // nothing moves here
      angles = this.close(angles.map((angle, k) => angle + move[k] * SAMPLE_FOLD / 2 / longest), held) ?? angles;
    }
    const changes = this.getFreeChanges(angles, held);
    for (let n = 0; n < 2; n += 1) {
      const move = new Float64Array(angles.length);
      changes.forEach(change => { const part = this.random() - 0.5; change.forEach((value, k) => { move[k] += part * value; }); });
      const scale = SMALL_FOLD / getLargest(move);
      const goal = angles.map((angle, k) => angle + scale * move[k]);
      const next = this.close(goal, held);
      if (!next || getLargest(next.map((angle, k) => angle - goal[k])) > SMALL_FOLD / 4) return null;
    }
    return changes;
  }

  private findMotions() {
    const { hinges, start, motions } = this;
    const begin = performance.now();
    const fixed = hinges.map(() => false);
    const isMoved = (index: number) => motions.some(motion => getPart(motion, index) > DEPENDENT);
    const isFlat = start.every(angle => angle === 0); // then every shape has a mirror image
    // Hinges that cannot turn at all make everything else look singular, so the rest is measured again without them.
    for (let hasNew = true; hasNew;) {
      hasNew = false;
      for (let n = 0; n < SAMPLES; n += 1) {
        const motion = this.getMotionNear(start, fixed);
        if (motion) motions.push(motion);
        else if (n > 0 && motions.length === 0) break;
      }
      // A flat net can go on in several ways. Each hinge that did not move yet is turned to find the way that moves it.
      for (let index = 0; index < hinges.length; index += 1) {
        if (fixed[index] || isMoved(index)) continue;
        const held = fixed.map((isFixed, k) => isFixed || k === index);
        let canTurn = false;
        for (const fold of isFlat ? [SAMPLE_FOLD, SAMPLE_FOLD / 5] : [SAMPLE_FOLD, -SAMPLE_FOLD, SAMPLE_FOLD / 5, -SAMPLE_FOLD / 5]) {
          if (performance.now() - begin > SEARCH_TIME) break;
          const turned = this.close(start.map((angle, k) => (k === index ? angle + fold : angle)), held);
          if (!turned) continue;
          canTurn = true;
          const motion = this.getMotionNear(turned, fixed);
          if (motion) motions.push(motion);
          if (isMoved(index)) break;
        }
        if (!canTurn) fixed[index] = hasNew = true;
      }
      if (motions.length > 0 || fixed.every(Boolean)) break;
    }
  }

  /** How many more angles have to be chosen, and which hinges can still be chosen. */
  getChoices(chosen: string[]): { left: number; isOpen: (id: string) => boolean } {
    const indices = chosen.map(id => this.hinges.indexOf(id));
    const rests = this.motions.flatMap(motion => {
      let rest = motion;
      for (const index of indices) {
        if (getPart(rest, index) <= DEPENDENT) return [];
        rest = hold(rest, index);
      }
      return [rest];
    });
    return {
      left: Math.max(0, ...rests.map(rest => rest.length)),
      isOpen: id => {
        const index = this.hinges.indexOf(id);
        return index >= 0 && !indices.includes(index) && rests.some(rest => getPart(rest, index) > DEPENDENT);
      }
    };
  }

  /**
   * Whether the chosen angles leave some inner point without any shape. This is certain, unlike a search without result:
   * the hinges that are not chosen are the corners of a polygon on the sphere around the point. Its sides are known, and
   * together they are never longer than the circle that the faces fill when they lie flat. So it exists unless one side
   * is longer than all others together.
   */
  isImpossible(chosen: Map<string, number>): boolean {
    const angles = this.hinges.map(id => (chosen.get(id) ?? NaN) / toDegrees);
    return this.loops.some(({ turns, points }) => {
      const first = turns.findIndex(({ hinge }) => Number.isNaN(angles[hinge]));
      if (points.length > 0 || first < 0) return false;
      const sides: number[] = [];
      for (let n = first; n < first + turns.length;) {
        let next = n + 1;
        while (!Number.isNaN(angles[turns[next % turns.length].hinge])) next += 1;
        let end = turns[next % turns.length].axis;
        if (turns[next % turns.length].sign < 0) end = { x: -end.x, y: -end.y, z: -end.z };
        for (let k = next - 1; k > n; k -= 1) {
          const { hinge, sign, axis } = turns[k % turns.length];
          end = turnVector(end, axis, sign * angles[hinge]);
        }
        const { axis, sign } = turns[n % turns.length];
        sides.push(Math.acos(Math.max(-1, Math.min(1, sign * (axis.x * end.x + axis.y * end.y + axis.z * end.z)))));
        n = next;
      }
      const total = sides.reduce((sum, side) => sum + side, 0);
      return 2 * Math.max(...sides) - total > IMPOSSIBLE;
    });
  }

  /**
   * Looks for shapes with the chosen angles. Yields after every attempt: all shapes so far if a new one was found, the
   * one nearest to the present shape first, otherwise null. If some angles are still free, each shape is the nearest one
   * around. Shapes are angles in degrees in the order of the hinges. `last` is the shape shown so far: angles that are
   * given one after another are followed from there.
   */
  * search(chosen: Map<string, number>, last?: number[]): Generator<number[][] | null, void> {
    const { hinges, loops, start } = this;
    if (this.isImpossible(chosen)) return;
    const held = hinges.map(id => chosen.has(id));
    const goal = start.map((angle, k) => (held[k] ? wrap(chosen.get(hinges[k])! / toDegrees) : angle));
    const isComplete = this.getChoices([...chosen.keys()]).left === 0;
    const shapes: Vector[] = [];
    let begin = performance.now();
    let spent = 0; // ms, without the pauses between attempts
    let since = 0; // ms, until the last new shape
    const getUntil = () => performance.now() + FOLD_TIME;

    /** Ends an attempt. Returns what to yield. */
    const add = (angles: Vector | null): number[][] | null => {
      const found = angles && this.tidy(isComplete ? angles : this.relax(angles, held, getUntil()), held);
      spent += performance.now() - begin;
      const shape = found?.map((angle, k) => (held[k] ? goal[k] : wrap(angle)));
      if (!shape || shapes.some(other => other.every((angle, k) => Math.abs(wrap(angle - shape[k])) < (isComplete ? SAME_SHAPE : SAME_FREE_SHAPE)))) return null;
      shapes.push(shape);
      since = spent;
      shapes.sort((a, b) => this.getDistance(a) - this.getDistance(b));
      // Faces that lie on each other are shown only if nothing else is possible.
      const open = shapes.filter(other => other.every((angle, k) => held[k] || Math.abs(angle) < Math.PI - FOLDED_BACK));
      return (open.length > 0 ? open : shapes).map(angles => (
        Array.from(angles, (angle, k) => (held[k] ? chosen.get(hinges[k])! : Math.abs(angle * toDegrees) < 1e-9 ? 0 : angle * toDegrees))
      ));
    };
    const pause = function* (found: number[][] | null) {
      yield found;
      begin = performance.now();
    };

    const shown = last && Float64Array.from(last, angle => angle / toDegrees);
    if (shown) yield* pause(add(this.foldTo(shown, goal, held, getUntil())));
    yield* pause(add(this.foldTo(start, goal, held, getUntil())));
    yield* pause(add(this.close(goal, held))); // paper can get stuck on the way, although the shape exists

    // Flips lead to shapes that no way of folding leads to. As long as nothing fits, the gaps that are left are lowered with them.
    const known = [shown ?? start]; // closed shapes, with other angles
    const descent = this.descend(goal, held, known);
    for (let n = 1, lastNew = 0; shapes.length < MAX_SHAPES; n += 1) {
      if (shapes.length === 0 ? spent > SEARCH_LIMIT : n - lastNew > SETTLED || spent - since > SETTLED_TIME) return;
      let found: Vector | null = null;
      if (shapes.length === 0 && n % 3 > 0) {
        found = descent.next().value;
      } else if (n % 3 === 0) {
        // Another shape with the angles that were right already, then the new angles.
        const from = this.pick(shapes.length > 0 ? shapes : known);
        const isRight = held.map((isHeld, k) => isHeld && Math.abs(wrap(from[k] - goal[k])) < SAME_SHAPE);
        const flipped = this.close(this.flip(from, isRight, this.pick(loops)), isRight);
        if (flipped) {
          if (shapes.length === 0 && known.length < MAX_KNOWN) known.push(flipped);
          found = this.close(flipped.map((angle, k) => (held[k] ? goal[k] : angle)), held);
        }
      } else if (n % 6 < 3) {
        found = this.foldTo(this.wander(shown && n % 12 < 6 ? shown : start, n % 6 === 1 ? 0.3 : 0.8), goal, held, getUntil());
      } else {
        found = this.close(goal.map((angle, k) => (held[k] ? angle : n % 6 === 4 ? angle + this.random() - 0.5 : (2 * this.random() - 1) * Math.PI)), held);
      }
      const news = add(found);
      if (news) lastNew = n;
      yield* pause(news);
    }
  }

  /** Runs a search to its end, or only to the first shape. */
  solve(chosen: Map<string, number>, findsAll: boolean, last?: number[]): number[][] {
    let shapes: number[][] = [];
    for (const found of this.search(chosen, last)) {
      if (found) shapes = found;
      if (shapes.length > 0 && !findsAll) break;
    }
    return shapes;
  }
}

let lastFold: { net: PolyNet; fold: RingFold } | null = null;

/** The rings that a hinge belongs to, or null if it can turn alone. */
export function getRingFold(net: PolyNet, hingeId: string): RingFold | null {
  if (!getRings(net).has(hingeId)) return null;
  if (lastFold?.net !== net || !lastFold.fold.hinges.includes(hingeId)) lastFold = { net, fold: new RingFold(net, hingeId) };
  return lastFold.fold;
}

/** Turns a vector around a unit vector. */
function turnVector({ x, y, z }: Point3D, u: Point3D, angle: number): Point3D {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const along = (u.x * x + u.y * y + u.z * z) * (1 - cos);
  return {
    x: cos * x + sin * (u.y * z - u.z * y) + along * u.x,
    y: cos * y + sin * (u.z * x - u.x * z) + along * u.y,
    z: cos * z + sin * (u.x * y - u.y * x) + along * u.z
  };
}

/** How much of a hinge can move in perpendicular unit changes, from 0 to 1. */
export const getPart = (changes: Vector[], index: number) => changes.reduce((sum, change) => sum + change[index] ** 2, 0);

/** The changes that leave a hinge as it is, again perpendicular to each other. */
function hold(changes: Vector[], index: number): Vector[] {
  const length = Math.sqrt(getPart(changes, index));
  // A reflection after which only the first change moves the hinge.
  const mirror = changes.map(change => change[index]);
  mirror[0] += mirror[0] < 0 ? -length : length;
  const square = mirror.reduce((sum, value) => sum + value * value, 0);
  const mixed = new Float64Array(changes[0].length);
  changes.forEach((change, n) => change.forEach((value, k) => { mixed[k] += mirror[n] * value; }));
  return changes.slice(1).map((change, n) => {
    const kept = change.map((value, k) => value - 2 * mirror[n + 1] * mixed[k] / square);
    kept[index] = 0;
    return kept;
  });
}
