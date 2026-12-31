// Računi za poročilo. Uporablja isti razred RingFold kot program, zato slike in številke kažejo njegovo dejansko delovanje.
// Požene ga slike.py: node izracun.mjs <parametri.json> <mapa za rezultate>
import { readFileSync, writeFileSync } from 'node:fs';
import type { PolyNet } from '../types';
import { isTorn } from '../utils/cuts';
import { getEqualAnglePreview } from '../utils/equalAngles';
import { getEdgesAtOneVertex } from '../utils/magnetOptions';
import { applyMatrix4, compute3DLayout, getRegularMagnetGuidePreview } from '../utils/math';
import { RingFold } from '../utils/ringFold';
import { getRingMagnetPreview } from '../utils/ringMagnet';
import { createMeshes, Point } from './mreze';

const [, , parametersPath, folder] = process.argv;
const P = JSON.parse(readFileSync(parametersPath, 'utf8'));
const A: number = P.stranica;
const DEG = 180 / Math.PI;
const { random, join, fan, triangles, grid, square, miura, crooked, hexagon } = createMeshes(A, P.seme);

// ---- Pomožno ----
const withAngles = (net: PolyNet, fold: RingFold, angles: number[]): PolyNet => ({
  ...net, connections: net.connections.map(conn => ({ ...conn, foldAngle: angles[fold.hinges.indexOf(conn.id)] ?? 0 }))
});

/** Ploskve in pregibi v prostoru, enota je dolžina stranice. */
function place(net: PolyNet, chosen: string[] = [], root = Object.keys(net.faces)[0]) {
  const { matrices } = compute3DLayout(net, root);
  const put = (id: string, p: Point) => { const { x, y, z } = applyMatrix4({ ...p, z: 0 }, matrices[id]); return [x / A, y / A, z / A]; };
  return {
    faces: Object.values(net.faces).filter(({ id }) => matrices[id]).map(({ id, def }) => def.vertices.map(p => put(id, p))),
    hinges: net.connections.map(conn => {
      const { vertices } = net.faces[conn.faceAId].def;
      return { chosen: chosen.includes(conn.id), angle: conn.foldAngle, ends: [put(conn.faceAId, vertices[conn.edgeAIndex]), put(conn.faceAId, vertices[(conn.edgeAIndex + 1) % vertices.length])] };
    })
  };
}

const results: Record<string, unknown> = {};

// ---- Šest trikotnikov okoli oglišča ----
const six = join(fan([0, 60, 120, 180, 240, 300]));
const sixFold = new RingFold(six, six.connections[0].id);
const around = (sixFold as any).loops[0].turns.map(({ hinge }: { hinge: number }) => sixFold.hinges[hinge]) as string[]; // po vrsti okoli oglišča

// 1. En sam zapognjen pregib: enega od ostalih (ne tistega v isti črti) prerežemo in pogledamo, kako daleč narazen prideta njegova robova
{
  const open: PolyNet = { ...six, connections: six.connections.filter(({ id }) => id !== around[2]).map(conn => ({ ...conn, foldAngle: conn.id === around[0] ? P.raztrganje_kot : 0 })) };
  const cut = six.connections.find(({ id }) => id === around[2])!;
  const { matrices } = compute3DLayout(open, cut.faceAId);
  const ends = (faceId: string, edge: number) => { const v = six.faces[faceId].def.vertices; return [v[edge], v[(edge + 1) % v.length]].map(p => { const q = applyMatrix4({ ...p, z: 0 }, matrices[faceId]); return [q.x / A, q.y / A, q.z / A]; }); };
  results.raztrganje = { ...place(open, [around[0]], cut.faceAId), gap: [ends(cut.faceAId, cut.edgeAIndex), ends(cut.faceBId, cut.edgeBIndex)] };
}

// 2. Izmenično gubanje: koti a, -b, a, -b, a, -b
results.izmenicno = P.izmenicno_koti.flatMap((a: number) => (
  sixFold.solve(new Map([[around[0], a], [around[2], a], [around[4], a]]), true)
    .filter(shape => [1, 3, 5].every(k => Math.abs(shape[sixFold.hinges.indexOf(around[k])] - shape[sixFold.hinges.indexOf(around[1])]) < 1e-6))
    .map(shape => ({ a, b: -shape[sixFold.hinges.indexOf(around[1])] }))
));

// 3. Dve obliki z istimi tremi koti
{
  const chosen = [around[0], around[2], around[4]];
  const shapes = sixFold.solve(new Map(chosen.map((id, k) => [id, P.dve_obliki_koti[k]])), true);
  results.dve_obliki = shapes.map(shape => ({ angles: around.map(id => shape[sixFold.hinges.indexOf(id)]), ...place(withAngles(six, sixFold, shape), chosen) }));
  results.ni_oblike = sixFold.solve(new Map(chosen.map((id, k) => [id, P.ni_oblike_koti[k]])), true).length;
}

// 4. Krogla: ali trikotniška neenakost res napove, kdaj oblika obstaja in koliko jih je
{
  type V = [number, number, number];
  const turn = (p: V, axis: V, angle: number): V => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const d = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
    const cross = [axis[1] * p[2] - axis[2] * p[1], axis[2] * p[0] - axis[0] * p[2], axis[0] * p[1] - axis[1] * p[0]];
    return [0, 1, 2].map(k => p[k] * c + cross[k] * s + axis[k] * d * (1 - c)) as V;
  };
  /** Kotna razdalja med prostima pregiboma, med katerima so sami izbrani. */
  const chordOf = (directions: number[], bends: number[]) => {
    const axes = directions.map(angle => [Math.cos(angle / DEG), Math.sin(angle / DEG), 0] as V);
    let end = axes[axes.length - 1];
    for (let k = bends.length; k >= 1; k -= 1) end = turn(end, axes[k], bends[k - 1] / DEG);
    return Math.acos(Math.max(-1, Math.min(1, end[0] * axes[0][0] + end[1] * axes[0][1])));
  };
  let checked = 0, exists = 0, agrees = 0, near = 0;
  for (let n = 0; n < P.nakljucni_poskusi; n += 1) {
    const size = 5 + Math.floor(random() * 4);
    const widths = Array.from({ length: size }, () => 0.4 + random());
    const total = widths.reduce((s, w) => s + w, 0);
    let sum = 0;
    const directions = widths.map(w => { const at = sum; sum += w * 360 / total; return at; });
    if (widths.some(w => w * 360 / total > 175)) continue;
    const net = join(fan(directions));
    const fold = new RingFold(net, net.connections[0].id);
    const turns = (fold as any).loops[0].turns as { hinge: number; sign: number; axis: Point }[];
    const at = turns.map(({ axis, sign }) => Math.atan2(sign * axis.y, sign * axis.x) * DEG); // smer od oglišča navzven
    const free = Array.from({ length: size }, (_, k) => k).sort(() => random() - 0.5).slice(0, 3).sort((a, b) => a - b);
    const angles = turns.map((_, k) => (free.includes(k) ? 0 : (random() - 0.5) * 340));
    const sides = free.map((from, k) => {
      const steps = (free[(k + 1) % 3] - from + size) % size || size;
      const list = Array.from({ length: steps + 1 }, (_, m) => (from + m) % size);
      return chordOf(list.map(m => at[m]), list.slice(1, -1).map(m => angles[m]));
    }).sort((a, b) => a - b);
    const slack = sides[0] + sides[1] - sides[2];
    if (Math.abs(slack) < 0.01) { near += 1; continue; }
    checked += 1;
    const shapes = fold.solve(new Map(turns.flatMap(({ hinge }, k) => (free.includes(k) ? [] : [[fold.hinges[hinge], angles[k]] as [string, number]]))), true);
    const good = shapes.filter(shape => !isTorn(withAngles(net, fold, shape))).length;
    if (slack > 0) exists += 1;
    if (good === (slack > 0 ? 2 : 0)) agrees += 1;
  }
  results.krogla = { checked, exists, agrees, near };
}

// 5. Prostostne stopnje
{
  const list: [string, Point[][], number][] = [
    ['trije šestkotniki', [hexagon(0, 0), hexagon(A * Math.sqrt(3), 0), hexagon(A * Math.sqrt(3) / 2, 1.5 * A)], 0],
    ['4 kvadrati', grid(2, 2, square), 0],
    ['6 trikotnikov', triangles(1), 0],
    ['24 trikotnikov', triangles(2), 0],
    ['54 trikotnikov', triangles(3), 0],
    ['54 poševnih trikotnikov', triangles(3, 0.25), 0],
    [`kvadratna 4×4`, grid(4, 4, square), 0],
    [`Miurova 4×4`, grid(4, 4, miura), 0],
    [`štirikotniki 4×4`, grid(4, 4, crooked()), 0],
    ['obroč iz 8 kvadratov', grid(3, 3, square, (i, j) => i === 1 && j === 1), 1],
    ['obroč iz 16 kvadratov', grid(5, 5, square, (i, j) => i > 0 && i < 4 && j > 0 && j < 4), 1]
  ];
  results.stopnje = list.map(([name, polygons, holes]) => {
    const net = join(polygons);
    const fold = new RingFold(net, net.connections[0].id);
    const points = new Set(polygons.flat().map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`)).size;
    const inner = (fold as any).loops.filter(({ points }: { points: unknown[] }) => points.length === 0).length;
    const motions = [...new Set((fold as any).motions.map((motion: unknown[]) => motion.length))] as number[];
    return { name, faces: polygons.length, hinges: net.connections.length, inner, border: points - inner, holes, equations: (fold as any).rows, measured: motions.length ? motions.sort((a, b) => b - a) : [0], start: fold.getChoices([]).left };
  });
  results.casi = P.polmeri_za_cas.map((r: number) => {
    const net = join(triangles(r));
    const id = net.connections[Math.floor(net.connections.length / 2)].id;
    let time = performance.now();
    const fold = new RingFold(net, id);
    const prepare = performance.now() - time;
    time = performance.now();
    const shapes = fold.solve(new Map([[id, 40]]), false);
    return { faces: Object.keys(net.faces).length, hinges: net.connections.length, left: fold.getChoices([]).left, prepare, solve: performance.now() - time, torn: !shapes.length || isTorn(withAngles(net, fold, shapes[0])) };
  });
}

// 6. Zapognjene velike mreže
{
  const middle = (net: PolyNet) => {
    const all = net.connections.map(conn => { const f = net.faces[conn.faceAId]; const v = f.def.vertices; return { id: conn.id, x: f.transform.x + (v[conn.edgeAIndex].x + v[(conn.edgeAIndex + 1) % v.length].x) / 2, y: f.transform.y + (v[conn.edgeAIndex].y + v[(conn.edgeAIndex + 1) % v.length].y) / 2 }; });
    const c = { x: all.reduce((s, e) => s + e.x, 0) / all.length, y: all.reduce((s, e) => s + e.y, 0) / all.length };
    return all.sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y)).map(({ id }) => id);
  };
  const mesh = join(triangles(P.trikotna_mreza_polmer));
  const id = middle(mesh)[0];
  const fold = new RingFold(mesh, id);
  const [shape] = fold.solve(new Map([[id, P.trikotna_mreza_kot]]), false);
  results.trikotna = { ...place(withAngles(mesh, fold, shape), [id]), moved: shape.filter(angle => Math.abs(angle) > 0.5).length };

  const squares = join(grid(4, 4, square));
  const squareFold = new RingFold(squares, squares.connections[0].id);
  const chosen = new Map<string, number>();
  for (const angle of P.kvadratna_mreza_koti) { const next = squareFold.hinges.find(squareFold.getChoices([...chosen.keys()]).isOpen)!; chosen.set(next, angle); }
  const [squareShape] = squareFold.solve(chosen, false);
  results.kvadratna = place(withAngles(squares, squareFold, squareShape), [...chosen.keys()]);

  const strips = join(grid(4, 4, miura));
  const miuraFold = new RingFold(strips, strips.connections[0].id);
  // poševni pregibi se premaknejo samo pri Miurovem zgibu, kjer se premaknejo vsi
  const slanted = strips.connections.find(conn => { const v = strips.faces[conn.faceAId].def.vertices; return Math.abs(v[conn.edgeAIndex].y - v[(conn.edgeAIndex + 1) % 4].y) > 1; })!.id;
  const miuraShapes = miuraFold.solve(new Map([[slanted, P.miura_kot]]), true).filter(s => s.every(angle => Math.abs(angle) > 1 && Math.abs(angle) < 170));
  results.miura = { left: miuraFold.getChoices([slanted]).left, shapes: miuraShapes.length, ...(miuraShapes.length ? place(withAngles(strips, miuraFold, miuraShapes[0]), [slanted]) : {}) };
}

// 7. Obroč: zasuki se izničijo, premiki ne
{
  const ring = join(grid(3, 3, square, (i, j) => i === 1 && j === 1));
  const center = (id: string) => ring.faces[id].transform;
  const top = ring.connections.filter(conn => center(conn.faceAId).y > 2 * A && center(conn.faceBId).y > 2 * A).sort((a, b) => center(a.faceAId).x - center(b.faceAId).x);
  const cut = ring.connections.find(conn => [conn.faceAId, conn.faceBId].every(id => center(id).x > 2 * A) && [conn.faceAId, conn.faceBId].some(id => center(id).y > 2 * A))!;
  const root = Object.keys(ring.faces).find(id => center(id).x < A && center(id).y < A)!;
  const open: PolyNet = { ...ring, connections: ring.connections.filter(conn => conn !== cut).map(conn => ({ ...conn, foldAngle: conn === top[0] ? -P.luknja_kot : conn === top[1] ? P.luknja_kot : 0 })) };
  const { matrices } = compute3DLayout(open, root);
  const ends = (faceId: string, edge: number) => { const v = ring.faces[faceId].def.vertices; return [v[edge], v[(edge + 1) % v.length]].map(p => { const q = applyMatrix4({ ...p, z: 0 }, matrices[faceId]); return [q.x / A, q.y / A, q.z / A]; }); };
  results.luknja = { ...place(open, top.map(({ id }) => id), root), gap: [ends(cut.faceAId, cut.edgeAIndex), ends(cut.faceBId, cut.edgeBIndex)] };
}

// 8. Kako hitro Newtonovi koraki zaprejo krog
{
  const run = (fold: any, from: Float64Array, held: boolean[]) => {
    const gaps = new Float64Array(fold.rows);
    let angles = from;
    const errors: number[] = [];
    for (let step = 0; step < 26; step += 1) {
      errors.push(fold.evaluate(angles, gaps));
      if (errors[step] < 1e-15) break;
      fold.factor(held, 1e-13);
      const change = fold.getChange(gaps.map((gap: number) => -gap), held);
      angles = angles.map((angle, k) => angle + change[k]);
    }
    return errors;
  };
  const mesh = join(triangles(3));
  const fold = new RingFold(mesh, mesh.connections[0].id) as any;
  const start = fold.solve(new Map([[mesh.connections[36].id, 40]]), false)[0].map((angle: number) => angle / DEG);
  const held = fold.hinges.map((id: string) => id === mesh.connections[36].id);
  const squares = join(grid(2, 2, square));
  const four = new RingFold(squares, squares.connections[0].id) as any;
  results.konvergenca = {
    obicajno: run(fold, Float64Array.from(start, (angle: number, k: number) => angle + (held[k] ? 8.6 / DEG : 0)), held),
    ravno: run(four, Float64Array.from([20, 20, 20, 20], angle => angle / DEG), [false, false, false, false])
  };
}

// 9. Magneta na sklenjenih krogih
{
  const turned = (net: PolyNet, updates: { connId: string; delta: number }[]): PolyNet => ({
    ...net, connections: net.connections.map(conn => ({ ...conn, foldAngle: (conn.foldAngle || 0) + (updates.find(({ connId }) => connId === conn.id)?.delta ?? 0) }))
  });
  // nasprotni oglišči šestih trikotnikov se stakneta, štirje pregibi, ki ne vodijo do njiju, imajo enak kot
  const vertexAt = (angle: number) => {
    const face = six.faces[Object.keys(six.faces)[angle / 60]];
    return { faceId: face.id, vertexIndex: 1 }; // fan: središče, rob pri tem kotu, naslednji
  };
  const between = around.filter((_, k) => { const conn = six.connections.find(({ id }) => id === around[k])!; const v = six.faces[conn.faceAId]; const [p, q] = [v.def.vertices[conn.edgeAIndex], v.def.vertices[(conn.edgeAIndex + 1) % 3]]; return Math.abs(p.y - q.y) > 1; });
  const groups = [between.map(id => { const conn = six.connections.find(conn => conn.id === id)!; return { faceId: conn.faceAId, edgeIndex: conn.edgeAIndex }; })];
  const { candidates } = getEqualAnglePreview(six, { groups, pairs: [[vertexAt(0), vertexAt(180)]] });
  const best = candidates.reduce((p, q) => (q.updates.length < p.updates.length ? q : p));
  // navadni magnet na 24 trikotnikih
  const patch = join(triangles(2));
  const first = getEdgesAtOneVertex(patch)[0];
  const second = getEdgesAtOneVertex(patch, first)[0];
  const usual = getRegularMagnetGuidePreview(patch, first, second, first.faceId);
  const [nearest] = getRingMagnetPreview(patch, null, [first, second], usual)!.candidates;
  /** Mesta v prostoru, ki jih je magnet staknil, v isti legi kot place. */
  const cornersOf = (net: PolyNet, faceId: string, corners: number[]) => {
    const { matrices } = compute3DLayout(net, Object.keys(net.faces)[0]);
    const { vertices } = net.faces[faceId].def;
    return corners.map(corner => { const { x, y, z } = applyMatrix4({ ...vertices[corner % vertices.length], z: 0 }, matrices[faceId]); return [x / A, y / A, z / A]; });
  };
  const [folded, closed] = [turned(six, best.updates), turned(patch, nearest.updates)];
  results.magneta = {
    koti: candidates.map(({ angles }) => angles[0]),
    oglisci: { ...place(folded, between), stik: cornersOf(folded, vertexAt(0).faceId, [vertexAt(0).vertexIndex]) },
    robova: { ...place(closed), stik: cornersOf(closed, first.faceId, [first.edgeIndex, first.edgeIndex + 1]) },
    strgano: [isTorn(folded), isTorn(closed), isTorn(turned(patch, usual!.candidates[0].updates))]
  };
}

writeFileSync(`${folder}/rezultati.json`, JSON.stringify(results, null, 1));
const show = (key: string) => console.log(key, JSON.stringify(results[key]));
['ni_oblike', 'krogla', 'konvergenca'].forEach(show);
console.log('magneta', JSON.stringify((results.magneta as any).koti), (results.magneta as any).strgano);
console.log('dve obliki', (results.dve_obliki as any[]).map(({ angles }) => angles.map((a: number) => +a.toFixed(3)).join(' ')).join(' | '));
(results.stopnje as any[]).forEach(row => console.log(Object.values(row).map(v => JSON.stringify(v)).join('  ')));
(results.casi as any[]).forEach(row => console.log(JSON.stringify(row)));
console.log('izmenično', (results.izmenicno as any[]).map(({ a, b }) => `${a}:${b.toFixed(3)}`).join(' '));
console.log('premaknjenih', (results.trikotna as any).moved, 'miura', (results.miura as any).shapes, (results.miura as any).left);
