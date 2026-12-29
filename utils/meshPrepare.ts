// Turns raw polygons into a clean surface: corners welded, faces consistently oriented outwards, flat neighbours merged.
import * as THREE from 'three';
import type { Connection } from '../types';
import type { RawMesh } from './meshFiles';
import { t } from './i18n';

// ---- Parameters ----
export const MAX_FACES = 20000;
const WELD_TOLERANCE = 1e-5;          // relative to the size of the model
const FLAT_POLYGON_TOLERANCE = 1e-4;  // height of a polygon that still counts as flat, relative to its size
const COPLANAR_ANGLE_DEG = 0.05;
const COPLANAR_HEIGHT = 1e-6;         // how far merged faces may lie from one plane, relative to the size of the model
const MAX_STEPWISE_MERGE = 3000;      // faces of one plane that are merged one by one when they surround a hole
const MODEL_EDGE_LENGTH = 60;         // PolyLab's unit edge; models are scaled so that this is their average edge

export interface MeshJoin {
  faceA: number;
  edgeA: number;
  faceB: number;
  edgeB: number;
  foldAngle: number;
  exactAngle?: Connection['exactAngle'];
}

export interface PreparedMesh {
  points: THREE.Vector3[];
  /** Corners counterclockwise as seen from inside, which is PolyLab's order for a net that shows its outside. */
  polygons: number[][];
  /** Outward normals. */
  normals: THREE.Vector3[];
  colors: (string | undefined)[];
  /** Edges where two faces meet and can be folded. */
  joins: MeshJoin[];
  /** The mesh lies in one plane and is a net already. */
  isFlat: boolean;
  native: boolean;
  bodyCount: number;
  isClosed: boolean;
  vertexCount: number;
  /** What had to be repaired or left as it is. */
  notes: string[];
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** PolyLab's own polygon exports keep their faces; triangles from other programs are better merged. */
export const suggestMerge = (raw: RawMesh) => !(raw.native && raw.polygons.some(polygon => polygon.length > 3));

export function prepareMesh(raw: RawMesh, mergeCoplanar: boolean): PreparedMesh {
  if (raw.polygons.length === 0) throw new Error(t('This file contains no faces.'));
  if (raw.polygons.length > MAX_FACES) {
    throw new Error(t('This model has {n} faces. PolyLab takes at most {most}, simplify it first.', { n: raw.polygons.length, most: MAX_FACES }));
  }
  const notes: string[] = [];

  // Corners that are the same point become one
  const box = new THREE.Box3();
  const rawPoints = raw.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const used = new Set(raw.polygons.flat());
  used.forEach(index => {
    const point = rawPoints[index];
    if (!point || !Number.isFinite(point.x + point.y + point.z)) throw new Error(t('This file refers to points that do not exist.'));
    box.expandByPoint(point);
  });
  const size = box.getSize(new THREE.Vector3()).length();
  if (!(size > 0)) throw new Error(t('This model has no size.'));
  const tolerance = size * WELD_TOLERANCE;
  const { points, indexOf } = weld(rawPoints, used, tolerance);

  // Polygons without repeated corners, bent ones split into triangles
  let polygons: number[][] = [];
  let colors: (string | undefined)[] = [];
  let degenerate = 0;
  let bent = 0;
  raw.polygons.forEach((rawPolygon, face) => {
    const polygon = rawPolygon.map(index => indexOf.get(index)!).filter((index, i, all) => index !== all[(i + 1) % all.length]);
    const pieces = polygon.length > 3 && !isFlatPolygon(polygon, points) ? triangulate(polygon, points) : [polygon];
    if (pieces.length > 1) bent += 1;
    pieces.forEach(piece => {
      if (piece.length < 3 || isSliver(piece, points, tolerance)) {
        degenerate += 1;
        return;
      }
      polygons.push(piece);
      colors.push(raw.colors?.[face]);
    });
  });
  if (polygons.length === 0) throw new Error(t('All faces in this file have zero area.'));
  if (degenerate) notes.push(t('Faces without area removed: {n}.', { n: degenerate }));
  if (bent) notes.push(t('Bent polygons split into triangles: {n}.', { n: bent }));

  const repeated = findRepeatedFaces(polygons);
  if (repeated.walls) notes.push(t('Inner walls between touching bodies removed: {n}.', { n: repeated.walls }));
  if (repeated.copies) notes.push(t('Duplicate faces removed: {n}.', { n: repeated.copies }));
  polygons = polygons.filter((_, i) => !repeated.remove.has(i));
  colors = colors.filter((_, i) => !repeated.remove.has(i));

  const isFlat = isFlatModel(polygons, points, tolerance);
  const stitched = stitchOpenEdges(polygons, points, tolerance);
  if (stitched) notes.push(t('Open edges matched to corners lying on them: {n}.', { n: stitched }));

  // A flat export has to keep facing the same way as PolyLab's canvas.
  const flatFront = !isFlat ? null : raw.native ? new THREE.Vector3(0, 0, -1) : getNormal(polygons[0], points);
  const oriented = orient(polygons, points, flatFront);
  polygons = oriented.polygons;
  let bodyOf = oriented.bodyOf;
  if (oriented.turned && !isFlat) {
    notes.push(oriented.turned === polygons.length
      ? t('The model was inside out and has been turned.')
      : t('Faces turned to face outwards like the rest: {n}.', { n: oriented.turned }));
  }

  if (mergeCoplanar && !isFlat) {
    const merged = mergeFlatNeighbours(polygons, colors, bodyOf, points, tolerance, size * COPLANAR_HEIGHT);
    if (merged.polygons.length < polygons.length) {
      notes.push(t('{n} faces merged into {m} flat polygons.', { n: polygons.length, m: merged.polygons.length }));
    }
    ({ polygons, colors, bodyOf } = merged);
  }

  const edges = pairEdges(polygons, bodyOf);
  if (edges.open && !isFlat) notes.push(t('The surface is not closed. Open edges: {n}.', { n: edges.open }));
  if (edges.crowded) notes.push(t('Edges shared by more than two faces will be cut: {n}.', { n: edges.crowded }));

  // Scale to PolyLab's units
  const lengths = new Map<string, number>();
  polygons.forEach(polygon => polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    lengths.set(edgeKey(a, b), points[a].distanceTo(points[b]));
  }));
  const meanEdge = [...lengths.values()].reduce((sum, length) => sum + length, 0) / lengths.size;
  const native = !!raw.native && meanEdge > MODEL_EDGE_LENGTH / 6 && meanEdge < MODEL_EDGE_LENGTH * 25;
  const scale = native ? 1 : MODEL_EDGE_LENGTH / meanEdge;
  points.forEach(point => point.multiplyScalar(scale));

  const normals = polygons.map(polygon => getNormal(polygon, points));
  const inward = polygons.map(polygon => [...polygon].reverse());
  const joins = pairEdges(inward, bodyOf).pairs.map(([faceA, edgeA, faceB, edgeB]) => {
    const polygon = inward[faceA];
    const axis = points[polygon[(edgeA + 1) % polygon.length]].clone().sub(points[polygon[edgeA]]).normalize();
    const foldAngle = Math.atan2(normals[faceA].clone().cross(normals[faceB]).dot(axis), normals[faceA].dot(normals[faceB])) * 180 / Math.PI;
    return { faceA, edgeA, faceB, edgeB, foldAngle };
  });

  return {
    points, polygons: inward, normals, colors, joins, isFlat, native,
    bodyCount: new Set(bodyOf).size,
    isClosed: !isFlat && edges.open === 0 && edges.crowded === 0,
    vertexCount: new Set(polygons.flat()).size,
    notes
  };
}

function weld(rawPoints: THREE.Vector3[], used: Set<number>, tolerance: number) {
  const points: THREE.Vector3[] = [];
  const indexOf = new Map<number, number>();
  const grid = new Map<string, number[]>();
  const cell = (value: number) => Math.floor(value / tolerance);
  used.forEach(index => {
    const point = rawPoints[index];
    const [cx, cy, cz] = [cell(point.x), cell(point.y), cell(point.z)];
    let match = -1;
    for (let dx = -1; dx <= 1 && match < 0; dx += 1) {
      for (let dy = -1; dy <= 1 && match < 0; dy += 1) {
        for (let dz = -1; dz <= 1 && match < 0; dz += 1) {
          match = (grid.get(`${cx + dx}|${cy + dy}|${cz + dz}`) || []).find(i => points[i].distanceTo(point) <= tolerance) ?? -1;
        }
      }
    }
    if (match < 0) {
      match = points.length;
      points.push(point.clone());
      const key = `${cx}|${cy}|${cz}`;
      const list = grid.get(key);
      if (list) list.push(match);
      else grid.set(key, [match]);
    }
    indexOf.set(index, match);
  });
  return { points, indexOf };
}

// ---- Single polygons ----

function getAreaVector(polygon: number[], points: THREE.Vector3[]): THREE.Vector3 {
  const area = new THREE.Vector3();
  const origin = points[polygon[0]];
  for (let i = 1; i + 1 < polygon.length; i += 1) {
    area.add(points[polygon[i]].clone().sub(origin).cross(points[polygon[i + 1]].clone().sub(origin)));
  }
  return area.multiplyScalar(0.5);
}

const getNormal = (polygon: number[], points: THREE.Vector3[]) => getAreaVector(polygon, points).normalize();

function getLongestEdge(polygon: number[], points: THREE.Vector3[]) {
  return Math.max(...polygon.map((a, i) => points[a].distanceTo(points[polygon[(i + 1) % polygon.length]])));
}

const isSliver = (polygon: number[], points: THREE.Vector3[], tolerance: number) =>
  2 * getAreaVector(polygon, points).length() <= tolerance * getLongestEdge(polygon, points);

function isFlatPolygon(polygon: number[], points: THREE.Vector3[]) {
  const normal = getNormal(polygon, points);
  const heights = polygon.map(index => normal.dot(points[index]));
  return Math.max(...heights) - Math.min(...heights) <= FLAT_POLYGON_TOLERANCE * getLongestEdge(polygon, points);
}

/** Flat coordinates of a polygon around its own centre. `flip` looks at it from behind. */
export function flatten(polygon: number[], points: THREE.Vector3[], normal: THREE.Vector3) {
  const centre = polygon.reduce((sum, index) => sum.add(points[index]), new THREE.Vector3()).divideScalar(polygon.length);
  const u = points[polygon[1]].clone().sub(points[polygon[0]]);
  u.addScaledVector(normal, -u.dot(normal)).normalize();
  const v = normal.clone().cross(u);
  return polygon.map(index => {
    const offset = points[index].clone().sub(centre);
    return { x: offset.dot(u), y: offset.dot(v) };
  });
}

function triangulate(polygon: number[], points: THREE.Vector3[]): number[][] {
  const outline = flatten(polygon, points, getNormal(polygon, points)).map(p => new THREE.Vector2(p.x, p.y));
  return THREE.ShapeUtils.triangulateShape(outline, []).map(triangle => triangle.map(i => polygon[i]));
}

function isFlatModel(polygons: number[][], points: THREE.Vector3[], tolerance: number) {
  const normal = getNormal(polygons[0], points);
  const height = normal.dot(points[polygons[0][0]]);
  return polygons.every(polygon => polygon.every(index => Math.abs(normal.dot(points[index]) - height) <= 2 * tolerance));
}

// ---- Edges and orientation ----

type EdgeUse = { face: number; edge: number; from: number };

function collectEdges(polygons: number[][]) {
  const edges = new Map<string, EdgeUse[]>();
  polygons.forEach((polygon, face) => polygon.forEach((from, edge) => {
    const key = edgeKey(from, polygon[(edge + 1) % polygon.length]);
    const uses = edges.get(key);
    if (uses) uses.push({ face, edge, from });
    else edges.set(key, [{ face, edge, from }]);
  }));
  return edges;
}

// Two faces on the same corners are either a mistake (one goes) or a wall where two bodies touch. The wall lies inside
// the joint body when both bodies continue at each of its edges, and then both faces go.
function findRepeatedFaces(polygons: number[][]) {
  const groups = new Map<string, number[]>();
  polygons.forEach((polygon, face) => {
    const key = [...polygon].sort((a, b) => a - b).join('|');
    const group = groups.get(key);
    if (group) group.push(face);
    else groups.set(key, [face]);
  });
  const edges = collectEdges(polygons);
  const remove = new Set<number>();
  let walls = 0;
  let copies = 0;
  groups.forEach(faces => {
    if (faces.length < 2) return;
    const polygon = polygons[faces[0]];
    const isWall = faces.length === 2 && polygon.every((a, i) => edges.get(edgeKey(a, polygon[(i + 1) % polygon.length]))!.length >= 4);
    if (isWall) walls += 1;
    else copies += faces.length - 1;
    (isWall ? faces : faces.slice(1)).forEach(face => remove.add(face));
  });
  return { remove, walls, copies };
}

// Puts missing corners into open edges that pass through them (T-junctions, removed slivers).
function stitchOpenEdges(polygons: number[][], points: THREE.Vector3[], tolerance: number): number {
  const open = [...collectEdges(polygons).values()].filter(uses => uses.length === 1).map(uses => uses[0]);
  const corners = [...new Set(open.flatMap(({ face, edge }) => [polygons[face][edge], polygons[face][(edge + 1) % polygons[face].length]]))];
  if (open.length * corners.length > 3e7) return 0;

  const inserts = new Map<number, Map<number, number[]>>();
  let count = 0;
  const line = new THREE.Vector3();
  const offset = new THREE.Vector3();
  open.forEach(({ face, edge }) => {
    const polygon = polygons[face];
    const start = points[polygon[edge]];
    line.copy(points[polygon[(edge + 1) % polygon.length]]).sub(start);
    const length = line.length();
    line.divideScalar(length);
    const hits = corners.map(corner => {
      const along = offset.copy(points[corner]).sub(start).dot(line);
      return { corner, along, distance: offset.addScaledVector(line, -along).length() };
    }).filter(hit => hit.along > 2 * tolerance && hit.along < length - 2 * tolerance && hit.distance <= 2 * tolerance && !polygon.includes(hit.corner));
    if (!hits.length) return;
    count += 1;
    if (!inserts.has(face)) inserts.set(face, new Map());
    inserts.get(face)!.set(edge, hits.sort((a, b) => a.along - b.along).map(hit => hit.corner));
  });
  inserts.forEach((byEdge, face) => {
    polygons[face] = polygons[face].flatMap((corner, edge) => [corner, ...(byEdge.get(edge) || [])]);
  });
  return count;
}

function orient(polygons: number[][], points: THREE.Vector3[], flatFront: THREE.Vector3 | null) {
  const edges = collectEdges(polygons);
  const neighbours: { face: number; sameDirection: boolean }[][] = polygons.map(() => []);
  edges.forEach(uses => {
    if (uses.length !== 2) return;
    const [a, b] = uses;
    if (a.face === b.face) return;
    neighbours[a.face].push({ face: b.face, sameDirection: a.from === b.from });
    neighbours[b.face].push({ face: a.face, sameDirection: a.from === b.from });
  });

  const bodyOf: number[] = new Array(polygons.length).fill(-1);
  const flipped: boolean[] = new Array(polygons.length).fill(false);
  let bodyCount = 0;
  let turned = 0;
  for (let seed = 0; seed < polygons.length; seed += 1) {
    if (bodyOf[seed] >= 0) continue;
    const body = [seed];
    bodyOf[seed] = bodyCount;
    for (let i = 0; i < body.length; i += 1) {
      for (const { face, sameDirection } of neighbours[body[i]]) {
        if (bodyOf[face] >= 0) continue;
        bodyOf[face] = bodyCount;
        flipped[face] = flipped[body[i]] !== sameDirection;
        body.push(face);
      }
    }

    // Closed bodies face outwards; open ones keep the side most of their faces already had.
    const origin = points[polygons[seed][0]];
    let volume = 0;
    let sum = 0;
    body.forEach(face => {
      const area = getAreaVector(polygons[face], points);
      const part = area.dot(points[polygons[face][0]].clone().sub(origin)) * (flipped[face] ? -1 : 1);
      volume += part;
      sum += Math.abs(part);
    });
    const insideBody = new Set(body);
    let isClosed = true;
    edges.forEach(uses => {
      const own = uses.filter(use => insideBody.has(use.face)).length;
      if (own % 2 === 1) isClosed = false;
    });
    const flips = body.filter(face => flipped[face]).length;
    const turnAll = flatFront
      ? (getNormal(polygons[seed], points).dot(flatFront) < 0) !== flipped[seed]
      : isClosed && Math.abs(volume) > 1e-6 * sum ? volume < 0 : flips * 2 > body.length;
    if (turnAll) body.forEach(face => { flipped[face] = !flipped[face]; });
    turned += body.filter(face => flipped[face]).length;
    bodyCount += 1;
  }

  return { polygons: polygons.map((polygon, face) => (flipped[face] ? [...polygon].reverse() : polygon)), bodyOf, turned };
}

// Pairs of faces that meet along an edge in opposite directions, so that they can be folded there.
function pairEdges(polygons: number[][], bodyOf: number[]) {
  const pairs: [number, number, number, number][] = [];
  let open = 0;
  let crowded = 0;
  collectEdges(polygons).forEach(uses => {
    if (uses.length === 1) {
      open += 1;
      return;
    }
    const groups = uses.length === 2 ? [uses] : [...new Set(uses.map(use => bodyOf[use.face]))].map(body => uses.filter(use => bodyOf[use.face] === body));
    let isPaired = true;
    groups.forEach(group => {
      if (group.length === 2 && group[0].from !== group[1].from && group[0].face !== group[1].face) {
        pairs.push([group[0].face, group[0].edge, group[1].face, group[1].edge]);
      } else {
        isPaired = false;
      }
    });
    if (!isPaired) crowded += 1;
  });
  return { pairs, open, crowded };
}

// ---- Merging ----

function mergeFlatNeighbours(polygons: number[][], colors: (string | undefined)[], bodyOf: number[], points: THREE.Vector3[], tolerance: number, maxHeight: number) {
  const normals = polygons.map(polygon => getNormal(polygon, points));
  const neighbours: number[][] = polygons.map(() => []);
  pairEdges(polygons, bodyOf).pairs.forEach(([a, , b]) => {
    neighbours[a].push(b);
    neighbours[b].push(a);
  });
  const minCosine = Math.cos(COPLANAR_ANGLE_DEG * Math.PI / 180);

  // The single closed outline of a set of faces, or null when it has a hole or touches itself.
  const outlineOf = (faces: number[]): number[] | null => {
    const next = new Map<number, number[]>();
    faces.forEach(face => polygons[face].forEach((from, i) => {
      const to = polygons[face][(i + 1) % polygons[face].length];
      const back = next.get(to);
      if (back?.includes(from)) back.splice(back.indexOf(from), 1);
      else if (next.has(from)) next.get(from)!.push(to);
      else next.set(from, [to]);
    }));
    const starts = [...next.entries()].filter(([, targets]) => targets.length > 0);
    if (starts.length < 3 || starts.some(([, targets]) => targets.length > 1)) return null;
    const outline = [starts[0][0]];
    for (let at = starts[0][1][0]; at !== outline[0]; at = next.get(at)![0]) {
      if (outline.length > starts.length) return null;
      outline.push(at);
    }
    return outline.length === starts.length ? outline : null;
  };

  const result = { polygons: [] as number[][], colors: [] as (string | undefined)[], bodyOf: [] as number[] };
  const done: boolean[] = new Array(polygons.length).fill(false);
  for (let seed = 0; seed < polygons.length; seed += 1) {
    if (done[seed]) continue;
    const height = normals[seed].dot(points[polygons[seed][0]]);
    const region = [seed];
    const inRegion = new Set(region);
    for (let i = 0; i < region.length; i += 1) {
      for (const face of neighbours[region[i]]) {
        if (done[face] || inRegion.has(face) || colors[face] !== colors[seed]) continue;
        if (normals[face].dot(normals[seed]) < minCosine) continue;
        if (polygons[face].some(index => Math.abs(normals[seed].dot(points[index]) - height) > maxHeight)) continue;
        inRegion.add(face);
        region.push(face);
      }
    }

    let faces = region;
    let outline = outlineOf(faces);
    if (!outline) {
      faces = [seed];
      outline = polygons[seed];
      const chosen = new Set(faces);
      for (let added = true; added;) {
        added = false;
        for (const face of region.slice(0, MAX_STEPWISE_MERGE)) {
          if (chosen.has(face) || !neighbours[face].some(other => chosen.has(other))) continue;
          const larger = outlineOf([...faces, face]);
          if (!larger) continue;
          faces.push(face);
          chosen.add(face);
          outline = larger;
          added = true;
        }
        if (faces.length === region.length) break;
      }
    }
    faces.forEach(face => { done[face] = true; });
    result.polygons.push(outline);
    result.colors.push(colors[seed]);
    result.bodyOf.push(bodyOf[seed]);
  }

  // Corners in the middle of a straight edge are only needed where a third face ends.
  const facesAt = new Map<number, number[]>();
  result.polygons.forEach((polygon, face) => polygon.forEach(index => {
    const list = facesAt.get(index);
    if (list) list.push(face);
    else facesAt.set(index, [face]);
  }));
  facesAt.forEach((faces, index) => {
    if (faces.length > 2 || faces.some(face => result.polygons[face].length <= 3)) return;
    const around = faces.map(face => {
      const polygon = result.polygons[face];
      const i = polygon.indexOf(index);
      return [polygon[(i + polygon.length - 1) % polygon.length], polygon[(i + 1) % polygon.length]];
    });
    if (faces.length === 2 && (faces[0] === faces[1] || around[0][0] !== around[1][1] || around[0][1] !== around[1][0])) return;
    const before = points[index].clone().sub(points[around[0][0]]);
    const after = points[around[0][1]].clone().sub(points[index]);
    if (before.dot(after) <= 0 || before.clone().cross(after).length() > tolerance * Math.max(before.length(), after.length())) return;
    faces.forEach(face => { result.polygons[face] = result.polygons[face].filter(corner => corner !== index); });
  });
  return result;
}
