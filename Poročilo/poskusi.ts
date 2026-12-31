// Poskusi z naključno zgubanimi mrežami, za katere točne rešitve ni. Vsak poskus izpiše vrstico JSON.
// Požene jih slike.py, po več hkrati: node poskusi.mjs <parametri.json> zgubane|navaden|oglisci|robova <polmer mreže> <od> <do>
import { readFileSync } from 'node:fs';
import type { MagnetPair, PolyNet } from '../types';
import { getRings, isTorn } from '../utils/cuts';
import { getEdgesAtOneVertex, getEdgesToMeet } from '../utils/magnetOptions';
import { applyMatrix4, compute3DLayout, getRegularMagnetGuidePreview } from '../utils/math';
import { RingFold } from '../utils/ringFold';
import { getRingMagnetPreview } from '../utils/ringMagnet';
import { createMeshes } from './mreze';

const [, , parametersPath, kind, radius, from, to] = process.argv;
const P = JSON.parse(readFileSync(parametersPath, 'utf8'));
const DEG = 180 / Math.PI;

for (let attempt = Number(from); attempt < Number(to); attempt += 1) {
  const { random, join, triangles } = createMeshes(P.stranica, P.seme * 7919 + attempt * 104729 + 13);
  for (let k = 0; k < 10; k += 1) random();
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
  const net = join(triangles(Number(radius)));
  const fold = new RingFold(net, net.connections.find(({ id }) => getRings(net).has(id))!.id);
  const triangleCount = Object.keys(net.faces).length;

  if (kind === 'zgubane') {
    // Naključno zgubana oblika, ki zagotovo obstaja. Njene kote vpisujemo enega za drugim, kot bi jih uporabnik.
    const inside = fold as any;
    inside.seed = attempt * 101 + 7;
    let shape: Float64Array = inside.start;
    for (let n = 0; n < 60; n += 1) {
      const next: Float64Array = inside.wander(shape, 0.5);
      if (Math.sqrt(next.reduce((sum, angle) => sum + angle * angle, 0) / next.length) > P.zgubane_kot / DEG) break;
      if (next.every(angle => Math.abs(angle) < 160 / DEG)) shape = next;
    }
    const chosen = new Map<string, number>();
    let shown: number[] | undefined;
    const times: number[] = [];
    let failures = 0;
    let isComplete = false;
    for (;;) {
      const { left, isOpen } = fold.getChoices([...chosen.keys()]);
      if (left === 0) break;
      const id = pick(fold.hinges.filter(isOpen));
      chosen.set(id, shape[fold.hinges.indexOf(id)] * DEG);
      const begin = performance.now();
      const [found] = fold.solve(chosen, false, shown);
      times.push(performance.now() - begin);
      isComplete = !!found;
      if (found) shown = found;
      else failures += 1;
    }
    times.sort((a, b) => a - b);
    console.log(JSON.stringify({ poskus: kind, trikotnikov: triangleCount, stevilka: attempt, kotov: times.length, brez_oblike: failures, do_konca: isComplete, srednji_ms: Math.round(times[times.length >> 1]), najdaljsi_ms: Math.round(times[times.length - 1]) }));
    continue;
  }

  // Magnet na že malo zapognjeni mreži: ali se izbrani mesti res stakneta in ali ostane mreža cela?
  const some = new Map(Array.from({ length: 3 }, () => [pick(fold.hinges), (random() * 2 - 1) * 60]));
  const [begin] = fold.solve(some, false);
  if (!begin) continue;
  const turned = (base: PolyNet, change: (id: string) => number): PolyNet => ({ ...base, connections: base.connections.map(conn => ({ ...conn, foldAngle: (conn.foldAngle || 0) + change(conn.id) })) });
  const folded = turned(net, id => begin[fold.hinges.indexOf(id)] ?? 0);
  const first = pick(kind === 'navaden' ? getEdgesAtOneVertex(folded) : getEdgesToMeet(folded));
  const second = first && pick(kind === 'navaden' ? getEdgesAtOneVertex(folded, first) : getEdgesToMeet(folded, first));
  if (!second) continue;
  const pair: MagnetPair = kind === 'oglisci' ? [{ faceId: first.faceId, vertexIndex: first.edgeIndex }, { faceId: second.faceId, vertexIndex: second.edgeIndex }] : [first, second];
  const hinge = pick(fold.hinges);
  const usual = kind === 'navaden' ? getRegularMagnetGuidePreview(folded, first, second, first.faceId) : null;
  const time = performance.now();
  const preview = getRingMagnetPreview(folded, kind === 'navaden' ? null : [folded.connections.find(({ id }) => id === hinge)!], pair, usual)!;
  const needed = performance.now() - time;
  const checks = preview.candidates.map(({ updates }) => {
    const result = turned(folded, id => updates.find(({ connId }) => connId === id)?.delta ?? 0);
    const { matrices } = compute3DLayout(result, first.faceId);
    const at = (faceId: string, corner: number) => { const { vertices } = result.faces[faceId].def; return applyMatrix4({ ...vertices[corner % vertices.length], z: 0 }, matrices[faceId]); };
    const corners = kind === 'oglisci' ? [[first.edgeIndex, second.edgeIndex]] : [[first.edgeIndex, second.edgeIndex + 1], [first.edgeIndex + 1, second.edgeIndex]];
    const apart = Math.max(...corners.map(([a, b]) => { const [p, q] = [at(first.faceId, a), at(second.faceId, b)]; return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) / P.stranica; }));
    return { torn: isTorn(result), apart };
  });
  console.log(JSON.stringify({ poskus: kind, trikotnikov: triangleCount, stevilka: attempt, oblik: checks.length, strganih: checks.filter(({ torn }) => torn).length, najvecja_razdalja: Math.max(0, ...checks.map(({ apart }) => apart)), navadni_bi_strgal: !!usual?.candidates.some(({ updates }) => isTorn(turned(folded, id => updates.find(({ connId }) => connId === id)?.delta ?? 0))), ms: Math.round(needed) }));
}
