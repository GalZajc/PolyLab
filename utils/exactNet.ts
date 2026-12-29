import * as THREE from 'three';
import { Connection, ExactShape, FaceDefinition, PolyNet } from '../types';
import { catalanShapePresets } from './math';

const EDGE_LENGTH = 60; // PolyLab's unit edge, 1 in the exact export

type ShapeDescription = ExactShape | { kind: 'regular'; n: number } | { kind: 'preset'; id: string } | { kind: 'points' };

/** What mathematica/ExactNet.wl gets: the drawn numbers and, where they are known, the exact definitions behind them. */
export interface ExactNetInput {
  mode: '2d' | '3d';
  deduplicate: boolean;
  chosen: number[];
  faces: { shape: ShapeDescription; points: number[][]; place: number[]; triangles?: number[][] }[];
  hinges: { a: number; ea: number; b: number; eb: number; angle: number; exact?: string; separate?: boolean }[];
}

const REGULAR_SIDES: Record<string, number> = { triangle: 3, square: 4, pentagon: 5, hexagon: 6 };
const BUILDER_TYPES: Record<string, ExactShape['kind']> = {
  'triangle-custom-': 'triangle',
  'kite-': 'kite',
  'trapezoid-': 'trapezoid',
  'parallelogram-': 'parallelogram',
  'sym-pentagon-': 'house'
};
/** The typed expression, if the angle is still the same or was only turned around by a reflection. */
export function getExactAngle({ exactAngle, foldAngle }: Connection): string | undefined {
  if (!exactAngle || Math.abs(exactAngle.value) !== Math.abs(foldAngle)) return undefined;
  return exactAngle.value === foldAngle ? exactAngle.text : `-(${exactAngle.text})`;
}

const PRESET_IDS = new Set(['rhombus', ...catalanShapePresets.map(preset => preset.id)]);

function describeShape({ type, exact, vertices }: FaceDefinition): ShapeDescription {
  if (exact) return exact;
  if (REGULAR_SIDES[type]) return { kind: 'regular', n: REGULAR_SIDES[type] };
  if (type.startsWith('ngon-')) return { kind: 'regular', n: vertices.length };
  if (PRESET_IDS.has(type)) return { kind: 'preset', id: type };
  // Shapes drawn before formulas were kept: their numbers are part of the type.
  const prefix = Object.keys(BUILDER_TYPES).find(item => type.startsWith(item));
  if (prefix) {
    const args = Array.from(type.slice(prefix.length).matchAll(/(-?[\d.]+(?:e[-+]?\d+)?)(?:-|$)/g), match => Number(match[1]));
    if (args.length >= 3 && args.every(Number.isFinite)) return { kind: BUILDER_TYPES[prefix], args };
  }
  return { kind: 'points' };
}

/** False for a polygon known only by its corners. */
export const hasExactShape = (def: FaceDefinition) => describeShape(def).kind !== 'points';

export function createExactNetInput(
  net: PolyNet,
  selectedFaceIds: string[],
  options: { exportMode: '2d' | '3d'; deduplicateVertices: boolean; triangulate: boolean }
): ExactNetInput {
  const ids = Object.keys(net.faces);
  const indexOf = new Map(ids.map((id, index) => [id, index]));
  const chosen = selectedFaceIds.filter(id => indexOf.has(id)).map(id => indexOf.get(id)!);
  return {
    mode: options.exportMode,
    deduplicate: options.deduplicateVertices,
    chosen: chosen.length > 0 ? chosen : ids.map((_, index) => index),
    faces: ids.map(id => {
      const { def, transform } = net.faces[id];
      return {
        shape: describeShape(def),
        points: def.vertices.map(({ x, y }) => [x / EDGE_LENGTH, y / EDGE_LENGTH]),
        place: [transform.x / EDGE_LENGTH, transform.y / EDGE_LENGTH, transform.rotation],
        ...(options.triangulate
          ? { triangles: THREE.ShapeUtils.triangulateShape(def.vertices.map(({ x, y }) => new THREE.Vector2(x, y)), []) }
          : {})
      };
    }),
    hinges: net.connections
      .filter(conn => indexOf.has(conn.faceAId) && indexOf.has(conn.faceBId))
      .map(conn => ({
        a: indexOf.get(conn.faceAId)!,
        ea: conn.edgeAIndex,
        b: indexOf.get(conn.faceBId)!,
        eb: conn.edgeBIndex,
        angle: conn.foldAngle || 0,
        exact: getExactAngle(conn),
        ...(conn.separate ? { separate: true } : {})
      }))
  };
}
