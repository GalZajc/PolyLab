// Tells whether gluing two nets makes one that touches or overlaps itself. Such a net cannot be cut out, and where its
// edges lie on each other it does not show which of them are hinges.
import { Connection, PolyNet } from '../types';
import { getPlanarComponent } from './math';
import { createUnfoldProblem } from './meshToNet';
import { UnfoldProblem, Unfolder } from './unfold';

/** The same test as in the search for nets, but for faces that keep their places on the canvas. */
class TouchTest extends Unfolder {
  constructor(problem: UnfoldProblem, places: { x: number; y: number; rotation: number }[]) {
    super(problem, 1);
    places.forEach(({ x, y, rotation }, face) => this.setPlace(face, Math.cos(rotation), Math.sin(rotation), x, y));
    this.joined.fill(1);
  }

  /** `edge` joins the first `split` faces with the others. */
  touches(split: number, edge: number): boolean {
    for (let a = 0; a < split; a += 1) {
      for (let b = split; b < this.faceCount; b += 1) if (this.facesCollide(a, b, edge)) return true;
    }
    return false;
  }
}

/** `joint` glues two nets that already lie at their places in `net`. Only what the two do to each other counts. */
export function doesJointTouch(net: PolyNet, joint: Connection): boolean {
  const apart: PolyNet = { faces: net.faces, connections: net.connections.filter(conn => conn.id !== joint.id) };
  const first = [...getPlanarComponent(apart, joint.faceAId)];
  const ids = [...first, ...getPlanarComponent(apart, joint.faceBId)];
  const indexOf = new Map(ids.map((id, index) => [id, index]));
  const joins = [...apart.connections.filter(conn => !conn.separate && indexOf.has(conn.faceAId)), joint].map(conn => ({
    faceA: indexOf.get(conn.faceAId)!, edgeA: conn.edgeAIndex,
    faceB: indexOf.get(conn.faceBId)!, edgeB: conn.edgeBIndex,
    foldAngle: conn.foldAngle
  }));
  const problem = createUnfoldProblem({ ids, definitions: ids.map(id => net.faces[id].def), joins, bodyCount: 1 });
  return new TouchTest(problem, ids.map(id => net.faces[id].transform)).touches(first.length, joins.length - 1);
}
