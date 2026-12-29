// The settings outside the shortcuts and colors, with their defaults and limits.
import { Language } from '../types';

export interface OtherSettings {
  language: Language;
  showMagnetGuides: boolean;
  backgroundClickExitsTool: boolean;
  hideRegularPolygonButtons: boolean;
  hide3DButton: boolean;
  /** Radii of the marks in 3D, where an ordinary edge is 60 long. */
  edgeMarkRadius: number;
  vertexMarkRadius: number;
  marksThroughFaces: boolean;
  pivotInCentroid: boolean;
}

export const DEFAULT_OTHER_SETTINGS: OtherSettings = {
  language: 'en',
  showMagnetGuides: true,
  backgroundClickExitsTool: false,
  hideRegularPolygonButtons: false,
  hide3DButton: false,
  edgeMarkRadius: 1.5,
  vertexMarkRadius: 5,
  marksThroughFaces: false,
  pivotInCentroid: false
};

export const EDGE_MARK_RANGE = { min: 0.5, max: 3, step: 0.1 }; // at most the radius in which an edge can be clicked
export const VERTEX_MARK_RANGE = { min: 1, max: 10, step: 0.25 };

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
    edgeMarkRadius: limit(settings.edgeMarkRadius, EDGE_MARK_RANGE),
    vertexMarkRadius: limit(settings.vertexMarkRadius, VERTEX_MARK_RANGE)
  };
}
