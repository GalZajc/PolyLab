type Lab = [number, number, number];

/** Of the lines that the measuring tools draw. */
export const MEASURE_COLOR = '#e11dc8';
/** Of all hinges while they blink. */
export const HINGE_COLOR = '#e11dc8';

// OKLab, where the distance between two colours follows how different they look.
function toOklab(rgb: number[]): Lab {
  const [r, g, b] = rgb.map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

const colors: string[] = [];
const candidates: { css: string; lab: Lab; distance: number }[] = [];

/** `count` colours that are easy to tell apart. The first ones never change, however many are asked for. */
export function distinctColors(count: number): string[] {
  if (candidates.length === 0) {
    const levels = Array.from({ length: 12 }, (_, i) => i / 11);
    for (const r of levels) for (const g of levels) for (const b of levels) {
      const lab = toOklab([r, g, b]);
      // Neither close to a black, white or gray background nor too dark for the outlines
      if (Math.hypot(lab[1], lab[2]) < 0.09 || lab[0] < 0.45) continue;
      candidates.push({ css: `#${[r, g, b].map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`, lab, distance: Infinity });
    }
  }
  while (colors.length < Math.min(count, candidates.length)) {
    const chosen = colors.length === 0
      ? candidates.find(candidate => candidate.css === '#008bff')!
      : candidates.reduce((best, candidate) => (candidate.distance > best.distance ? candidate : best));
    colors.push(chosen.css);
    candidates.forEach(candidate => {
      const distance = Math.hypot(...candidate.lab.map((value, i) => value - chosen.lab[i]));
      candidate.distance = Math.min(candidate.distance, distance);
    });
  }
  return Array.from({ length: count }, (_, i) => colors[i % colors.length]);
}
