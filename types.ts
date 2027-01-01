
export type Language = 'en' | 'sl';

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export type ShapeType = 'triangle' | 'square' | 'pentagon' | 'hexagon' | 'rhombus' | string;

/** A number for the exact export: Mathematica input such as "Sqrt[2]/3", or an ordinary number when no formula is known. */
export type ExactNumber = string | number;

/** Which exact polygon a face is. Built-in shapes are recognized by their type and do not need it. */
export interface ExactShape {
  kind: 'triangle' | 'kite' | 'trapezoid' | 'parallelogram' | 'house' | 'given-triangle';
  args?: ExactNumber[];
  given?: [string, ExactNumber][]; // the three values that define a triangle
  sides?: number[]; // and the sides that follow from them
}

export interface FaceDefinition {
  type: ShapeType;
  vertices: Point2D[]; // Local coordinates centered at (0,0)
  color: string;
  exact?: ExactShape;
}

// A face placed in the 2D net
export interface PlacedFace {
  id: string;
  def: FaceDefinition;
  // Transformation in the 2D Net coordinate system
  transform: {
    x: number;
    y: number;
    rotation: number; // radians
  };
  // Tree structure for folding
  parentId: string | null;
  parentEdgeIndex: number | null;
  myEdgeIndex: number | null; // The edge of this face that connects to parent
}

export interface Connection {
  id: string;
  faceAId: string;
  edgeAIndex: number;
  faceBId: string;
  edgeBIndex: number;
  foldAngle: number; // degrees
  exactAngle?: { value: number; text: string }; // the typed formula for foldAngle; it counts only while foldAngle equals value
  separate?: boolean; // Joins two nets only in 3D; in 2D and in print they stay apart
}

export interface PolyNet {
  faces: Record<string, PlacedFace>;
  connections: Connection[];
}

export interface Face3D {
  faceId: string;
  vertices: Point3D[];
  normal: Point3D;
  center: Point3D;
  transformMatrix: number[]; // 4x4 flattened
}

export interface ClipboardItem {
  faces: PlacedFace[];
  connections: Connection[];
  timestamp: number;
}

export interface MagnetEdge {
  faceId: string;
  edgeIndex: number;
}

/** An edge that the views show as picked, in its own colour if it has one. */
export type MarkedEdge = MagnetEdge & { color?: string };

export interface MagnetVertex {
  faceId: string;
  vertexIndex: number;
}

export type MarkedVertex = MagnetVertex & { color?: string };

export type ToolName = 'select' | 'link' | 'linkNets' | 'rotate' | 'flip' | 'lasso' | 'magnet' | 'bucket' | 'bucketFace' | 'measure' | 'scissors';

/** What the measuring tool measures: between two vertices, two edges, three or four vertices, or two faces. */
export type MeasureKind = 'distance' | 'edgeAngle' | 'vertexAngle' | 'faceAngle';

/** The same place in 3D often lies at several places of the flat net. A pick made in 3D then has options until the right one is clicked in 2D. */
export type MeasurePick = (MagnetVertex | MagnetEdge | { faceId: string }) & { isFrom3D?: boolean; options?: MeasurePick[]; color?: string };

export type MagnetMode = 'regular' | 'vertex' | 'edge' | 'equal' | 'auto';

/** Two edges or two vertices that a magnet brings together. */
export type MagnetPair = [MagnetEdge, MagnetEdge] | [MagnetVertex, MagnetVertex];

/** What mathematica/ExactNet.wl says about an exported file, or why there is none. */
export interface ExactExportReport {
  error?: string;
  file?: string; // full path
  vertices?: number;
  polygons?: number;
  /** Vertices written as decimals, because no formula was found. */
  approximate?: number;
  /** Fold angles in degrees that nothing determines exactly. */
  looseAngles?: number[];
  inexactFaces?: number;
}

declare global {
  interface Window {
    // Provided by electron/preload.cjs in the desktop app and by web/platform.ts on the website
    polylab: {
      toggleFullScreen: () => Promise<void>;
      /** `dark` gives white texts and buttons on it. */
      setTitleBar: (style: { color: string; dark: boolean }) => Promise<void>;
      /** Opens the print dialog for a page made by utils/printPage.ts. */
      printPage: (job: { html: string; widthMm: number; heightMm: number }) => Promise<void>;
      /** Missing on the website, because Mathematica runs on the computer. */
      mathematica?: {
        /** null when no file was chosen. */
        exportExact: (job: { input: unknown; defaultName: string; title: string }) => Promise<ExactExportReport | null>;
        cancelExport: () => Promise<void>;
        onExportProgress: (listener: (text: string) => void) => () => void;
        /** Returns what went wrong, or null. */
        openNotebook: (texts: { title: string; instruction: string }) => Promise<string | null>;
        closeNotebook: () => Promise<void>;
        onExpression: (listener: (result: { text?: string; value?: number; error?: string }) => void) => () => void;
      };
    };
  }
}
