// The edges that a magnet can use for its next pick. The views show them in white, like the vertices.
import { MagnetEdge, PolyNet } from '../types';
import { build3DCoincidenceGraph, faceEdgeRefKey, getConnectedComponent, getConnectionForFaceEdge, getEdgeLength, getRegularMagnetGuidePreview } from './math';

const LENGTH_TOLERANCE = 1e-3; // an ordinary edge is 60 long
const MAX_TRIED = 3000;        // edges times faces; larger nets also show edges whose fold turns out to be impossible

/** Every hinge. One between separate nets is there on both of them. */
export function getHingeEdges(net: PolyNet): MagnetEdge[] {
  return net.connections.flatMap(conn => [
    { faceId: conn.faceAId, edgeIndex: conn.edgeAIndex },
    ...(conn.separate ? [{ faceId: conn.faceBId, edgeIndex: conn.edgeBIndex }] : [])
  ]);
}

const lengthOf = (net: PolyNet, { faceId, edgeIndex }: MagnetEdge) => getEdgeLength(net.faces[faceId].def.vertices, edgeIndex);

/** Edges that do not meet another one in 3D yet. */
function getOpenEdges(net: PolyNet, graph: ReturnType<typeof build3DCoincidenceGraph>): MagnetEdge[] {
  return Object.values(net.faces).flatMap(face => face.def.vertices.map((_, edgeIndex) => ({ faceId: face.id, edgeIndex })))
    .filter(edge => !getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex) && graph.edgeGroupsByRefKey[faceEdgeRefKey(edge.faceId, edge.edgeIndex)]?.length === 1);
}

/** For two edges of one body that have to meet: open ones, and after the first pick those as long as it. */
export function getEdgesToMeet(net: PolyNet, first?: MagnetEdge): MagnetEdge[] {
  const open = getOpenEdges(net, build3DCoincidenceGraph(net));
  if (!first || !net.faces[first.faceId]) return open;
  const body = getConnectedComponent(net, first.faceId);
  return open.filter(edge => (
    edge.faceId !== first.faceId && body.has(edge.faceId) && Math.abs(lengthOf(net, edge) - lengthOf(net, first)) < LENGTH_TOLERANCE
  ));
}

/** For the plain magnet, whose edges start at a common vertex. After the first pick only those that it can really join. */
export function getEdgesAtOneVertex(net: PolyNet, first?: MagnetEdge): MagnetEdge[] {
  const graph = build3DCoincidenceGraph(net);
  const byVertex = new Map<string, MagnetEdge[]>();
  getOpenEdges(net, graph).forEach(edge => {
    const { startGroupId, endGroupId } = graph.edgeInfoByRefKey[faceEdgeRefKey(edge.faceId, edge.edgeIndex)];
    [startGroupId, endGroupId].forEach(id => byVertex.set(id, [...(byVertex.get(id) ?? []), edge]));
  });
  // Between two faces that only one hinge at the vertex joins there is no gap to close.
  const areNeighbors = (faceId: string, otherId: string, vertex: string) => net.faces[faceId].def.vertices.some((_, edgeIndex) => {
    const conn = getConnectionForFaceEdge(net, faceId, edgeIndex);
    if (!conn || (conn.faceAId === faceId ? conn.faceBId : conn.faceAId) !== otherId) return false;
    const info = graph.edgeInfoByRefKey[faceEdgeRefKey(faceId, edgeIndex)];
    return info.startGroupId === vertex || info.endGroupId === vertex;
  });
  const partnersOf = (edge: MagnetEdge) => {
    const info = graph.edgeInfoByRefKey[faceEdgeRefKey(edge.faceId, edge.edgeIndex)];
    if (!info) return [];
    return [info.startGroupId, info.endGroupId].flatMap(vertex => (byVertex.get(vertex) ?? []).filter(other => (
      other.faceId !== edge.faceId && Math.abs(lengthOf(net, other) - lengthOf(net, edge)) < LENGTH_TOLERANCE && !areNeighbors(edge.faceId, other.faceId, vertex)
    )));
  };
  const canJoin = (a: MagnetEdge, b: MagnetEdge) => (getRegularMagnetGuidePreview(net, a, b, a.faceId)?.candidates.length ?? 0) > 0;
  if (first) return partnersOf(first).filter(edge => canJoin(first, edge));
  const edges = [...new Set([...byVertex.values()].flat())].filter(edge => partnersOf(edge).length > 0);
  if (edges.length * Object.keys(net.faces).length > MAX_TRIED) return edges;
  return edges.filter(edge => partnersOf(edge).some(other => canJoin(edge, other)));
}
