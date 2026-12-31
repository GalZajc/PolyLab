// Mreže za račune in poskuse v poročilu.
import type { PolyNet } from '../types';
import { createTransform2D, getEdgeWorldPoints } from '../utils/math';

export type Point = { x: number; y: number };

/** Stranica A in seme naključnih števil določata vse. */
export function createMeshes(A: number, seed: number) {
  const DEG = 180 / Math.PI;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function join(polygons: Point[][]): PolyNet {
    const faces: any = {};
    polygons.forEach((points, i) => {
      const center = { x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
      const vertices = points.map(p => ({ x: p.x - center.x, y: p.y - center.y }));
      faces[`f${i}`] = { id: `f${i}`, def: { type: 'custom', vertices, color: '#fbbf24' }, transform: { ...center, rotation: 0 }, parentId: null, parentEdgeIndex: null, myEdgeIndex: null };
    });
    const edges = Object.values(faces).flatMap((f: any) => f.def.vertices.map((_: any, e: number) => (
      { f: f.id, e, p: getEdgeWorldPoints(f.def.vertices, createTransform2D(f.transform.x, f.transform.y, 0), e) }
    )));
    const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01;
    const connections: any[] = [];
    edges.forEach((a, i) => edges.slice(i + 1).forEach(b => {
      if (a.f !== b.f && near(a.p[0], b.p[1]) && near(a.p[1], b.p[0])) connections.push({ id: `${a.f}-${b.f}`, faceAId: a.f, edgeAIndex: a.e, faceBId: b.f, edgeBIndex: b.e, foldAngle: 0 });
    }));
    return { faces, connections };
  }

  function triangles(r: number, shake = 0): Point[][] {
    const h = A * Math.sqrt(3) / 2;
    const points = new Map<string, Point>();
    const at = (i: number, j: number) => {
      const key = `${i},${j}`;
      if (!points.has(key)) points.set(key, { x: A * i + A / 2 * j + shake * A * (random() - 0.5), y: h * j + shake * A * (random() - 0.5) });
      return points.get(key)!;
    };
    const inside = (i: number, j: number) => Math.max(Math.abs(i), Math.abs(j), Math.abs(i + j)) <= r;
    const out: Point[][] = [];
    for (let i = -r; i <= r; i += 1) for (let j = -r; j <= r; j += 1) {
      if (inside(i, j) && inside(i + 1, j) && inside(i, j + 1)) out.push([at(i, j), at(i + 1, j), at(i, j + 1)]);
      if (inside(i + 1, j) && inside(i, j + 1) && inside(i + 1, j + 1)) out.push([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
    return out;
  }

  function grid(m: number, n: number, at: (i: number, j: number) => Point, isHole = (_i: number, _j: number) => false): Point[][] {
    const out: Point[][] = [];
    for (let i = 0; i < m; i += 1) for (let j = 0; j < n; j += 1) if (!isHole(i, j)) out.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
    return out;
  }
  const square = (i: number, j: number) => ({ x: A * i, y: A * j });
  const miura = (i: number, j: number) => ({ x: A * i + (j % 2 ? 0.3 * A : 0), y: 0.92 * A * j });
  const crooked = () => {
    const points = new Map<string, Point>();
    return (i: number, j: number) => {
      const key = `${i},${j}`;
      if (!points.has(key)) points.set(key, { x: A * (i + 0.3 * (random() - 0.5)), y: A * (j + 0.3 * (random() - 0.5)) });
      return points.get(key)!;
    };
  };
  const fan = (directions: number[]): Point[][] => {
    const rim = directions.map(angle => ({ x: A * Math.cos(angle / DEG), y: A * Math.sin(angle / DEG) }));
    return rim.map((p, i) => [{ x: 0, y: 0 }, p, rim[(i + 1) % rim.length]]);
  };
  const hexagon = (cx: number, cy: number): Point[] => Array.from({ length: 6 }, (_, k) => ({ x: cx + A * Math.cos((30 + 60 * k) / DEG), y: cy + A * Math.sin((30 + 60 * k) / DEG) }));

  return { random, join, fan, triangles, grid, square, miura, crooked, hexagon };
}
