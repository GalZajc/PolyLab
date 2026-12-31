import { Point3D } from '../types';

// --- Parameters ---
const MAX_COMPARED_FACES = 600; // more faces than this are only ordered by the distance of their centers
/** With more faces than this the exact order takes too long while the view moves. */
export const MAX_FACES_IN_MOTION = 150;
const SAME_PLANE = 0.01; // drawn units
const SAME_PLACE = 1e-9; // area on the screen, relative to the distance squared

type Point2D = { x: number; y: number };

interface SeenFace {
  points: Point3D[]; // from the camera, which looks along -z
  screen: Point2D[];
  box: [number, number, number, number]; // left, right, bottom, top on the screen
  normal: Point3D;
  offset: number; // of the plane from the camera, along the normal; never negative
  depth: number;
  isInFront: boolean; // entirely in front of the camera
}

const dot = (a: Point3D, b: Point3D) => a.x * b.x + a.y * b.y + a.z * b.z;

function look(points: Point3D[]): SeenFace {
  // Newell's method also works if the first corners lie on a line.
  const normal = { x: 0, y: 0, z: 0 };
  const center = { x: 0, y: 0, z: 0 };
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    normal.x += (a.y - b.y) * (a.z + b.z);
    normal.y += (a.z - b.z) * (a.x + b.x);
    normal.z += (a.x - b.x) * (a.y + b.y);
    center.x += a.x / points.length;
    center.y += a.y / points.length;
    center.z += a.z / points.length;
  });
  const length = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const scale = (dot(normal, center) < 0 ? -1 : 1) / length;
  normal.x *= scale;
  normal.y *= scale;
  normal.z *= scale;
  const isInFront = points.every(point => point.z < -SAME_PLANE);
  const screen = isInFront ? points.map(({ x, y, z }) => ({ x: -x / z, y: -y / z })) : [];
  const xs = screen.map(point => point.x);
  const ys = screen.map(point => point.y);
  return {
    points, screen, normal, isInFront,
    box: [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)],
    offset: dot(normal, center),
    depth: -center.z
  };
}

/** Whether some part of a is on the camera's side of the plane of b and some part of b on the far side of the plane of a. */
const canCover = (a: SeenFace, b: SeenFace) =>
  a.points.some(point => dot(b.normal, point) < b.offset - SAME_PLANE)
  && b.points.some(point => dot(a.normal, point) > a.offset + SAME_PLANE);

const getArea = (polygon: Point2D[]) =>
  polygon.reduce((sum, a, i) => sum + a.x * polygon[(i + 1) % polygon.length].y - a.y * polygon[(i + 1) % polygon.length].x, 0) / 2;

/** The center of the part of the screen that both convex faces take up, or null. */
function getOverlap(a: Point2D[], b: Point2D[]): Point2D | null {
  const side = Math.sign(getArea(b));
  let common = a;
  for (let i = 0; i < b.length && common.length; i++) {
    const from = b[i];
    const to = b[(i + 1) % b.length];
    const inside = (point: Point2D) => side * ((to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x));
    common = common.flatMap((point, k) => {
      const next = common[(k + 1) % common.length];
      const here = inside(point);
      const there = inside(next);
      const kept = here >= 0 ? [point] : [];
      if (here * there >= 0) return kept;
      const part = here / (here - there);
      return [...kept, { x: point.x + part * (next.x - point.x), y: point.y + part * (next.y - point.y) }];
    });
  }
  if (common.length < 3 || Math.abs(getArea(common)) < SAME_PLACE) return null;
  return {
    x: common.reduce((sum, point) => sum + point.x, 0) / common.length,
    y: common.reduce((sum, point) => sum + point.y, 0) / common.length
  };
}

/** How far away the plane of the face is at this point of the screen. */
const getDepthAt = (face: SeenFace, { x, y }: Point2D) => face.offset / (face.normal.x * x + face.normal.y * y - face.normal.z);

/**
 * The order in which transparent faces have to be painted, the farthest first. Takes the corners of the faces as seen from the camera.
 * It is exact for convex faces that neither cut nor cover each other in a ring. The quick order only compares the centers.
 */
export function getPaintOrder(faces: Point3D[][], isQuick = false): number[] {
  const seen = faces.map(look);
  const byDepth = seen.map((_, index) => index).sort((i, j) => seen[j].depth - seen[i].depth);
  if (isQuick || faces.length > MAX_COMPARED_FACES) return byDepth;

  const covered: number[][] = seen.map(() => []); // the faces that each face covers
  for (let i = 0; i < seen.length; i++) {
    const a = seen[i];
    if (!a.isInFront) continue;
    for (let j = i + 1; j < seen.length; j++) {
      const b = seen[j];
      if (!b.isInFront || a.box[0] >= b.box[1] || b.box[0] >= a.box[1] || a.box[2] >= b.box[3] || b.box[2] >= a.box[3]) continue;
      if (!canCover(a, b) && !canCover(b, a)) continue;
      const place = getOverlap(a.screen, b.screen);
      if (!place) continue;
      if (getDepthAt(a, place) < getDepthAt(b, place)) covered[i].push(j);
      else covered[j].push(i);
    }
  }

  const order: number[] = [];
  const isVisited = seen.map(() => false);
  const visit = (index: number) => {
    if (isVisited[index]) return;
    isVisited[index] = true;
    covered[index].forEach(visit);
    order.push(index);
  };
  byDepth.forEach(visit);
  return order;
}
