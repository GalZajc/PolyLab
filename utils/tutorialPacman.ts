// A simple Pac-Man: a ball of meridians and parallels without the slice between two meridians, which is the mouth.
// The poles are at the two ends of the line in which the sides of the mouth meet, so the mouth cuts no face.
import { PolyNet } from '../types';
import { createNet, createSourceFromMesh } from './meshToNet';
import { prepareMesh } from './meshPrepare';

// ---- Parameters ----
const RADIUS = 110; // an ordinary edge is 60
/** Meridians in degrees, from the upper lip over the head to the lower one. They are closer together at the eyes. */
const MERIDIANS = [30, 48, 64, 86, 102, 148, 194, 240, 285, 330];
/** Parallels in degrees from one pole to the other. */
const PARALLELS = [0, 30, 45, 67, 82, 98, 113, 135, 150, 180];
const EYES = { slice: 2, bands: [2, 6] }; // all faces that touch them are white
const COLORS = { skin: '#facc15', mouth: '#111827', eye: '#111827', white: '#ffffff' };
/** The hinges of its net, found with the search of compact.ts. */
const JOINED = '0110101010111001001001100010000011011101010010111001111000111111110000000101100000101000101111011101010100110011101010101000110011010101001001011011011001001101011';

/** The upper and the lower side of the mouth. */
export const PACMAN_MOUTH = [0, 1].map(k => `pacman-${(MERIDIANS.length - 1) * (PARALLELS.length - 1) + k}`);

/** It looks along y, and z is up. */
export function createPacmanSource() {
  const count = MERIDIANS.length - 1;
  const bands = PARALLELS.length - 1;
  const points = [[RADIUS, 0, 0], [-RADIUS, 0, 0]];
  const ring = bands - 1;
  for (let slice = 0; slice <= count; slice++) {
    const around = MERIDIANS[slice] * Math.PI / 180;
    for (let band = 1; band < bands; band++) {
      const fromPole = PARALLELS[band] * Math.PI / 180;
      points.push([RADIUS * Math.cos(fromPole), RADIUS * Math.sin(fromPole) * Math.cos(around), RADIUS * Math.sin(fromPole) * Math.sin(around)]);
    }
  }
  const at = (slice: number, band: number) => (band === 0 ? 0 : band === bands ? 1 : 2 + slice * ring + band - 1);

  const polygons: number[][] = [];
  const colors: string[] = [];
  for (let slice = 0; slice < count; slice++) {
    for (let band = 0; band < bands; band++) {
      polygons.push([...new Set([at(slice, band), at(slice, band + 1), at(slice + 1, band + 1), at(slice + 1, band)])]);
      const away = Math.max(Math.min(...EYES.bands.map(eye => Math.abs(band - eye))), Math.abs(slice - EYES.slice));
      colors.push(away === 0 ? COLORS.eye : away === 1 ? COLORS.white : COLORS.skin);
    }
  }
  const lip = (slice: number) => Array.from({ length: bands + 1 }, (_, band) => at(slice, band));
  polygons.push(lip(0).reverse(), lip(count));
  colors.push(COLORS.mouth, COLORS.mouth);
  const source = createSourceFromMesh(prepareMesh({ points, polygons, colors, native: true } as Parameters<typeof prepareMesh>[0], false));
  return { ...source, ids: source.ids.map((_, index) => `pacman-${index}`) };
}

/** Folded, or flat. */
export function createPacman(folded: boolean): PolyNet {
  const net = createNet(createPacmanSource(), { netCount: 1, joined: Uint8Array.from([...JOINED], Number) });
  return folded ? net : { ...net, connections: net.connections.map(conn => ({ ...conn, foldAngle: 0 })) };
}
