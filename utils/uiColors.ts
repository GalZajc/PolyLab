// The colors of all menus, derived from one chosen color. index.css holds the same variables with the values of the dark theme.

type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

// How far the shades of the chosen color are from it, on the way to black or white
const SHADES = {
  '--ui-panel': 0,
  '--ui-surface': 0.03,
  '--ui-subtle': 0.068,
  '--ui-raised': 0.128,
  '--ui-hover': 0.136,
  '--ui-border': 0.174,
  '--ui-field-border': 0.23,
  '--ui-divider': 0.3,
  '--ui-scroll': 0.3,
  '--ui-scroll-hover': 0.4
};
// Share of black or white in the texts, and the contrast they must have at least
const TEXTS = {
  '--ui-text': [0.95, 6],
  '--ui-text-soft': [0.81, 5],
  '--ui-text-muted': [0.61, 4.5],
  '--ui-placeholder': [0.4, 3]
};
const ROOM = 6;               // least contrast between black or white and a background, so that texts can differ
const ACCENT: Rgb = [37, 99, 235];
const ACCENT_CONTRAST = 2;    // of buttons and sliders with the menu
const ACCENT_SHARE = 0.25;    // in the background of chosen items
const DANGER: Rgb = [220, 38, 38];
const DANGER_SHARE = 0.2;
const WARNING: Rgb = [245, 158, 11];
const GOOD: Rgb = [16, 185, 129];
const GOOD_SHARE = 0.2;
const TEXT_CONTRAST = 4.5;
const ICON_CONTRAST = 3;

const parse = (color: string): Rgb => {
  const hex = /^#([0-9a-f]{6})/i.exec(color.trim());
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
  const numbers = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return numbers.length >= 3 ? numbers.slice(0, 3) as Rgb : BLACK;
};
const css = (color: Rgb) => `rgb(${color.map(Math.round).join(', ')})`;
const mix = (a: Rgb, b: Rgb, share: number) => a.map((value, i) => value + share * (b[i] - value)) as Rgb;
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map(value => (value <= 10.31 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const getInk = (background: Rgb) => (contrast(WHITE, background) >= contrast(BLACK, background) ? WHITE : BLACK);

/** CSS variables for menus in the chosen color. */
export function getUiColors(color: string): Record<string, string> {
  const base = parse(color);
  const ink = getInk(base);
  const away = ink === WHITE ? BLACK : WHITE;
  // Moves a color towards another one until it stands out enough from all the given ones.
  const move = (from: Rgb, to: Rgb, others: Rgb[], enough: number) => {
    let share = 0;
    while (share < 1 && others.some(other => contrast(mix(from, to, share), other) < enough)) share += 0.05;
    return mix(from, to, Math.min(1, share));
  };
  // On colors of medium brightness the shades go away from the text color, otherwise texts would fade into them.
  const direction = contrast(mix(base, ink, SHADES['--ui-raised']), ink) < ROOM ? away : ink;
  const shades = Object.fromEntries(Object.entries(SHADES).map(([name, share]) => [name, mix(base, direction, share)]));
  const soft = (tint: Rgb, share: number) => move(mix(base, tint, share), away, [ink], ROOM);
  const accent = move(ACCENT, ink, [base], ACCENT_CONTRAST);
  const accentSoft = soft(accent, ACCENT_SHARE);
  const dangerSoft = soft(DANGER, DANGER_SHARE);
  const plain = [base, shades['--ui-subtle'], shades['--ui-raised']];
  const texts = Object.fromEntries(Object.entries(TEXTS).map(([name, [share, enough]]) => [name, move(mix(base, ink, share), ink, [...plain, accentSoft], enough)]));
  const colors = {
    ...shades,
    ...texts,
    '--ui-accent': accent,
    '--ui-on-accent': getInk(accent),
    '--ui-accent-soft': accentSoft,
    '--ui-accent-text': move(ACCENT, ink, [...plain, accentSoft], TEXT_CONTRAST),
    '--ui-danger-soft': dangerSoft,
    '--ui-danger-text': move(DANGER, ink, [...plain, dangerSoft], TEXT_CONTRAST),
    '--ui-warning': move(WARNING, ink, [base], ICON_CONTRAST),
    '--ui-good': move(GOOD, ink, [shades['--ui-subtle'], mix(shades['--ui-subtle'], GOOD, GOOD_SHARE)], ICON_CONTRAST)
  };
  return { ...Object.fromEntries(Object.entries(colors).map(([name, value]) => [name, css(value)])), '--ui-scheme': ink === WHITE ? 'dark' : 'light' };
}

let applied: string[] = [];

/** Colors all menus, including the ones outside the app's own element. null brings back the light and dark theme. */
export function applyUiColor(color: string | null) {
  const { style, classList } = document.documentElement;
  applied.forEach(name => style.removeProperty(name));
  const colors = color === null ? {} : getUiColors(color);
  applied = Object.keys(colors);
  applied.forEach(name => style.setProperty(name, colors[name]));
  classList.toggle('ui-custom', color !== null);
}
