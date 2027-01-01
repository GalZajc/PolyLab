import { t, TextKey } from './i18n';

export type ShortcutAction =
  | 'cancel'
  | 'undo'
  | 'redo'
  | 'copy'
  | 'cut'
  | 'open'
  | 'importMesh'
  | 'rearrangeNets'
  | 'save'
  | 'saveAs'
  | 'exportMesh'
  | 'deleteSelection'
  | 'print'
  | 'rotateTool'
  | 'linkTool'
  | 'linkNetsTool'
  | 'magnetTool'
  | 'magnetVertexTool'
  | 'magnetEdgeTool'
  | 'magnetEqualTool'
  | 'magnetAutoTool'
  | 'reverseLastMagnet'
  | 'bucketTool'
  | 'bucketFaceTool'
  | 'lassoTool'
  | 'reflectTool'
  | 'scissorsTool'
  | 'distanceTool'
  | 'edgeAngleTool'
  | 'vertexAngleTool'
  | 'faceAngleTool'
  | 'netGroupsView'
  | 'sideCountView'
  | 'hingeView'
  | 'toggle3D'
  | 'fullScreen';

export interface ShortcutDefinition {
  trigger?: 'keyboard' | 'mouse';
  key?: string;
  mouseButton?: 0 | 1 | 2;
  clickCount?: 1 | 2;
  ctrlOrMeta?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, ShortcutDefinition> = {
  cancel: { key: 'Escape' },
  undo: { key: 'z', ctrlOrMeta: true },
  redo: { key: 'y', ctrlOrMeta: true },
  copy: { key: 'c', ctrlOrMeta: true },
  cut: { key: 'x', ctrlOrMeta: true },
  open: { key: 'o', ctrlOrMeta: true },
  importMesh: { key: 'i', ctrlOrMeta: true },
  rearrangeNets: { key: 'u', ctrlOrMeta: true },
  save: { key: 's', ctrlOrMeta: true },
  saveAs: { key: 's', ctrlOrMeta: true, shift: true },
  exportMesh: { key: 'e', ctrlOrMeta: true },
  deleteSelection: { key: 'Delete' },
  print: { key: 'p', ctrlOrMeta: true },
  rotateTool: { key: 'r' },
  linkTool: { key: 'l' },
  linkNetsTool: { key: 'l', shift: true },
  magnetTool: { key: 'm' },
  magnetVertexTool: { key: 'm', shift: true },
  magnetEdgeTool: { key: 'm', ctrlOrMeta: true },
  magnetEqualTool: { key: 'm', ctrlOrMeta: true, shift: true },
  magnetAutoTool: { key: 'm', shift: true, alt: true },
  reverseLastMagnet: { trigger: 'mouse', mouseButton: 0, clickCount: 2 },
  bucketTool: { key: 'b' },
  bucketFaceTool: { key: 'b', shift: true },
  lassoTool: { key: 'l', ctrlOrMeta: true },
  reflectTool: { key: 'r', ctrlOrMeta: true },
  scissorsTool: { key: 'c' },
  distanceTool: { key: 'd' },
  edgeAngleTool: { key: 'a' },
  vertexAngleTool: { key: 'a', shift: true },
  faceAngleTool: { key: 'a', ctrlOrMeta: true },
  netGroupsView: { key: 'l', alt: true },
  sideCountView: { key: 'b', alt: true },
  hingeView: { key: 'h', alt: true },
  toggle3D: { key: 'Enter', shift: true },
  fullScreen: { key: 'F11' }
};

export const SHORTCUT_LABELS: Record<ShortcutAction, TextKey> = {
  cancel: 'Select Mode / Cancel',
  undo: 'Undo',
  redo: 'Redo',
  copy: 'Copy Selection',
  cut: 'Cut Selection',
  open: 'Open JSON',
  importMesh: 'Import Mesh',
  rearrangeNets: 'Rearrange Nets',
  save: 'Save',
  saveAs: 'Save As',
  exportMesh: 'Export Mesh',
  deleteSelection: 'Delete Selection',
  print: 'Print / Export',
  rotateTool: 'Rotate Tool',
  linkTool: 'Link Tool',
  linkNetsTool: 'Link Tool: Nets Stay Separate in 2D',
  magnetTool: 'Magnet Tool',
  magnetVertexTool: 'Magnet Tool: Hinges + Vertices',
  magnetEdgeTool: 'Magnet Tool: Hinges + Edges',
  magnetEqualTool: 'Magnet Tool: Equal Hinge Angles',
  magnetAutoTool: 'Magnet Tool: Fold The Whole Net',
  reverseLastMagnet: 'Reverse Last Magnet Fold',
  bucketTool: 'Bucket Tool',
  bucketFaceTool: 'Bucket Tool: One Face',
  lassoTool: 'Lasso Tool',
  reflectTool: 'Reflect Tool',
  scissorsTool: 'Scissors: Cut A Hinge',
  distanceTool: 'Measure Distance',
  edgeAngleTool: 'Measure Angle: 2 Edges',
  vertexAngleTool: 'Measure Angle: 3 or 4 Vertices',
  faceAngleTool: 'Measure Angle: 2 Faces',
  netGroupsView: 'Color Linked Nets',
  sideCountView: 'Color by Number of Sides',
  hingeView: 'Show All Hinges',
  toggle3D: 'Toggle 3D View',
  fullScreen: 'Full Screen Without The Title Bar'
};

/** Every action of the list above, in the order of the Settings menu. */
export const SHORTCUT_ACTIONS = Object.keys(SHORTCUT_LABELS) as ShortcutAction[];

/** Keys that always do the same thing. */
export const FIXED_SHORTCUTS: [TextKey, string][] = [
  ['Triangle, Square, ... 9-gon', '3 - 9'],
  ['Rotate Tool: Turn Net', '← / →'],
  ['Magnet Tool: Confirm Selection', 'Enter'],
  ['All Hinges of a Kind', 'Ctrl + Double Click'],
  ['Equal Hinge Angles: All Hinges of a Kind', 'Ctrl + Click'],
  ['Magnet Tool: Other Shape', '← / →']
];

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift']);

export function normalizeShortcutKey(key: string): string {
  if (key.length === 1) return key.toLowerCase();
  return key;
}

export function isMouseShortcut(shortcut: ShortcutDefinition): boolean {
  return shortcut.trigger === 'mouse' || typeof shortcut.mouseButton === 'number';
}

export function shortcutToId(shortcut: ShortcutDefinition): string {
  if (isMouseShortcut(shortcut)) {
    return [
      shortcut.ctrlOrMeta ? 'mod' : '',
      shortcut.shift ? 'shift' : '',
      shortcut.alt ? 'alt' : '',
      shortcut.clickCount === 2 ? 'double' : 'single',
      `mouse${shortcut.mouseButton ?? 0}`
    ].filter(Boolean).join('+');
  }

  return [
    shortcut.ctrlOrMeta ? 'mod' : '',
    shortcut.shift ? 'shift' : '',
    shortcut.alt ? 'alt' : '',
    normalizeShortcutKey(shortcut.key || '')
  ].filter(Boolean).join('+');
}

export function formatShortcut(shortcut: ShortcutDefinition): string {
  const parts: string[] = [];
  if (shortcut.ctrlOrMeta) parts.push('Ctrl');
  if (shortcut.shift) parts.push('Shift');
  if (shortcut.alt) parts.push('Alt');

  if (isMouseShortcut(shortcut)) {
    const mouseButtonLabel = shortcut.mouseButton === 1 ? 'Middle' : shortcut.mouseButton === 2 ? 'Right' : 'Left';
    parts.push(t(`${shortcut.clickCount === 2 ? 'Double ' : ''}${mouseButtonLabel} Click`));
    return parts.join(' + ');
  }

  let keyLabel = normalizeShortcutKey(shortcut.key || '');
  if (keyLabel.length === 1) keyLabel = keyLabel.toUpperCase();
  if (keyLabel) parts.push(keyLabel);
  return parts.join(' + ');
}

export function matchesShortcut(event: KeyboardEvent, shortcut: ShortcutDefinition): boolean {
  if (isMouseShortcut(shortcut) || !shortcut.key) return false;
  const usesModifier = event.ctrlKey || event.metaKey;
  if (!!shortcut.ctrlOrMeta !== usesModifier) return false;
  if (!!shortcut.shift !== event.shiftKey) return false;
  if (!!shortcut.alt !== event.altKey) return false;
  return normalizeShortcutKey(event.key) === normalizeShortcutKey(shortcut.key);
}

export function shortcutFromKeyboardEvent(event: KeyboardEvent): ShortcutDefinition | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  return {
    trigger: 'keyboard',
    key: normalizeShortcutKey(event.key),
    ctrlOrMeta: event.ctrlKey || event.metaKey || undefined,
    shift: event.shiftKey || undefined,
    alt: event.altKey || undefined
  };
}

export function shortcutFromMouseEvent(
  event: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  clickCount: 1 | 2
): ShortcutDefinition | null {
  if (event.button !== 0 && event.button !== 1 && event.button !== 2) return null;
  return {
    trigger: 'mouse',
    mouseButton: event.button,
    clickCount,
    ctrlOrMeta: event.ctrlKey || event.metaKey || undefined,
    shift: event.shiftKey || undefined,
    alt: event.altKey || undefined
  };
}
