// Floating color menu: HSVA/RGBA, 0–255 / 0–1, wheel or R×G square, four sliders with numbers.
// Framework-independent ES module; needs color-picker.css. Every edit is live, there is no Apply button.

const WHEEL_PIXELS = 180;
const WHEEL_EDGE_PIXELS = 1; // anti-aliased rim
const VIEWPORT_MARGIN = 4;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** h 0–360, s and v 0–1 -> [r, g, b] 0–255 */
export function hsvToRgb(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return rgb.map(n => (n + m) * 255);
}

/** r, g, b 0–255 -> [h 0–360, s 0–1, v 0–1] */
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const h = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return [(h + 360) % 360, max ? d / max : 0, max];
}

function parseCssColor(color) {
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillStyle = color;
  const value = context.fillStyle; // always #rrggbb or rgba(r, g, b, a)
  if (value.startsWith('#')) return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)).concat(1);
  return value.match(/[\d.]+/g).map(Number);
}

/**
 * @param {object} settings
 * @param {string} [settings.color] any CSS color
 * @param {boolean} [settings.alpha] false hides the A row and keeps the color opaque
 * @param {'dark' | 'light'} [settings.theme] the theme of the app's menus
 * @param {'hsv' | 'rgb'} [settings.mode]
 * @param {boolean} [settings.normalized] numbers 0–1 instead of 0–255
 * @param {{ mode: string, units: string }} [settings.labels] tooltips in the app's language
 * @param {(css: string) => void} [settings.onChange] every live change
 * @param {() => void} [settings.onCommit] end of one gesture (drag released, number confirmed): one undo step
 * @param {(options: { mode: 'hsv' | 'rgb', normalized: boolean }) => void} [settings.onOptions] store these between uses
 * @param {() => void} [settings.onClose] Escape inside the menu
 */
export function createColorPicker({ color = '#ffffff', alpha = true, theme = 'dark', mode = 'hsv', normalized = false, labels = { mode: 'Color space', units: 'Units' }, onChange, onCommit, onOptions, onClose } = {}) {
  const state = { h: 0, s: 0, v: 1, a: 1, mode, normalized };
  let controls = [], dirty = false;

  const root = document.createElement('div');
  root.className = 'colorPicker';
  const setTheme = next => { root.classList.toggle('colorPicker-light', next === 'light'); };
  setTheme(theme);
  root.innerHTML = `<div class="colorPicker-grip"></div><div class="colorPicker-main">
    <div class="colorPicker-options">
      <select data-id="mode"><option value="hsv">HSVA</option><option value="rgb">RGBA</option></select>
      <select data-id="units"><option value="byte">0–255</option><option value="normalized">0–1</option></select>
      <span class="colorPicker-preview"></span>
    </div>
    <canvas class="colorPicker-wheel" width="${WHEEL_PIXELS}" height="${WHEEL_PIXELS}"></canvas>
    <div class="colorPicker-sliders"></div>
  </div>`;
  const grip = root.querySelector('.colorPicker-grip'), wheel = root.querySelector('canvas');
  const modeSelect = root.querySelector('[data-id=mode]'), unitSelect = root.querySelector('[data-id=units]');
  const preview = root.querySelector('.colorPicker-preview'), sliders = root.querySelector('.colorPicker-sliders');
  modeSelect.title = modeSelect.ariaLabel = labels.mode;
  unitSelect.title = unitSelect.ariaLabel = labels.units;
  if (!alpha) { modeSelect.options[0].text = 'HSV'; modeSelect.options[1].text = 'RGB'; }

  const rgb = () => hsvToRgb(state.h, state.s, state.v);
  const css = () => `rgba(${rgb().map(Math.round).join(', ')}, ${state.a.toFixed(4)})`;
  const values = () => state.mode === 'rgb' ? [...rgb().map(v => v / 255), state.a] : [state.h / 360, state.s, state.v, state.a];

  function setValues(v) {
    if (state.mode === 'rgb') [state.h, state.s, state.v] = rgbToHsv(v[0] * 255, v[1] * 255, v[2] * 255);
    else [state.h, state.s, state.v] = [v[0] * 360, v[1], v[2]];
    state.a = v[3];
    changed();
  }
  function changed() { dirty = true; render(); onChange?.(css()); }
  function commit() { if (!dirty) return; dirty = false; onCommit?.(); }

  function buildSliders() {
    const names = (state.mode === 'rgb' ? ['R', 'G', 'B', 'A'] : ['H', 'S', 'V', 'A']).slice(0, alpha ? 4 : 3);
    const max = state.normalized ? 1 : 255;
    controls = names.map((name, i) => {
      const row = document.createElement('label'), title = document.createElement('span');
      const slider = document.createElement('input'), number = document.createElement('input');
      row.className = 'colorPicker-row';
      title.textContent = name;
      Object.assign(slider, { type: 'range', min: 0, max: 1, step: .001 });
      Object.assign(number, { type: 'number', min: 0, max, step: max === 1 ? .001 : 1 });
      const change = value => { if (!Number.isFinite(value)) return; const v = values(); v[i] = clamp(value, 0, 1); setValues(v); };
      slider.oninput = () => change(Number(slider.value));
      number.oninput = () => { if (number.value !== '') change(Number(number.value) / max); };
      slider.onchange = commit;
      number.onchange = () => { commit(); render(true); };
      slider.onpointerup = () => slider.blur(); // give the keyboard back to the app's shortcuts
      row.append(title, slider, number);
      return { row, slider, number };
    });
    sliders.replaceChildren(...controls.map(control => control.row));
  }

  function render(force = false) {
    const max = state.normalized ? 1 : 255, v = values();
    modeSelect.value = state.mode;
    unitSelect.value = state.normalized ? 'normalized' : 'byte';
    preview.style.background = css();
    controls.forEach(({ slider, number }, i) => {
      slider.value = v[i];
      if (force || document.activeElement !== number) number.value = Math.round(v[i] * max * 1000) / 1000;
    });
    paintWheel();
  }

  function paintWheel() {
    const context = wheel.getContext('2d'), w = wheel.width, r = w / 2, image = context.createImageData(w, w), current = rgb();
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (state.mode === 'rgb') { image.data.set([x / (w - 1) * 255, (1 - y / (w - 1)) * 255, current[2], 255], i); continue; }
      const dx = (x - r) / r, dy = (r - y) / r, s = Math.hypot(dx, dy);
      const coverage = clamp((1 - s) * r / WHEEL_EDGE_PIXELS + .5, 0, 1);
      if (coverage) image.data.set([...hsvToRgb(Math.atan2(dy, dx) * 180 / Math.PI, Math.min(1, s), state.v), Math.round(255 * coverage)], i);
    }
    context.putImageData(image, 0, 0);
    const angle = state.h * Math.PI / 180;
    const x = state.mode === 'rgb' ? current[0] / 255 * (w - 1) : r + Math.cos(angle) * r * state.s;
    const y = state.mode === 'rgb' ? (1 - current[1] / 255) * (w - 1) : r - Math.sin(angle) * r * state.s;
    context.beginPath(); context.arc(x, y, 4, 0, Math.PI * 2);
    context.strokeStyle = '#111'; context.lineWidth = 3; context.stroke();
    context.strokeStyle = '#fff'; context.lineWidth = 1; context.stroke();
  }

  function pickWheel(event) {
    const box = wheel.getBoundingClientRect();
    if (state.mode === 'rgb') {
      [state.h, state.s, state.v] = rgbToHsv(clamp((event.clientX - box.left) / box.width, 0, 1) * 255, clamp(1 - (event.clientY - box.top) / box.height, 0, 1) * 255, rgb()[2]);
    } else {
      const dx = (event.clientX - box.left - box.width / 2) / (box.width / 2), dy = (box.height / 2 - event.clientY + box.top) / (box.height / 2);
      state.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      state.s = Math.min(1, Math.hypot(dx, dy)); // outside the wheel clamps to its rim
    }
    changed();
  }
  wheel.onpointerdown = event => { if (event.button !== 0) return; event.preventDefault(); document.activeElement?.blur?.(); wheel.setPointerCapture(event.pointerId); pickWheel(event); };
  wheel.onpointermove = event => { if (event.buttons === 1 && wheel.hasPointerCapture(event.pointerId)) pickWheel(event); };
  wheel.onpointerup = wheel.onpointercancel = commit;

  for (const select of [modeSelect, unitSelect]) select.onchange = () => {
    state.mode = modeSelect.value === 'rgb' ? 'rgb' : 'hsv';
    state.normalized = unitSelect.value === 'normalized';
    buildSliders(); render();
    select.blur();
    onOptions?.({ mode: state.mode, normalized: state.normalized });
  };

  function place(x, y) {
    root.style.left = `${clamp(x, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, innerWidth - root.offsetWidth - VIEWPORT_MARGIN))}px`;
    root.style.top = `${clamp(y, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, innerHeight - root.offsetHeight - VIEWPORT_MARGIN))}px`;
  }
  const keepVisible = () => place(root.offsetLeft, root.offsetTop);
  let grab = null;
  grip.onpointerdown = event => { grip.setPointerCapture(event.pointerId); grab = { x: event.clientX - root.offsetLeft, y: event.clientY - root.offsetTop }; };
  grip.onpointermove = event => { if (grab) place(event.clientX - grab.x, event.clientY - grab.y); };
  grip.onpointerup = grip.onpointercancel = () => { grab = null; };
  addEventListener('resize', keepVisible);

  // The menu lives in <body>: keep "click outside closes" handlers of other menus from seeing its clicks.
  for (const type of ['mousedown', 'pointerdown', 'click', 'wheel']) root.addEventListener(type, event => event.stopPropagation(), { passive: true });
  root.addEventListener('keydown', event => { if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); } });

  function setColor(next) {
    if (!next) return;
    const [r, g, b, a] = parseCssColor(next), now = rgb().map(Math.round);
    const nextAlpha = alpha ? a : 1;
    // Ignore the echo of our own value, so hue and saturation survive black and gray.
    if (r === now[0] && g === now[1] && b === now[2] && Math.abs(nextAlpha - state.a) < .003) return;
    [state.h, state.s, state.v] = rgbToHsv(r, g, b);
    state.a = nextAlpha;
    render();
  }

  buildSliders(); render(); setColor(color);
  return {
    element: root,
    /** Append to <body> with the top left corner at x, y (kept inside the window). */
    open(x, y) { document.body.append(root); place(x, y); },
    setColor,
    setTheme,
    destroy() { removeEventListener('resize', keepVisible); root.remove(); }
  };
}
