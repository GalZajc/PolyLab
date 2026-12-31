// Distances and angles between picked vertices, edges and faces, in the flat net and in the folded body.
import { MagnetEdge, MagnetVertex, MeasureKind, MeasurePick, PlacedFace, Point2D, Point3D, PolyNet } from '../types';
import { evaluateExact } from './expression';
import { findAngleFormula, findDegreesFormula, findLengthFormula } from './exactAngles';
import { applyMatrix4, compute3DLayout, createTransform2D, applyTransform2D, cross3, distance3, dot3, length3, Mat4, normalize3, scale3, add3, sub3 } from './math';

// ---- Parameters ----
const UNIT = 60; // drawn length of an edge that is 1 long
const SAME_POINT = 1e-4;
const MEETING_POINT = 0.06; // corners this close in 3D are one
const OPEN_COLORS = ['#22c55e', '#8b5cf6', '#facc15', '#ef4444']; // of picks that still have several places in 2D
const NORMAL_LENGTH = 40; // of the drawn normal of a face
const MAX_REFINED_HINGES = 200; // in larger bodies the fold angles are taken as they are

/** How many things are picked before there is a value. A fourth vertex turns the angle at a vertex into one between two lines. */
export const PICKS_NEEDED: Record<MeasureKind, [least: number, most: number]> = {
  distance: [2, 2],
  edgeAngle: [2, 2],
  vertexAngle: [3, 4],
  faceAngle: [2, 2]
};

export const picksVertices = (kind: MeasureKind) => kind === 'distance' || kind === 'vertexAngle';

/** Where a face lies: its points and its normal. */
export interface FacePlace {
  point: (local: Point2D) => Point3D;
  normal: Point3D;
}
export type Segment = [Point3D, Point3D];

export const placeInNet = ({ transform }: PlacedFace): FacePlace => {
  const matrix = createTransform2D(transform.x, transform.y, transform.rotation);
  return { point: local => ({ ...applyTransform2D(matrix, local), z: 0 }), normal: { x: 0, y: 0, z: 1 } };
};

export const placeInBody = (matrix: Mat4): FacePlace => ({
  point: ({ x, y }) => applyMatrix4({ x, y, z: 0 }, matrix),
  normal: { x: matrix[2], y: matrix[6], z: matrix[10] }
});

type GetPlace = (faceId: string) => FacePlace | null;

const getFlatPlace = (net: PolyNet): GetPlace => faceId => (net.faces[faceId] ? placeInNet(net.faces[faceId]) : null);
const getBodyPlace = (net: PolyNet, faceId: string): GetPlace => {
  const { matrices } = compute3DLayout(net, faceId);
  return id => (matrices[id] ? placeInBody(matrices[id]) : null);
};

/** The corner or the two ends of the edge. */
function getPoints(net: PolyNet, pick: MeasurePick, getPlace: GetPlace): Point3D[] {
  const place = getPlace(pick.faceId);
  if (!place) return [];
  const { vertices } = net.faces[pick.faceId].def;
  if ('vertexIndex' in pick) return [place.point(vertices[pick.vertexIndex])];
  if ('edgeIndex' in pick) return [place.point(vertices[pick.edgeIndex]), place.point(vertices[(pick.edgeIndex + 1) % vertices.length])];
  return [];
}

const meet = (a: Point3D[], b: Point3D[], tolerance: number) => a.length > 0 && a.length === b.length
  && (a.every((point, i) => distance3(point, b[i]) < tolerance) || a.every((point, i) => distance3(point, b[b.length - 1 - i]) < tolerance));

/** Whether both are the same face, or a corner or an edge at the same place. */
const isSame = (net: PolyNet, a: MeasurePick, b: MeasurePick, getPlace: GetPlace, tolerance: number) =>
  ('vertexIndex' in a || 'edgeIndex' in a ? meet(getPoints(net, a, getPlace), getPoints(net, b, getPlace), tolerance) : a.faceId === b.faceId);

/** All places in 2D that are the picked corner or edge in 3D. */
function getOptions(net: PolyNet, pick: MeasurePick): MeasurePick[] {
  const getPlace = getBodyPlace(net, pick.faceId);
  const own = getPoints(net, pick, getPlace);
  const found: { option: MeasurePick; points: Point3D[] }[] = [];
  Object.values(net.faces).forEach(({ id: faceId, def }) => def.vertices.forEach((_, index) => {
    const option: MeasurePick = 'vertexIndex' in pick ? { faceId, vertexIndex: index } : { faceId, edgeIndex: index };
    if (!meet(own, getPoints(net, option, getPlace), MEETING_POINT)) return;
    const points = getPoints(net, option, getFlatPlace(net));
    if (!found.some(other => meet(points, other.points, SAME_POINT))) found.push({ option, points });
  }));
  return found.map(({ option }) => option);
}

/** The picks whose faces still exist. Those made in 3D get their options and a color, if there are several places in 2D. */
export function resolvePicks(net: PolyNet, picks: MeasurePick[]): MeasurePick[] {
  return picks.filter(pick => net.faces[pick.faceId]).map((pick, index) => {
    const options = pick.isFrom3D && ('vertexIndex' in pick || 'edgeIndex' in pick) ? getOptions(net, pick) : [];
    return options.length > 1 ? { ...pick, options, color: OPEN_COLORS[index] } : pick;
  });
}

/** A new pick settles a colored one in 2D, takes out one that is already picked, or is added. After a complete measurement it starts a new one. */
export function addPick(net: PolyNet, kind: MeasureKind, picks: MeasurePick[], pick: MeasurePick): MeasurePick[] {
  const getPlace = pick.isFrom3D ? getBodyPlace(net, pick.faceId) : getFlatPlace(net);
  const tolerance = pick.isFrom3D ? MEETING_POINT : SAME_POINT;
  if (!pick.isFrom3D) {
    const settled = picks.findIndex(other => other.options?.some(option => isSame(net, pick, option, getPlace, tolerance)));
    if (settled >= 0) return picks.map((other, index) => (index === settled ? pick : other));
  }
  const rest = picks.filter(other => !isSame(net, pick, other, getPlace, tolerance));
  if (rest.length < picks.length) return rest;
  return picks.length >= PICKS_NEEDED[kind][1] ? [pick] : [...picks, pick];
}

/** The lines that show a measurement, also an unfinished one. Null if a picked face has no place. */
export function getMeasureLines(net: PolyNet, kind: MeasureKind, picks: MeasurePick[], getPlace: GetPlace, middle?: Point3D): Segment[] | null {
  const places = picks.map(pick => (net.faces[pick.faceId] ? getPlace(pick.faceId) : null));
  if (places.includes(null)) return null;
  const corner = (index: number, vertexIndex: number) => {
    const { vertices } = net.faces[picks[index].faceId].def;
    return places[index]!.point(vertices[vertexIndex % vertices.length]);
  };

  if (kind === 'faceAngle') {
    const centers = picks.map((pick, index) => {
      const { vertices } = net.faces[pick.faceId].def;
      const sum = vertices.reduce((total, { x, y }) => ({ x: total.x + x, y: total.y + y }), { x: 0, y: 0 });
      return places[index]!.point({ x: sum.x / vertices.length, y: sum.y / vertices.length });
    });
    // Both normals leave the body or both enter it, so the angle between them does not depend on the side.
    const outwards = middle ? centers.reduce((sum, center, index) => sum + dot3(sub3(center, middle), places[index]!.normal), 0) : 1;
    return centers.map((center, index) => [center, add3(center, scale3(places[index]!.normal, outwards < 0 ? -NORMAL_LENGTH : NORMAL_LENGTH))]);
  }
  if (kind === 'edgeAngle') {
    return (picks as MagnetEdge[]).map(({ edgeIndex }, index) => [corner(index, edgeIndex), corner(index, edgeIndex + 1)]);
  }
  const points = (picks as MagnetVertex[]).map(({ vertexIndex }, index) => corner(index, vertexIndex));
  if (points.length === 4) return [[points[0], points[1]], [points[2], points[3]]];
  if (points.length === 3) return [[points[1], points[0]], [points[1], points[2]]];
  return points.length === 2 ? [[points[0], points[1]]] : [];
}

const angleBetween = (a: Point3D, b: Point3D) => Math.atan2(length3(cross3(a, b)), dot3(a, b)) * 180 / Math.PI;

/** The distance, or the angle in degrees. Null where it is not defined. */
function getValue(kind: MeasureKind, picks: MeasurePick[], lines: Segment[]): number | null {
  if (kind === 'distance') return distance3(...lines[0]) / UNIT;
  const [first, second] = lines.map(([start, end]) => sub3(end, start));
  if (length3(first) < SAME_POINT || length3(second) < SAME_POINT) return null;
  const [a, b] = [normalize3(first), normalize3(second)];
  if (kind === 'faceAngle' || picks.length === 3) return angleBetween(a, b);
  const angle = angleBetween(a, b);
  if (kind === 'edgeAngle') {
    // Two edges with a common vertex have the angle at that vertex.
    for (const i of [0, 1]) for (const j of [0, 1]) {
      if (distance3(lines[0][i], lines[1][j]) < SAME_POINT && distance3(lines[0][1 - i], lines[1][1 - j]) >= SAME_POINT) return i === j ? angle : 180 - angle;
    }
  }
  return Math.min(angle, 180 - angle); // lines have no direction
}

export interface MeasuredValue {
  value: number;
  formula: string | null; // Mathematica input, if a short one gives the value
}

const describe = (kind: MeasureKind, value: number | null): MeasuredValue | null =>
  (value === null ? null : { value, formula: kind === 'distance' ? findLengthFormula(value) : findDegreesFormula(value) });

/** The body with fold angles to all digits, where their formulas are known. */
function refineAngles(net: PolyNet, faceId: string, matrices: Record<string, Mat4>): Record<string, Mat4> {
  const hinges = net.connections.filter(conn => matrices[conn.faceAId] && matrices[conn.faceBId]);
  if (hinges.length > MAX_REFINED_HINGES) return matrices;
  const refined = new Map(hinges.map(conn => {
    const formula = findAngleFormula(conn);
    return [conn.id, { ...conn, foldAngle: (formula && evaluateExact(formula)?.value) ?? conn.foldAngle }];
  }));
  return compute3DLayout({ ...net, connections: net.connections.map(conn => refined.get(conn.id) ?? conn) }, faceId).matrices;
}

export interface Measurement {
  flat: MeasuredValue | null;
  folded: MeasuredValue | null;
  isOneBody: boolean;
  isOpen: boolean; // a place in 2D has to be chosen first
}

/** Null until enough is picked. */
export function measure(net: PolyNet, kind: MeasureKind, picks: MeasurePick[]): Measurement | null {
  if (picks.length < PICKS_NEEDED[kind][0] || picks.some(pick => !net.faces[pick.faceId])) return null;
  const flatLines = getMeasureLines(net, kind, picks, getFlatPlace(net))!;
  const { faceId: rootId } = picks[0];
  let { matrices } = compute3DLayout(net, rootId);
  const isOneBody = picks.every(pick => matrices[pick.faceId]);
  if (isOneBody) matrices = refineAngles(net, rootId, matrices);
  const lines = isOneBody ? getMeasureLines(net, kind, picks, faceId => placeInBody(matrices[faceId]))! : null;
  const isOpen = picks.some(pick => pick.options);
  return {
    isOpen,
    flat: isOpen ? null : describe(kind, getValue(kind, picks, flatLines)),
    folded: lines && describe(kind, getValue(kind, picks, lines)),
    isOneBody
  };
}
