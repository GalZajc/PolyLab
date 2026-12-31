// The settings outside the shortcuts and colors, with their defaults and limits.
import { Language } from '../types';

export interface OtherSettings {
  language: Language;
  showMagnetGuides: boolean;
  marksLikeHinges: boolean; // with one click of the magnet for equal angles; Ctrl+click does the opposite
  allowsTouchingNets: boolean; // when nets are glued by hand
  searchAllowsTouchingNets: boolean; // the switch in the window of the search
  backgroundClickExitsTool: boolean;
  hideRegularPolygonButtons: boolean;
  hide3DButton: boolean;
  hideEscapeButton: boolean;
  framedButtons: boolean;
  /** Marks in 2D and 3D, at the zoom of an empty canvas, where an ordinary edge is 60 long. They stay as large on the screen at any zoom. Other states of a mark, such as hovering, keep their proportion to these. */
  edgeMarkWidth2D: number;
  vertexMarkRadius2D: number;
  edgeMarkRadius: number;
  vertexMarkRadius: number;
  /** Of all other edges, in pixels. */
  edgeWidth2D: number;
  edgeWidth3D: number;
  marksThroughFaces: boolean;
  pivotInCentroid: boolean;
}

export const DEFAULT_OTHER_SETTINGS: OtherSettings = {
  language: 'en',
  showMagnetGuides: true,
  marksLikeHinges: true,
  allowsTouchingNets: false,
  searchAllowsTouchingNets: false,
  backgroundClickExitsTool: false,
  hideRegularPolygonButtons: false,
  hide3DButton: false,
  hideEscapeButton: false,
  framedButtons: false,
  edgeMarkWidth2D: 4,
  vertexMarkRadius2D: 5.6,
  edgeMarkRadius: 1.5,
  vertexMarkRadius: 5,
  edgeWidth2D: 1,
  edgeWidth3D: 1,
  marksThroughFaces: false,
  pivotInCentroid: false
};

export const EDGE_MARK_2D_RANGE = { min: 1, max: 10, step: 0.2 };
export const VERTEX_MARK_2D_RANGE = { min: 1, max: 12, step: 0.2 };
export const EDGE_MARK_RANGE = { min: 0.5, max: 3, step: 0.1 };
export const VERTEX_MARK_RANGE = { min: 1, max: 10, step: 0.25 };

export const EDGE_WIDTH_RANGE = { min: 0.25, max: 4, step: 0.25 };

const limit = (value: number, { min, max }: { min: number; max: number }) => Math.max(min, Math.min(max, value));

/** Stored settings, with the default for everything that is missing or has the wrong type. */
export function sanitizeOtherSettings(value: unknown): OtherSettings {
  const stored = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const settings = Object.fromEntries(Object.entries(DEFAULT_OTHER_SETTINGS).map(([key, standard]) => (
    [key, typeof stored[key] === typeof standard ? stored[key] : standard]
  ))) as unknown as OtherSettings;
  return {
    ...settings,
    language: settings.language === 'sl' ? 'sl' : 'en',
    edgeMarkWidth2D: limit(settings.edgeMarkWidth2D, EDGE_MARK_2D_RANGE),
    vertexMarkRadius2D: limit(settings.vertexMarkRadius2D, VERTEX_MARK_2D_RANGE),
    edgeMarkRadius: limit(settings.edgeMarkRadius, EDGE_MARK_RANGE),
    vertexMarkRadius: limit(settings.vertexMarkRadius, VERTEX_MARK_RANGE),
    edgeWidth2D: limit(settings.edgeWidth2D, EDGE_WIDTH_RANGE),
    edgeWidth3D: limit(settings.edgeWidth3D, EDGE_WIDTH_RANGE)
  };
}
