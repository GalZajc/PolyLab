// Turns a prepared mesh or nets that are on the canvas into a problem for the unfolding search, and its solution into
// PolyLab faces and connections.
import * as THREE from 'three';
import { Connection, FaceDefinition, PlacedFace, Point2D, PolyNet } from '../types';
import { distinctColors } from './colors';
import { applyTransform2D, areFaceDefinitionsEquivalent, build3DCoincidenceGraph, createTransform2D, faceEdgeRefKey, getAlignTransform, getConnectedComponent, getShapeDefinition } from './math';
import { MeshJoin, PreparedMesh, flatten } from './meshPrepare';
import type { PackResult } from './packing';
import type { UnfoldProblem, UnfoldSolution } from './unfold';

// ---- Parameters ----
const NET_GAP = 45;                 // free space between nets on the canvas
const MAX_COLOR_CLASSES = 12;       // with more different face shapes, colours only follow the number of sides
const CONGRUENCE_TOLERANCE = 0.02;

/** Faces and the edges along which they can stay joined, whatever they come from. */
export interface NetSource {
  ids: string[];
  definitions: FaceDefinition[];
  joins: MeshJoin[];
  bodyCount: number;
}

export function createSourceFromMesh(mesh: PreparedMesh): NetSource {
  const prefix = createPrefix();
  return { ids: mesh.polygons.map((_, index) => `${prefix}-${index}`), definitions: createDefinitions(mesh), joins: mesh.joins, bodyCount: mesh.bodyCount };
}

/** All bodies that the given faces belong to, or everything when no faces are given. Edges that meet in 3D can be joined. */
export function createSourceFromNet(net: PolyNet, faceIds: Set<string>): NetSource {
  const included = new Set<string>();
  let bodyCount = 0;
  (faceIds.size > 0 ? [...faceIds] : Object.keys(net.faces)).forEach(id => {
    if (included.has(id) || !net.faces[id]) return;
    bodyCount += 1;
    getConnectedComponent(net, id).forEach(member => included.add(member));
  });
  const ids = Object.keys(net.faces).filter(id => included.has(id));
  const indexOf = new Map(ids.map((id, index) => [id, index]));
  const part: PolyNet = {
    faces: Object.fromEntries(ids.map(id => [id, net.faces[id]])),
    connections: net.connections.filter(conn => included.has(conn.faceAId))
  };
  const graph = build3DCoincidenceGraph(part);
  const joins: MeshJoin[] = [];
  const isUsed = new Set<string>();
  const join = (a: string, edgeA: number, b: string, edgeB: number, foldAngle: number, exactAngle?: Connection['exactAngle']) => {
    isUsed.add(faceEdgeRefKey(a, edgeA)).add(faceEdgeRefKey(b, edgeB));
    joins.push({ faceA: indexOf.get(a)!, edgeA, faceB: indexOf.get(b)!, edgeB, foldAngle, exactAngle });
  };
  part.connections.forEach(conn => join(conn.faceAId, conn.edgeAIndex, conn.faceBId, conn.edgeBIndex, conn.foldAngle, conn.exactAngle));
  const normalOf = (id: string) => {
    const m = graph.matrices[id];
    return new THREE.Vector3(m[2], m[6], m[10]);
  };
  Object.values(graph.edgeInfoByRefKey).forEach(info => {
    const key = faceEdgeRefKey(info.faceId, info.edgeIndex);
    if (isUsed.has(key)) return;
    const partner = graph.edgeGroupsByRefKey[key].find(ref => {
      const other = graph.edgeInfoByRefKey[faceEdgeRefKey(ref.faceId, ref.edgeIndex)];
      return ref.faceId !== info.faceId && !isUsed.has(faceEdgeRefKey(ref.faceId, ref.edgeIndex)) && other.startGroupId === info.endGroupId;
    });
    if (!partner) return;
    const [a, b] = [normalOf(info.faceId), normalOf(partner.faceId)];
    const axis = new THREE.Vector3(info.endPoint.x - info.startPoint.x, info.endPoint.y - info.startPoint.y, info.endPoint.z - info.startPoint.z).normalize();
    const foldAngle = Math.atan2(a.clone().cross(b).dot(axis), a.dot(b)) * 180 / Math.PI;
    join(info.faceId, info.edgeIndex, partner.faceId, partner.edgeIndex, foldAngle);
  });
  return { ids, definitions: ids.map(id => net.faces[id].def), joins, bodyCount };
}

const createPrefix = () => Math.random().toString(36).substring(2, 8);

function getOutlines(mesh: PreparedMesh): Point2D[][] {
  // The polygons run counterclockwise seen from inside, so that is the side they are flattened from.
  return mesh.polygons.map((polygon, face) => flatten(polygon, mesh.points, mesh.normals[face].clone().negate()));
}

export function createUnfoldProblem(source: NetSource, allowsTouching = false): UnfoldProblem {
  const corners: number[] = [];
  const faceStart = [0];
  const partCorners: number[] = [];
  const partStart = [0];
  const facePartStart = [0];
  source.definitions.forEach(({ vertices: outline }) => {
    outline.forEach(point => corners.push(point.x, point.y));
    faceStart.push(corners.length / 2);
    const isConvex = outline.every((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const r = outline[(i + 2) % outline.length];
      return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) >= -1e-9;
    });
    const parts = isConvex
      ? [outline.map((_, i) => i)]
      : THREE.ShapeUtils.triangulateShape(outline.map(p => new THREE.Vector2(p.x, p.y)), []);
    parts.forEach(part => {
      partCorners.push(...part);
      partStart.push(partCorners.length);
    });
    facePartStart.push(partStart.length - 1);
  });
  return {
    corners: Float64Array.from(corners),
    faceStart: Int32Array.from(faceStart),
    partCorners: Int32Array.from(partCorners),
    partStart: Int32Array.from(partStart),
    facePartStart: Int32Array.from(facePartStart),
    edges: Int32Array.from(source.joins.flatMap(join => [join.faceA, join.edgeA, join.faceB, join.edgeB])),
    allowsTouching
  };
}

function createDefinitions(mesh: PreparedMesh): FaceDefinition[] {
  const classes: FaceDefinition[] = [];
  const definitions = getOutlines(mesh).map((vertices, face): FaceDefinition => {
    const definition = { type: `mesh-${vertices.length}`, vertices, color: mesh.colors[face] ?? getShapeDefinition(`ngon-${vertices.length}`).color };
    if (mesh.colors[face] || classes.length > MAX_COLOR_CLASSES) return definition;
    let index = classes.findIndex(item => areFaceDefinitionsEquivalent(item, definition, CONGRUENCE_TOLERANCE));
    if (index < 0) {
      index = classes.length;
      classes.push(definition);
    }
    return { ...definition, type: `mesh-${vertices.length}-${index + 1}` };
  });
  if (classes.length > 1 && classes.length <= MAX_COLOR_CLASSES) {
    const colors = distinctColors(classes.length);
    definitions.forEach((definition, face) => {
      if (!mesh.colors[face]) definition.color = colors[Number(definition.type.split('-')[2]) - 1];
    });
  }
  return definitions;
}

const createFaces = (source: NetSource): PlacedFace[] => source.definitions.map((def, index) => ({
  id: source.ids[index],
  def,
  transform: { x: 0, y: 0, rotation: 0 },
  parentId: null,
  parentEdgeIndex: null,
  myEdgeIndex: null
}));

/** A net that is laid out already: only a tree of hinges is missing. */
export function createFlatNet(mesh: PreparedMesh): PolyNet {
  const source = createSourceFromMesh({ ...mesh, joins: mesh.joins.map(join => ({ ...join, foldAngle: 0 })) });
  const faces = createFaces(source);
  placeFlatMesh(mesh, faces);
  const { connections } = connectFaces(source, faces, null, () => {});
  return { faces: Object.fromEntries(faces.map(face => [face.id, face])), connections };
}

/** The solution as faces and connections, arranged as on the page when their places are known. */
export function createNet(source: NetSource, solution: UnfoldSolution & Partial<PackResult>): PolyNet {
  const faces = createFaces(source);
  const { connections, nets, connect } = connectFaces(source, faces, solution.joined, (child, childEdge, parent, parentEdge) => {
    child.transform = getAlignTransform(child, childEdge, parent, parentEdge);
  });

  // One link holds two nets together in 3D, their other common edges then meet by themselves.
  const { joins, definitions } = source;
  const netOf = new Array<number>(faces.length);
  nets.forEach((net, index) => net.forEach(face => { netOf[face] = index; }));
  const groupOf = nets.map((_, net) => net);
  const find = (net: number): number => (groupOf[net] === net ? net : (groupOf[net] = find(groupOf[net])));
  const lengthOf = ({ faceA, edgeA }: MeshJoin) => {
    const { vertices } = definitions[faceA];
    const [p, q] = [vertices[edgeA], vertices[(edgeA + 1) % vertices.length]];
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  joins.map((_, index) => index)
    .filter(index => netOf[joins[index].faceA] !== netOf[joins[index].faceB])
    .sort((a, b) => lengthOf(joins[b]) - lengthOf(joins[a]))
    .forEach(index => {
      const [a, b] = [find(netOf[joins[index].faceA]), find(netOf[joins[index].faceB])];
      if (a === b) return;
      groupOf[a] = b;
      connect(index, true);
    });

  const { places, scale } = solution;
  const members = nets.map(net => net.map(face => faces[face]));
  if (places && scale) members.forEach((net, index) => moveFaces(net, places[index].x / scale, places[index].y / scale, places[index].angle));
  else arrangeNets(members);
  return { faces: Object.fromEntries(faces.map(face => [face.id, face])), connections };
}

// Follows the joined edges, or all of them, and makes a tree of hinges for every net. The nets come in the order of
// their first faces, which stay at the origin, as in Unfolder.load.
function connectFaces(
  { joins }: NetSource,
  faces: PlacedFace[],
  joined: Uint8Array | null,
  place: (child: PlacedFace, childEdge: number, parent: PlacedFace, parentEdge: number) => void
) {
  const prefix = createPrefix();
  const connections: Connection[] = [];
  const connect = (index: number, separate: boolean) => {
    const { faceA, edgeA, faceB, edgeB, foldAngle, exactAngle } = joins[index];
    connections.push({
      id: `${prefix}-c${index}`,
      faceAId: faces[faceA].id, edgeAIndex: edgeA,
      faceBId: faces[faceB].id, edgeBIndex: edgeB,
      foldAngle,
      exactAngle,
      ...(separate ? { separate: true } : {})
    });
  };
  const joinsAt: number[][] = faces.map(() => []);
  joins.forEach((join, index) => {
    if (joined && !joined[index]) return;
    joinsAt[join.faceA].push(index);
    joinsAt[join.faceB].push(index);
  });
  const isPlaced = new Array<boolean>(faces.length).fill(false);
  const nets: number[][] = [];
  faces.forEach((_, seed) => {
    if (isPlaced[seed]) return;
    isPlaced[seed] = true;
    const net = [seed];
    for (let i = 0; i < net.length; i += 1) {
      const parent = net[i];
      for (const index of joinsAt[parent]) {
        const join = joins[index];
        const isParentA = join.faceA === parent;
        const [child, childEdge, parentEdge] = isParentA ? [join.faceB, join.edgeB, join.edgeA] : [join.faceA, join.edgeA, join.edgeB];
        if (isPlaced[child]) continue;
        isPlaced[child] = true;
        place(faces[child], childEdge, faces[parent], parentEdge);
        Object.assign(faces[child], { parentId: faces[parent].id, parentEdgeIndex: parentEdge, myEdgeIndex: childEdge });
        connect(index, false);
        net.push(child);
      }
    }
    nets.push(net);
  });
  return { connections, nets, connect };
}

// A flat model keeps its own layout. PolyLab's export already uses its coordinates, others are seen from their front.
function placeFlatMesh(mesh: PreparedMesh, faces: PlacedFace[]) {
  const normal = mesh.normals[0];
  const u = new THREE.Vector3(1, 0, 0);
  if (Math.abs(normal.x) > 0.9) u.set(0, 1, 0);
  u.addScaledVector(normal, -u.dot(normal)).normalize();
  const v = u.clone().cross(normal);
  // Seen from inside the export's x and y axes are u and v themselves.
  const toCanvas = (index: number): Point2D => mesh.native && Math.abs(normal.z) > 0.999
    ? { x: mesh.points[index].x, y: mesh.points[index].y }
    : { x: mesh.points[index].dot(u), y: mesh.points[index].dot(v) };
  faces.forEach((face, index) => {
    let corners = mesh.polygons[index].map(toCanvas);
    const centre = {
      x: corners.reduce((sum, p) => sum + p.x, 0) / corners.length,
      y: corners.reduce((sum, p) => sum + p.y, 0) / corners.length
    };
    corners = corners.map(p => ({ x: p.x - centre.x, y: p.y - centre.y }));
    face.def = { ...face.def, vertices: corners };
    face.transform = { ...centre, rotation: 0 };
  });
}

export function getCorners(face: PlacedFace): Point2D[] {
  const transform = createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);
  return face.def.vertices.map(vertex => applyTransform2D(transform, vertex));
}

export function getBounds(faces: PlacedFace[]) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  faces.forEach(face => getCorners(face).forEach(({ x, y }) => {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }));
  return bounds;
}

export function moveFaces(faces: PlacedFace[], dx: number, dy: number, angle = 0) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  faces.forEach(face => {
    const { x, y, rotation } = face.transform;
    face.transform = { x: c * x - s * y + dx, y: s * x + c * y + dy, rotation: rotation + angle };
  });
}

// For the first solutions, which have no places on the page yet: turns every net to its smallest box and sets the boxes in rows, largest first.
function arrangeNets(nets: PlacedFace[][]) {
  const boxes = nets.map(net => {
    const points = net.flatMap(getCorners);
    let best = { area: Infinity, angle: 0 };
    for (let degrees = 0; degrees < 180; degrees += 1) {
      const angle = degrees * Math.PI / 180;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const p of points) {
        const x = c * p.x - s * p.y;
        const y = s * p.x + c * p.y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const area = (maxX - minX) * (maxY - minY);
      // Among equal boxes the standing one
      if (maxY - minY >= maxX - minX && area < best.area * (1 - 1e-9)) best = { area, angle };
    }
    moveFaces(net, 0, 0, best.angle);
    const { minX, minY, maxX, maxY } = getBounds(net);
    moveFaces(net, -minX, -minY);
    return { net, width: maxX - minX, height: maxY - minY };
  }).sort((a, b) => b.height - a.height);

  const rowWidth = Math.max(boxes[0].width, 1.3 * Math.sqrt(boxes.reduce((sum, box) => sum + (box.width + NET_GAP) * (box.height + NET_GAP), 0)));
  let [x, y, rowHeight] = [0, 0, 0];
  boxes.forEach(({ net, width, height }) => {
    if (x > 0 && x + width > rowWidth) {
      x = 0;
      y += rowHeight + NET_GAP;
      rowHeight = 0;
    }
    moveFaces(net, x, y);
    x += width + NET_GAP;
    rowHeight = Math.max(rowHeight, height);
  });
}
