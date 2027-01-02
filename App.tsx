
import React, { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { PolyNet, PlacedFace, ShapeType, Connection, Point2D, MagnetEdge, MagnetMode, MagnetVertex, MarkedEdge, MarkedVertex, MeasureKind, MeasurePick, ToolName } from './types';
import { Toolbar } from './components/Toolbar';
import { Canvas2D } from './components/Canvas2D';
import { Viewer3D } from './components/Viewer3D';
import { MathInput } from './components/MathInput';
import { CopyAngleButton } from './components/CopyAngleButton';
import { CalculatorPopup } from './components/CalculatorPopup';
import { PrintModal } from './components/PrintModal';
import { ColorPickerPopup } from './components/ColorPickerPopup';
import { ExportMeshModal, MeshExportOptions } from './components/ExportMeshModal';
import { ImportMeshModal } from './components/ImportMeshModal';
import { UnfoldDialog } from './components/UnfoldDialog';
import { MessageDialog } from './components/MessageDialog';
import { RingFoldPanel } from './components/RingFoldPanel';
import { 
  vecAdd, getConnectedComponent, getPlanarComponent, getAllComponents, getConnectionForFaceEdge, getAlignTransform, mirrorLinkedNets, 
  compute3DLayout, parseCustomShape, solveMagnetFold, solveMagnetFoldByHingesAndVertices, solveMagnetFoldByHingesAndEdges, edgesHaveMatchingLength, areFaceDefinitionsEquivalent,
  getRegularMagnetGuidePreview, getVertexMagnetGuidePreview, getEdgeMagnetGuidePreview, getSingleHingeMagnetGuidePreview, MagnetGuidePreview3D
} from './utils/math';
import { EqualAnglePicks, EqualAnglePreview, NO_EQUAL_ANGLE_PICKS, confirmHinges, getEqualAnglePreview, getHingesOfSameKind, toggleHinge, toggleKind, togglePairPick } from './utils/equalAngles';
import { EqualAnglePopup } from './components/EqualAnglePopup';
import { MeasurePanel } from './components/MeasurePanel';
import { PICKS_NEEDED, addPick, resolvePicks } from './utils/measure';
import { sanitizeOtherSettings, OtherSettings } from './utils/settings';
import { applyUiColor } from './utils/uiColors';
import { count, setLanguage, t } from './utils/i18n';
import { DEFAULT_SHORTCUTS, SHORTCUT_LABELS, ShortcutAction, ShortcutDefinition, formatShortcut, matchesShortcut, shortcutToId } from './utils/shortcuts';
import { buildMeshExportData } from './utils/meshExport';
import { createExactNetInput } from './utils/exactNet';
import { isMeshFile } from './utils/meshFiles';
import { createSourceFromNet, getBounds, moveFaces, NetSource } from './utils/meshToNet';
import { distinctColors, HINGE_COLOR } from './utils/colors';
import { getEdgesAtOneVertex, getEdgesToMeet, getHingeEdges } from './utils/magnetOptions';
import { askForCuts, CutQuestion, getRings, isTorn, toggleCut } from './utils/cuts';
import { getRingFold, RingFold } from './utils/ringFold';
import { getHinges, getRingMagnetPreview } from './utils/ringMagnet';
import type { ClosedShapes } from './utils/autoFold';
import { loadTutorialState } from './utils/tutorialState';
import { Cuboid, Calculator, LoaderCircle } from 'lucide-react';

const Tutorial = lazy(() => import('./components/Tutorial')); // its steps are loaded only when it is shown

// Helper type for History
interface HistoryItem {
  net: PolyNet;
  selFaces: Set<string>;
  selConns: Set<string>;
}

type ThemeMode = 'light' | 'dark' | 'custom';
type ThemeSettings = {
  ui: ThemeMode;
  canvas2d: ThemeMode;
  view3d: ThemeMode;
  printPaper: ThemeMode;
};
type CustomThemeColors = {
  ui: string;
  canvas2d: string;
  view3d: string;
  printPaper: string;
};

interface MagnetSolveRequest {
  mode: MagnetMode;
  hingeEdges: MagnetEdge[]; // two, or one that turns alone
  targetVertices?: [MagnetVertex, MagnetVertex];
  targetEdges?: [MagnetEdge, MagnetEdge];
}

/** Angles given for hinges in rings of faces, in degrees. They belong to one state of the net. */
interface RingDraft {
  net: PolyNet;
  angles: Map<string, { angle: number; exact: string | null }>;
}

interface RingResult {
  fold: RingFold;
  shapes: number[][]; // angles of all its hinges; none if nothing fits the given ones
  index: number;
  shown?: number[]; // stays while nothing fits
  isPicked: boolean; // another shape than the nearest one was asked for
  status: 'searching' | 'done' | 'impossible';
}

/** A turning circle in the middle of a view while something is being computed. Short searches end before it shows. */
const BusySign = ({ uiTheme }: { uiTheme: string }) => (
  <div className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
    <div role="status" className="menu-panel busy-sign rounded-full border border-gray-200 bg-white p-3 text-blue-600 shadow-lg"><LoaderCircle size={44} className="animate-spin" /></div>
  </div>
);

interface LastMagnetAction {
  baseNet: PolyNet;
  primaryUpdates: { connId: string; delta: number }[];
  alternateUpdates?: { connId: string; delta: number }[];
  /** All shapes a magnet found that applies the first one at once, and the net with the one that is applied. */
  shapes?: { net: PolyNet; candidates: EqualAnglePreview['candidates']; index: number };
}

interface PivotRequest {
  faceId: string;
  nonce: number;
}

/** Asks the views to show the given faces completely. */
interface FitRequest {
  faceIds: string[];
  nonce: number;
}

interface MagnetPreviewState {
  request: MagnetSolveRequest;
  preview: MagnetGuidePreview3D;
  validationError?: string | null;
}

const TWO_PI = Math.PI * 2;
const REGULAR_POLYGON_EPSILON = 1e-3;
const IMPORT_GAP = 120; // between the existing nets and imported ones
const SETTINGS_STORAGE_KEY = 'polylab-settings-v1';
const RING_SHAPES_DELAY = 300; // ms after the last change of an angle, before all other shapes are looked for
const RING_FIRST_TIME = 60;    // ms, for finding a shape before anything is drawn
const RING_SLICE_TIME = 25;    // ms, for searching on without holding up the window
const NO_PICK_STEPS = { undo: [], redo: [] };
const CHOSEN_HINGE_COLOR = '#dc2626';
const MIN_PANE = 0.1; // least part of the window for 2D and for 3D

const mod = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor;

const normalizeAngle = (angle: number) => {
  const normalized = mod(angle + Math.PI, TWO_PI) - Math.PI;
  return normalized <= -Math.PI ? normalized + TWO_PI : normalized;
};

const getEdgeAlignmentTargets = (face: PlacedFace) => {
  const vertices = face.def.vertices;
  return vertices.map((vertex, index) => {
    const nextVertex = vertices[(index + 1) % vertices.length];
    return -Math.atan2(nextVertex.y - vertex.y, nextVertex.x - vertex.x);
  });
};

const isRegularPolygonFace = (face: PlacedFace) => {
  const vertices = face.def.vertices;
  if (vertices.length < 3) return false;

  const edgeAngles = vertices.map((vertex, index) => {
    const nextVertex = vertices[(index + 1) % vertices.length];
    return Math.atan2(nextVertex.y - vertex.y, nextVertex.x - vertex.x);
  });

  const edgeLengths = vertices.map((vertex, index) => {
    const nextVertex = vertices[(index + 1) % vertices.length];
    return Math.hypot(nextVertex.x - vertex.x, nextVertex.y - vertex.y);
  });

  const referenceLength = edgeLengths[0];
  if (referenceLength <= 0) return false;

  const referenceTurn = mod(edgeAngles[1] - edgeAngles[0], TWO_PI);
  return edgeLengths.every(length => Math.abs(length - referenceLength) <= REGULAR_POLYGON_EPSILON) &&
    edgeAngles.every((angle, index) => {
      const nextAngle = edgeAngles[(index + 1) % edgeAngles.length];
      return Math.abs(mod(nextAngle - angle, TWO_PI) - referenceTurn) <= REGULAR_POLYGON_EPSILON;
    });
};

const getNextEdgeAlignedDelta = (face: PlacedFace, direction: 1 | -1) => {
  const targets = getEdgeAlignmentTargets(face);
  if (targets.length === 0) return null;

  let currentIndex = 0;
  let currentDistance = Infinity;
  targets.forEach((target, index) => {
    const distance = Math.abs(normalizeAngle(target - face.transform.rotation));
    if (distance < currentDistance) {
      currentDistance = distance;
      currentIndex = index;
    }
  });

  const nextIndex = mod(currentIndex + direction, targets.length);
  let delta = normalizeAngle(targets[nextIndex] - face.transform.rotation);

  if (direction > 0 && delta > 0) delta -= TWO_PI;
  if (direction < 0 && delta < 0) delta += TWO_PI;

  return delta;
};

const loadStoredSettings = (): Partial<{
  show3D: boolean;
  shortcuts: Record<ShortcutAction, ShortcutDefinition>;
  themes: ThemeSettings;
  customThemeColors: CustomThemeColors;
  magnetMode: MagnetMode;
  otherSettings: OtherSettings;
  version: number;
}> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed ? parsed : {};
  } catch {
    return {};
  }
};

const storedSettings = loadStoredSettings();
const defaultThemes: ThemeSettings = {
  ui: 'light',
  canvas2d: 'light',
  view3d: 'dark',
  printPaper: 'light'
};
const defaultCustomThemeColors: CustomThemeColors = {
  ui: '#1e293b',
  canvas2d: '#000000',
  view3d: '#000000',
  printPaper: '#ffffff'
};
const ADVANCED_MAGNET_MODES: MagnetMode[] = ['vertex', 'edge', 'equal', 'auto'];
const HINGE_GROUP_COLORS = ['#0ea5e9', '#d946ef', '#65a30d', '#8b5cf6', '#0d9488', '#a16207'];
const MEETING_COLOR = '#ef4444';
const MEASURE_ACTIONS: [ShortcutAction, MeasureKind][] = [
  ['distanceTool', 'distance'],
  ['edgeAngleTool', 'edgeAngle'],
  ['vertexAngleTool', 'vertexAngle'],
  ['faceAngleTool', 'faceAngle']
];

// The expression the angle was typed with, or its number.
const getAngleExpression = (conn?: Connection) =>
  conn?.exactAngle?.value === conn?.foldAngle && conn?.exactAngle && !/^\(?-?[\d/]+\)?$/.test(conn.exactAngle.text)
    ? conn.exactAngle.text
    : String(conn?.foldAngle ?? 0);

// Raised when a default shortcut changes, so that settings stored with the old default get the new one.
const SETTINGS_VERSION = 3;
const OLD_SHORTCUTS: { version: number; action: ShortcutAction; id: string }[] = [
  { version: 2, action: 'linkNetsTool', id: shortcutToId({ key: 'l', ctrlOrMeta: true, shift: true }) },
  { version: 3, action: 'scissorsTool', id: shortcutToId({ key: 'x' }) }
];

const updateStoredShortcuts = (shortcuts: Record<ShortcutAction, ShortcutDefinition>, version: number = 1) => {
  const updated = { ...shortcuts };
  OLD_SHORTCUTS.forEach(({ version: changedIn, action, id }) => {
    const newId = shortcutToId(DEFAULT_SHORTCUTS[action]);
    const isTaken = Object.values(updated).some(shortcut => shortcutToId(shortcut) === newId);
    if (version < changedIn && !isTaken && shortcutToId(updated[action]) === id) updated[action] = DEFAULT_SHORTCUTS[action];
  });
  return updated;
};

const sanitizeShortcuts = (value: unknown): Record<ShortcutAction, ShortcutDefinition> => {
  const merged = { ...DEFAULT_SHORTCUTS };
  if (!value || typeof value !== 'object') return merged;
  (Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]).forEach(action => {
    const candidate = (value as Record<string, ShortcutDefinition | undefined>)[action];
    if (!candidate) return;
    if (candidate.trigger === 'mouse' || typeof candidate.mouseButton === 'number') {
      if (candidate.mouseButton !== 0 && candidate.mouseButton !== 1 && candidate.mouseButton !== 2) return;
      merged[action] = {
        trigger: 'mouse',
        mouseButton: candidate.mouseButton,
        clickCount: candidate.clickCount === 2 ? 2 : 1,
        ctrlOrMeta: candidate.ctrlOrMeta || undefined,
        shift: candidate.shift || undefined,
        alt: candidate.alt || undefined
      };
      return;
    }
    if (typeof candidate.key !== 'string') return;
    merged[action] = {
      trigger: 'keyboard',
      key: candidate.key,
      ctrlOrMeta: candidate.ctrlOrMeta || undefined,
      shift: candidate.shift || undefined,
      alt: candidate.alt || undefined
    };
  });
  return merged;
};

const sanitizeThemes = (value: unknown): ThemeSettings => {
  const merged = { ...defaultThemes };
  if (!value || typeof value !== 'object') return merged;
  (Object.keys(defaultThemes) as (keyof ThemeSettings)[]).forEach(key => {
    const candidate = (value as Record<string, ThemeMode | undefined>)[key];
    if (candidate === 'light' || candidate === 'dark' || candidate === 'custom') {
      merged[key] = candidate;
    }
  });
  return merged;
};

const sanitizeCustomThemeColors = (value: unknown): CustomThemeColors => {
  const merged = { ...defaultCustomThemeColors };
  if (!value || typeof value !== 'object') return merged;
  (Object.keys(defaultCustomThemeColors) as (keyof CustomThemeColors)[]).forEach(key => {
    const candidate = (value as Record<string, string | undefined>)[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      merged[key] = candidate;
    }
  });
  return merged;
};

const App: React.FC = () => {
  // State
  const [net, setNet] = useState<PolyNet>({ faces: {}, connections: [] });
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  
  // Multi-selection state for connections
  const [selectedConnIds, setSelectedConnIds] = useState<Set<string>>(new Set());
  const [selectedFaceIds, setSelectedFaceIds] = useState<Set<string>>(new Set());
  
  // Magnet Tool State
  const [selectedMagnetEdges, setSelectedMagnetEdges] = useState<MagnetEdge[]>([]);
  const [selectedMagnetVertices, setSelectedMagnetVertices] = useState<MagnetVertex[]>([]);
  const [selectedMagnetTargetEdges, setSelectedMagnetTargetEdges] = useState<MagnetEdge[]>([]);
  const [magnetMode, setMagnetMode] = useState<MagnetMode>(() => ADVANCED_MAGNET_MODES.find(mode => mode === storedSettings.magnetMode) ?? 'regular');
  const [magnetHingesConfirmed, setMagnetHingesConfirmed] = useState(false); // Enter was pressed after choosing the hinges
  const [equalAnglePicks, setEqualAnglePicksOnly] = useState<EqualAnglePicks>(NO_EQUAL_ANGLE_PICKS);
  const [pickSteps, setPickSteps] = useState<{ undo: EqualAnglePicks[]; redo: EqualAnglePicks[] }>(NO_PICK_STEPS); // for Ctrl+Z and Ctrl+Y while marking
  const [equalAngleTarget, setEqualAngleTarget] = useState<'edge' | 'vertex'>('vertex'); // what is picked to meet
  const [equalAngleProblem, setEqualAngleProblem] = useState<string | null>(null); // why the pairs picked so far give no shape
  const [netToFold, setNetToFold] = useState<string | null>(null); // a face of the net that the automatic magnet is folding
  const [seeksOtherShapes, setSeeksOtherShapes] = useState(false); // after the first one is folded
  const otherShapesWorkerRef = useRef<Worker | null>(null);
  const [lastMagnetAction, setLastMagnetAction] = useState<LastMagnetAction | null>(null);
  
  const [activeShape, setActiveShape] = useState<ShapeType | null>(null);
  const [activeTemplate, setActiveTemplate] = useState<{ faces: PlacedFace[], connections: Connection[] } | null>(null);
  
  // Tools
  const [activeTool, setActiveTool] = useState<ToolName>('select');
  const isLinking = activeTool === 'link' || activeTool === 'linkNets';
  const [linkSource, setLinkSource] = useState<MagnetEdge | null>(null); // the edge picked first, in 2D or in 3D
  const [bucketTargetFaceId, setBucketTargetFaceId] = useState<string | null>(null);
  const isBucket = activeTool === 'bucket' || activeTool === 'bucketFace';
  const [measureKind, setMeasureKind] = useState<MeasureKind>('distance');
  const [allMeasurePicks, setMeasurePicks] = useState<MeasurePick[]>([]);
  const measurePicks = useMemo(() => resolvePicks(net, allMeasurePicks), [allMeasurePicks, net]);
  const [faceColorOverrides, setFaceColorOverrides] = useState<Record<string, string>>({});
  const [useEdgeAlignedRotation, setUseEdgeAlignedRotation] = useState(false);
  
  const [show3D, setShow3D] = useState(() => storedSettings.show3D ?? false);
  const [shortcuts, setShortcuts] = useState<Record<ShortcutAction, ShortcutDefinition>>(() => updateStoredShortcuts(sanitizeShortcuts(storedSettings.shortcuts), storedSettings.version));
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [themes, setThemes] = useState<ThemeSettings>(() => sanitizeThemes(storedSettings.themes));
  const [customThemeColors, setCustomThemeColors] = useState<CustomThemeColors>(() => sanitizeCustomThemeColors(storedSettings.customThemeColors));
  const uiTheme = themes.ui === 'light' ? 'light' : 'dark'; // menus in a custom color are the dark ones with other variables
  const [otherSettings, setOtherSettings] = useState<OtherSettings>(() => sanitizeOtherSettings(storedSettings.otherSettings));
  const { language } = otherSettings;
  setLanguage(language); // before anything below is drawn
  const [selectedMagnetPreviewIndex, setSelectedMagnetPreviewIndex] = useState(0);
  
  // Modals
  const [showCalculator, setShowCalculator] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [showExportMeshModal, setShowExportMeshModal] = useState(false);
  const [message, setMessage] = useState<string | null>(null); // a warning that waits to be closed
  const [importFiles, setImportFiles] = useState<File[] | null>(null); // null = the import dialog is closed
  const saveFileHandleRef = useRef<any | null>(null);
  const bucketPreviewNetRef = useRef<PolyNet | null>(null);
  const loadFileInputRef = useRef<HTMLInputElement | null>(null);

  const [showTutorial, setShowTutorial] = useState(() => !loadTutorialState().isHidden);
  const [isCanvasCovered, setIsCanvasCovered] = useState(false); // by a step of the tutorial that is to be solved in 3D
  const beforeTutorialRef = useRef<{ net: PolyNet; history: HistoryItem[]; historyIndex: number; file: any; colors: Record<string, string>; show3D: boolean } | null>(null);

  // Persistent 3D Root
  const [active3DNetRoot, setActive3DNetRoot] = useState<string | null>(null);
  const [pivotRequest, setPivotRequest] = useState<PivotRequest | null>(null);
  const [rearrangement, setRearrangement] = useState<{ net: PolyNet; source: NetSource } | null>(null); // open while the net stays the same
  const [fitRequest, setFitRequest] = useState<FitRequest | null>(null);
  const [colorView, setColorView] = useState<'nets' | 'sides' | null>(null); // colors shown instead of the real ones
  const [showsHinges, setShowsHinges] = useState(false); // all hinges blink, whatever tool is used
  const [askedCuts, setAskedCuts] = useState<CutQuestion | null>(null);
  // Hinges in rings of faces fold together: the angles of the selected ones are given, the others follow.
  const [ringDraft, setRingDraft] = useState<RingDraft>({ net, angles: new Map() });
  const [ringResult, setRingResult] = useState<RingResult | null>(null);
  const [asksToFoldRing, setAsksToFoldRing] = useState(false); // although some angles are still free
  const cutQuestion = askedCuts?.net === net ? askedCuts : null; // anything else that changes the net ends the question
  const showNetGroups = colorView === 'nets';
  const groupColorIndexRef = useRef(new Map<string, number>());

  // View Layout
  const [splitRatio, setSplitRatio] = useState(0.5);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasPaneRef = useRef<HTMLDivElement>(null);
  const isSplitMovingRef = useRef(false);

  // Shared Hover State
  const [hoveredFaceId, setHoveredFaceId] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<{ faceId: string, edgeIndex: number } | null>(null);
  const shortcutTitles = useMemo(() => {
    return Object.fromEntries(
      (Object.entries(shortcuts) as [ShortcutAction, ShortcutDefinition][])
        .map(([action, shortcut]) => [action, formatShortcut(shortcut)])
    ) as Record<ShortcutAction, string>;
  }, [language, shortcuts]);

  const clearMagnetSelection = useCallback(() => {
    setSelectedMagnetEdges([]);
    setSelectedMagnetVertices([]);
    setSelectedMagnetTargetEdges([]);
    setMagnetHingesConfirmed(false);
    setEqualAnglePicksOnly(NO_EQUAL_ANGLE_PICKS);
    setPickSteps(NO_PICK_STEPS);
    setEqualAngleProblem(null);
  }, []);
  const setEqualAnglePicks = useCallback((picks: EqualAnglePicks, isSameStep = false) => {
    if (picks === equalAnglePicks) return;
    setEqualAnglePicksOnly(picks);
    if (isSameStep) return;
    setPickSteps(({ undo: steps }) => ({ undo: [...steps, equalAnglePicks], redo: [] }));
  }, [equalAnglePicks]);

  const requestPivotFace = useCallback((faceId: string) => {
    if (!net.faces[faceId]) return;
    setActive3DNetRoot(faceId);
    setPivotRequest(prev => ({ faceId, nonce: (prev?.nonce || 0) + 1 }));
  }, [net.faces]);

  const focus3DNetOnFace = useCallback((faceId: string | null | undefined, candidateNet: PolyNet = net) => {
    if (!faceId || !candidateNet.faces[faceId]) return;
    const currentRootId =
      (active3DNetRoot && candidateNet.faces[active3DNetRoot] ? active3DNetRoot : null) ||
      Object.keys(candidateNet.faces)[0] ||
      null;
    if (!currentRootId || !candidateNet.faces[currentRootId]) {
      setActive3DNetRoot(faceId);
      return;
    }
    if (getConnectedComponent(candidateNet, currentRootId).has(faceId)) {
      return;
    }
    setActive3DNetRoot(faceId);
  }, [active3DNetRoot, net]);

  // --- Split View Logic ---
  // While the line is dragged, only the pane changes its width. The app draws itself again when the line is let go.
  const handleSplitDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const { left, width } = containerRef.current!.getBoundingClientRect();
    const ratio = Math.max(MIN_PANE, Math.min(1 - MIN_PANE, (e.clientX - left) / width));
    isSplitMovingRef.current = true;
    containerRef.current!.style.setProperty('--view3d-width', `${(1 - MIN_PANE) * width}px`);
    canvasPaneRef.current!.style.width = `${ratio * 100}%`;
  };

  const stopSplitMove = () => {
    isSplitMovingRef.current = false;
    containerRef.current?.style.removeProperty('--view3d-width');
  };
  useEffect(() => stopSplitMove, [show3D]); // the 3D view can be hidden during the drag

  const handleSplitEnd = () => {
    stopSplitMove();
    setSplitRatio(parseFloat(canvasPaneRef.current!.style.width) / 100);
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({
        version: SETTINGS_VERSION,
        show3D,
        shortcuts,
        themes,
        customThemeColors,
        magnetMode,
        otherSettings
      }));
    } catch {
      // Ignore persistence failures and keep the in-memory settings usable.
    }
  }, [customThemeColors, magnetMode, otherSettings, shortcuts, show3D, themes]);

  React.useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    applyUiColor(themes.ui === 'custom' ? customThemeColors.ui : null);
    document.body.style.backgroundColor = uiTheme === 'dark' ? 'var(--ui-panel)' : '#ffffff';
    document.body.style.colorScheme = uiTheme === 'dark' ? 'var(--ui-scheme)' : 'light';
    // The title bar continues the toolbar.
    const variables = window.getComputedStyle(document.documentElement);
    void window.polylab.setTitleBar(uiTheme === 'dark'
      ? { color: variables.getPropertyValue('--ui-subtle').trim(), dark: variables.getPropertyValue('--ui-scheme').trim() === 'dark' }
      : { color: '#f3f4f6', dark: false });
  }, [customThemeColors.ui, themes.ui, uiTheme]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (activeTool !== 'magnet') {
      clearMagnetSelection();
    }
  }, [activeTool, clearMagnetSelection]);

  // --- History Management (Enhanced for Selection) ---

  const pushHistory = useCallback((newNet: PolyNet, newSelFaces?: Set<string>, newSelConns?: Set<string>) => {
    const facesToSave = newSelFaces || selectedFaceIds;
    const connsToSave = newSelConns || selectedConnIds;
    
    const newItem: HistoryItem = {
      net: newNet,
      selFaces: new Set(facesToSave),
      selConns: new Set(connsToSave)
    };

    const newHistory = history.slice(0, historyIndex + 1);
    newHistory.push(newItem);
    if (newHistory.length > 30) newHistory.shift(); // Increased history limit
    
    setHistory(newHistory);
    setHistoryIndex(newHistory.length - 1);
    
    // Update current state
    setNet(newNet);
    if (newSelFaces) setSelectedFaceIds(newSelFaces);
    if (newSelConns) setSelectedConnIds(newSelConns);
  }, [history, historyIndex, selectedFaceIds, selectedConnIds]);

  /** Puts another net in place of the last step, so that one undo takes both back. */
  const replaceHistory = useCallback((newNet: PolyNet) => {
    setHistory(prev => prev.map((item, index) => (index === historyIndex ? { ...item, net: newNet } : item)));
    setNet(newNet);
  }, [historyIndex]);

  // Initial History
  useEffect(() => {
    if (history.length === 0) {
       const initial: HistoryItem = { 
         net: { faces: {}, connections: [] }, 
         selFaces: new Set(), 
         selConns: new Set() 
       };
       setHistory([initial]);
       setHistoryIndex(0);
    }
  }, []);

  /** Takes back or repeats a mark of the magnet for equal angles. */
  const stepPicks = (from: 'undo' | 'redo', to: 'undo' | 'redo') => {
    const picks = pickSteps[from][pickSteps[from].length - 1];
    if (!picks) return false;
    setEqualAnglePicksOnly(picks);
    setPickSteps({ [from]: pickSteps[from].slice(0, -1), [to]: [...pickSteps[to], equalAnglePicks] } as typeof pickSteps);
    setEqualAngleProblem(null);
    return true;
  };

  const undo = () => {
    if (stepPicks('undo', 'redo')) return;
    if (historyIndex > 0) {
      const prevItem = history[historyIndex - 1];
      setHistoryIndex(prev => prev - 1);
      setNet(prevItem.net);
      setSelectedFaceIds(prevItem.selFaces);
      setSelectedConnIds(prevItem.selConns);
    }
  };

  const redo = () => {
    if (stepPicks('redo', 'undo')) return;
    if (historyIndex < history.length - 1) {
      const nextItem = history[historyIndex + 1];
      setHistoryIndex(prev => prev + 1);
      setNet(nextItem.net);
      setSelectedFaceIds(nextItem.selFaces);
      setSelectedConnIds(nextItem.selConns);
    }
  };

  // --- Selection Handlers (With History) ---

  const handleSelectConnection = (id: string | null, multi: boolean) => {
     setLastMagnetAction(null);
     let newSet: Set<string>;
     const fold = id !== null && activeTool === 'select' ? getRingFold(net, id) : null;
     if (fold) {
        // Without Ctrl too, because several of them are needed.
        const isGoingOn = selectedConnIds.size > 0 && [...selectedConnIds].every(other => fold.hinges.includes(other));
        const chosen = isGoingOn ? [...selectedConnIds] : [];
        if (!chosen.includes(id!) && !fold.getChoices(chosen).isOpen(id!)) {
          setMessage(fold.getChoices([]).isOpen(id!)
            ? t('This angle already follows from the chosen ones. Remove one of them to choose it.')
            : t('This hinge cannot turn, because the faces around it hold it in place. Cut a hinge with the scissors ({shortcut}).', { shortcut: formatShortcut(shortcuts.scissorsTool) }));
          return;
        }
        newSet = new Set(chosen.includes(id!) ? chosen.filter(other => other !== id) : [...chosen, id!]);
        setRingDraft(prev => ({ net, angles: new Map(isGoingOn && prev.net === net ? [...prev.angles].filter(([other]) => other !== id) : []) }));
     } else if (id === null) { 
        if (!multi) newSet = new Set(); 
        else newSet = new Set(selectedConnIds);
     } else {
        newSet = new Set(multi ? selectedConnIds : []);
        if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
     }
     
     // Calculate new face set (if not multi, faces are cleared)
     const newFaceSet = !multi || fold ? new Set<string>() : selectedFaceIds;

     if (id) {
       const connection = net.connections.find(conn => conn.id === id);
       if (connection) {
         focus3DNetOnFace(connection.faceAId);
       }
     }

     // Push to history explicitly to allow "Undo Selection"
     pushHistory(net, newFaceSet, newSet);
  };

  /** All hinges of the same kind, except those in rings of faces, which cannot turn alone. */
  const handleSelectHingesOfKind = (id: string) => {
    const conn = net.connections.find(other => other.id === id);
    const rings = getRings(net);
    if (!conn || rings.has(id)) return;
    const ids = getHingesOfSameKind(net, { faceId: conn.faceAId, edgeIndex: conn.edgeAIndex })
      .map(({ faceId, edgeIndex }) => getConnectionForFaceEdge(net, faceId, edgeIndex)!.id)
      .filter(other => !rings.has(other));
    pushHistory(net, selectedFaceIds, new Set([...selectedConnIds, ...ids]));
  };

  const handleSelectionChange = (ids: Set<string>) => {
     setLastMagnetAction(null);
     const firstFaceId = Array.from(ids)[0];
     if (firstFaceId) {
       focus3DNetOnFace(firstFaceId);
     }
     // Implicitly clears connections if not careful, but usually we keep them unless exclusive
     // In this app, clicking faces usually clears connection selection
     const newConnSet = new Set<string>(); // Clear connections when selecting faces
     pushHistory(net, ids, newConnSet);
  };

  const handleSelectFaceNormally = useCallback((faceId: string, multi: boolean, forceSelectTool: boolean = false) => {
    setLastMagnetAction(null);
    if (forceSelectTool) {
      setActiveTool('select');
      clearMagnetSelection();
      setBucketTargetFaceId(null);
    }

    if (multi) {
      const newSet = new Set(selectedFaceIds);
      if (newSet.has(faceId)) newSet.delete(faceId);
      else newSet.add(faceId);
      pushHistory(net, newSet, new Set());
      return;
    }

    pushHistory(net, new Set([faceId]), new Set());
  }, [clearMagnetSelection, net, pushHistory, selectedFaceIds]);

  useEffect(() => {
    if (activeTool !== 'measure') setMeasurePicks([]);
  }, [activeTool]);

  const pickForMeasuring = useCallback((pick: MeasurePick) => {
    focus3DNetOnFace(pick.faceId);
    setMeasurePicks(addPick(net, measureKind, measurePicks, pick));
  }, [focus3DNetOnFace, measureKind, measurePicks, net]);

  const handle3DFaceSelection = useCallback((faceId: string, multi: boolean) => {
    if (activeTool === 'measure') {
      if (measureKind === 'faceAngle') pickForMeasuring({ faceId });
      else if (otherSettings.backgroundClickExitsTool) handleSelectFaceNormally(faceId, multi, true);
      return;
    }

    if (isBucket) {
      setBucketTargetFaceId(faceId);
      return;
    }

    if (activeTool === 'magnet' && magnetMode === 'auto') {
      setNetToFold(faceId);
      return;
    }

    if (activeTool === 'flip') {
      pushHistory(mirrorLinkedNets(net, selectedFaceIds.size > 0 ? selectedFaceIds : new Set([faceId])));
      return;
    }

    if (activeTool === 'rotate') {
      pushHistory(net, new Set([faceId]), new Set());
      return;
    }

    // Missing an edge does not end the tool, unless a click elsewhere is set to do that.
    if ((isLinking || activeTool === 'scissors' || (activeTool === 'magnet' && magnetMode === 'equal')) && (linkSource || !otherSettings.backgroundClickExitsTool)) return;

    if (isLinking || activeTool === 'scissors' || activeTool === 'lasso' || activeTool === 'magnet') {
      handleSelectFaceNormally(faceId, multi, true);
      return;
    }

    if (activeTool === 'select') {
      handleSelectFaceNormally(faceId, multi);
    }
  }, [activeTool, handleSelectFaceNormally, isBucket, measureKind, pickForMeasuring, isLinking, linkSource, magnetMode, net, otherSettings.backgroundClickExitsTool, pushHistory, selectedFaceIds]);

  const handle3DBackgroundClick = useCallback(() => {
    if (!otherSettings.backgroundClickExitsTool) {
      if ((activeTool === 'select' || activeTool === 'rotate') && (selectedFaceIds.size > 0 || selectedConnIds.size > 0)) {
        pushHistory(net, new Set(), new Set());
      }
      return;
    }
    if (activeTool === 'measure' || (activeTool === 'magnet' && magnetMode !== 'regular')) {
      setActiveTool('select');
      clearMagnetSelection();
      return;
    }
    if ((activeTool === 'select' || activeTool === 'rotate') && (selectedFaceIds.size > 0 || selectedConnIds.size > 0)) {
      pushHistory(net, new Set(), new Set());
    }
  }, [activeTool, clearMagnetSelection, magnetMode, net, otherSettings.backgroundClickExitsTool, pushHistory, selectedConnIds.size, selectedFaceIds.size]);

  // --- Actions ---

  const handleImportShape = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
          const r = new FileReader();
          r.onload = (ev) => {
             const text = ev.target?.result as string;
             const verts = parseCustomShape(text);
             if (verts) {
                 // Set as active template with a single face
                 const face: PlacedFace = {
                     id: 'custom',
                     def: { type: 'custom', vertices: verts, color: '#d946ef' }, // Fuchsia color for custom
                     transform: { x: 0, y: 0, rotation: 0 },
                     parentId: null, parentEdgeIndex: null, myEdgeIndex: null
                 };
                 setActiveTemplate({ faces: [face], connections: [] });
                 setActiveShape(null);
                 setActiveTool('select');
                 // Reset input
                 e.target.value = '';
             } else {
                 setMessage(t('Could not parse valid vertices from file. Format: X Y per line.'));
             }
          };
          r.readAsText(file);
      }
  };

  /** Joins two nets that lie at their places in `apart`. Where they touch along more edges, it first asks which are cut. */
  const glueNets = (apart: PolyNet, joint: Connection) => {
    const question = askForCuts(net, apart, joint);
    if (question) {
      setAskedCuts(question);
      setNet(question.net);
    } else {
      pushHistory({ ...apart, connections: [...apart.connections, joint] });
    }
  };

  const changeCut = (index: number) => {
    if (!cutQuestion) return;
    const question = toggleCut(cutQuestion, index);
    setAskedCuts(question);
    setNet(question.net);
  };

  const finishCuts = (isConfirmed: boolean) => {
    if (!cutQuestion) return;
    setAskedCuts(null);
    if (isConfirmed) pushHistory(cutQuestion.net);
    else setNet(cutQuestion.before);
  };

  /** Fold angles that would tear the net apart are refused with a message. */
  const refusesFold = (folded: PolyNet) => {
    if (!isTorn(folded)) return false;
    setMessage(t('The net would tear at this angle, because the hinge is in a ring of faces without a cut. Cut one of its edges with the scissors ({shortcut}).', { shortcut: formatShortcut(shortcuts.scissorsTool) }));
    return true;
  };

  const handleAddFaces = (faces: PlacedFace[], conns: Connection[], joint: Connection | null) => {
    const newFaces = { ...net.faces };
    faces.forEach(f => newFaces[f.id] = f);
    const newConns = [...net.connections, ...conns];
    if (faces[0]) {
      setActive3DNetRoot(faces[0].id);
    }
    const placed = { ...net, faces: newFaces, connections: newConns };
    if (joint) glueNets(placed, joint);
    else pushHistory(placed);
  };

  const activateShapePlacement = useCallback((shape: ShapeType) => {
    setActiveShape(shape);
    setActiveTemplate(null);
    setSelectedFaceIds(new Set());
    setSelectedConnIds(new Set());
    setActiveTool('select');
  }, []);

  const activateTool = useCallback((tool: ToolName) => {
    setLastMagnetAction(null);
    setActiveTool(tool);
    if (tool !== 'select') setActiveShape(null);
    if (tool !== 'magnet') clearMagnetSelection();
    if (tool !== 'bucket' && tool !== 'bucketFace') setBucketTargetFaceId(null);
  }, [clearMagnetSelection]);

  const activateMeasureTool = useCallback((kind: MeasureKind) => {
    activateTool('measure');
    setMeasureKind(kind);
    setMeasurePicks([]);
  }, [activateTool]);

  const activateMagnetTool = useCallback((mode: MagnetMode) => {
    setMagnetMode(mode);
    setLastMagnetAction(null);
    setActiveTool('magnet');
    setActiveShape(null);
    setBucketTargetFaceId(null);
    clearMagnetSelection();
    // A net that is selected already needs no click.
    const [faceId] = selectedFaceIds;
    if (mode === 'auto' && faceId) setNetToFold(faceId);
  }, [clearMagnetSelection, selectedFaceIds]);

  const handleThemeChange = useCallback((key: 'ui' | 'canvas2d' | 'view3d' | 'printPaper', value: ThemeMode) => {
    setThemes(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleCustomThemeColorChange = useCallback((key: keyof CustomThemeColors, value: string) => {
    setCustomThemeColors(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleOtherSettingChange = useCallback(<K extends keyof OtherSettings>(key: K, value: OtherSettings[K]) => {
    setOtherSettings(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleEscapeAction = useCallback(() => {
    const hasSelection = selectedFaceIds.size > 0 || selectedConnIds.size > 0;
    setLastMagnetAction(null);
    setNetToFold(null);
    setActiveShape(null);
    setActiveTemplate(null);
    clearMagnetSelection();
    setBucketTargetFaceId(null);
    setShowCalculator(false);
    setShowPrintModal(false);
    setShowExportMeshModal(false);
    setImportFiles(null);
    setRearrangement(null);
    setActiveTool('select');
    if (hasSelection) {
      pushHistory(net, new Set(), new Set());
      return;
    }
    setSelectedFaceIds(new Set());
    setSelectedConnIds(new Set());
  }, [clearMagnetSelection, net, pushHistory, selectedConnIds, selectedFaceIds]);

  const selectFaceDefinition = useCallback((definition: PlacedFace['def']) => {
    const face: PlacedFace = {
      id: 'custom-template',
      def: definition,
      transform: { x: 0, y: 0, rotation: 0 },
      parentId: null,
      parentEdgeIndex: null,
      myEdgeIndex: null
    };
    setActiveTemplate({ faces: [face], connections: [] });
    setActiveShape(null);
    setSelectedFaceIds(new Set());
    setSelectedConnIds(new Set());
    setActiveTool('select');
  }, []);

  const downloadNetJson = useCallback((filename: string = 'poly_net.json') => {
    const blob = new Blob([JSON.stringify(net, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }, [net]);

  const downloadTextFile = useCallback((filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }, []);

  const saveTextFile = useCallback(async (filename: string, content: string, mimeType: string) => {
    const picker = (window as any).showSaveFilePicker;
    if (!picker) {
      downloadTextFile(filename, content, mimeType);
      return;
    }

    try {
      const handle = await picker({
        suggestedName: filename,
        types: [
          {
            description: t('CSV File'),
            accept: { [mimeType]: ['.csv'] }
          }
        ]
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
    } catch (error: any) {
      if (error?.name !== 'AbortError') {
        console.error(error);
        downloadTextFile(filename, content, mimeType);
      }
    }
  }, [downloadTextFile]);

  const saveNetJson = useCallback(async (saveAs: boolean = false) => {
    const picker = (window as any).showSaveFilePicker;
    if (!picker) {
      downloadNetJson();
      return;
    }

    try {
      let handle = saveAs ? null : saveFileHandleRef.current;
      if (!handle) {
        handle = await picker({
          suggestedName: 'poly_net.json',
          types: [
            {
              description: 'PolyLab JSON',
              accept: { 'application/json': ['.json'] }
            }
          ]
        });
        saveFileHandleRef.current = handle;
      }

      const writable = await handle.createWritable();
      await writable.write(JSON.stringify(net, null, 2));
      await writable.close();
    } catch (error: any) {
      if (error?.name !== 'AbortError') {
        console.error(error);
        downloadNetJson();
      }
    }
  }, [downloadNetJson, net]);

  const getMeshExportData = useCallback((options: MeshExportOptions) => (
    buildMeshExportData(net, Array.from(selectedFaceIds), options)
  ), [net, selectedFaceIds]);

  const exportMeshVerticesCsv = useCallback((options: MeshExportOptions) => {
    const data = getMeshExportData(options);
    void saveTextFile('mesh_vertices.csv', data.verticesCsv, 'text/csv');
  }, [getMeshExportData, saveTextFile]);

  const exportMeshIndicesCsv = useCallback((options: MeshExportOptions) => {
    const data = getMeshExportData(options);
    void saveTextFile('mesh_indices.csv', data.indicesCsv, 'text/csv');
  }, [getMeshExportData, saveTextFile]);

  // The app only describes the net. Mathematica finds the exact numbers and writes the file.
  const exportExactMesh = useCallback(async (options: MeshExportOptions) => {
    if (Object.keys(net.faces).length === 0) return { error: t('There is nothing to export yet.') };
    return window.polylab.mathematica!.exportExact({
      input: createExactNetInput(net, Array.from(selectedFaceIds), options),
      defaultName: `poly_net_${options.exportMode}.mx`,
      title: t('Export Exact Coordinates')
    });
  }, [net, selectedFaceIds]);

  /** Takes hinges out. The nets stay where they are, so a cut remains between them. */
  const cutHinges = (ids: Set<string>): PolyNet => {
    const faces = { ...net.faces };
    const connections = net.connections.filter(({ id, faceAId, faceBId }) => {
      if (!ids.has(id)) return true;
      const child = faces[faceBId]?.parentId === faceAId ? faceBId : faces[faceAId]?.parentId === faceBId ? faceAId : null;
      if (child) faces[child] = { ...faces[child], parentId: null, parentEdgeIndex: null, myEdgeIndex: null };
      return false;
    });
    return { faces, connections };
  };

  const handleScissors = (id: string) => {
    const conn = net.connections.find(other => other.id === id);
    if (!conn) return;
    setLastMagnetAction(null);
    setActive3DNetRoot(conn.faceAId);
    pushHistory(cutHinges(new Set([id])), selectedFaceIds, new Set([...selectedConnIds].filter(other => other !== id)));
  };

  const handleDelete = () => {
    setLastMagnetAction(null);
    if (selectedFaceIds.size === 0 && selectedConnIds.size === 0) return;
    let { faces: newFaces, connections: newConns } = cutHinges(selectedConnIds);

    // Delete Faces
    if (selectedFaceIds.size > 0) {
      selectedFaceIds.forEach(fid => {
        delete newFaces[fid];
        newConns = newConns.filter(c => c.faceAId !== fid && c.faceBId !== fid);
        Object.values(newFaces).forEach((f: PlacedFace) => {
          if (f.parentId === fid) {
            newFaces[f.id] = { ...f, parentId: null, parentEdgeIndex: null, myEdgeIndex: null };
          }
        });
      });
      // Clear tools that might hold references to deleted faces
      setActiveTool('select'); 
      clearMagnetSelection();
    }
    
    pushHistory({ faces: newFaces, connections: newConns }, new Set(), new Set());
  };

  const handleCopy = () => {
    setLastMagnetAction(null);
    if (selectedFaceIds.size === 0) return;
    const copiedFaces: PlacedFace[] = [];
    let minX = Infinity, minY = Infinity;
    
    selectedFaceIds.forEach(fid => {
      const f = net.faces[fid];
      if (f) {
        copiedFaces.push(f);
        minX = Math.min(minX, f.transform.x);
        minY = Math.min(minY, f.transform.y);
      }
    });

    const normalizedFaces = copiedFaces.map(f => ({
      ...f,
      transform: { ...f.transform, x: f.transform.x - minX, y: f.transform.y - minY }
    }));
    
    const copiedConnections = net.connections.filter(c => 
        selectedFaceIds.has(c.faceAId) && selectedFaceIds.has(c.faceBId)
    );

    setActiveTemplate({ faces: normalizedFaces, connections: copiedConnections });
    setActiveShape(null);
    pushHistory(net, new Set(), selectedConnIds); // Clear face selection after copy? Or keep it. Keeping it is better.
    setActiveTool('select');
  };

  const handleCut = () => {
    setLastMagnetAction(null);
    if (selectedFaceIds.size > 0) {
      handleCopy();
    }
    handleDelete();
  };

  const handleShortcutChange = useCallback((action: ShortcutAction, shortcut: ShortcutDefinition) => {
    const shortcutId = shortcutToId(shortcut);
    const duplicate = (Object.entries(shortcuts) as [ShortcutAction, ShortcutDefinition][])
      .find(([otherAction, otherShortcut]) => otherAction !== action && shortcutToId(otherShortcut) === shortcutId);

    if (duplicate) {
      setShortcutError(t('{shortcut} is already assigned to {action}.', { shortcut: formatShortcut(shortcut), action: t(SHORTCUT_LABELS[duplicate[0]]) }));
      return false;
    }

    setShortcutError(null);
    setShortcuts(prev => ({ ...prev, [action]: shortcut }));
    return true;
  }, [shortcuts]);

  const handleToggle3D = useCallback(() => {
    setShow3D(prev => !prev);
  }, []);

  const handleMoveFaces = (ids: string[], delta: Point2D) => {
    setLastMagnetAction(null);
    if (ids[0]) {
      focus3DNetOnFace(ids[0]);
    }
    const newFaces = { ...net.faces };
    const idsToMove = new Set<string>();
    ids.forEach(id => {
       getPlanarComponent(net, id).forEach(componentId => idsToMove.add(componentId));
    });

    idsToMove.forEach(id => {
       if (newFaces[id]) {
         const pos = vecAdd(newFaces[id].transform, delta);
         newFaces[id] = { ...newFaces[id], transform: { ...pos, rotation: newFaces[id].transform.rotation } };
       }
    });
    setNet({ ...net, faces: newFaces }); 
  };

  const handleRotateFaces = (ids: string[], angle: number, commit: boolean = true) => {
     if (commit) setLastMagnetAction(null);
     if (ids[0]) {
       focus3DNetOnFace(ids[0]);
     }
     const newFaces = { ...net.faces };
     let cx = 0, cy = 0, count = 0;
     ids.forEach(id => { if (newFaces[id]) { cx += newFaces[id].transform.x; cy += newFaces[id].transform.y; count++; } });
     if (count === 0) return;
     cx /= count; cy /= count;
     const c = Math.cos(angle); const s = Math.sin(angle);

     ids.forEach(id => {
       const f = newFaces[id];
       const dx = f.transform.x - cx; const dy = f.transform.y - cy;
       newFaces[id] = { ...f, transform: { x: dx * c - dy * s + cx, y: dx * s + dy * c + cy, rotation: f.transform.rotation + angle } };
     });
     const nextNet = { ...net, faces: newFaces };
     commit ? pushHistory(nextNet) : setNet(nextNet);
  };

  // Called by Slider/Input
  const handleRotateAbs = (valDeg: number) => {
      if (selectedFaceIds.size === 0) return;
      
      // Rotate the whole net
      const allIds = new Set<string>();
      selectedFaceIds.forEach(id => {
          const comp = getPlanarComponent(net, id);
          comp.forEach(cid => allIds.add(cid));
      });
      const ids = Array.from(allIds);
      
      // Determine delta based on the primary selected face (root)
      const rootId = Array.from(selectedFaceIds)[0];
      const root = net.faces[rootId];
      if (!root) return;

      const currentRot = root.transform.rotation;
      const targetRot = valDeg * Math.PI / 180;
      const delta = targetRot - currentRot;
      
      handleRotateFaces(ids, delta, false);
  };

  const handleCommitRotation = () => pushHistory(net);

  // A typed expression is kept beside its value for the exact export.
  const withFoldAngle = (value: number, exact: string | null): PolyNet => {
    // A number copied from another hinge brings the formula of that hinge along.
    const source = exact ? undefined : net.connections.find(c => (
      c.exactAngle && c.exactAngle.value === c.foldAngle && Math.abs(c.foldAngle) === Math.abs(value)
    ));
    const text = source ? (source.foldAngle === value ? source.exactAngle!.text : `-(${source.exactAngle!.text})`) : exact;
    return {
      ...net,
      connections: net.connections.map(c =>
        selectedConnIds.has(c.id) ? { ...c, foldAngle: value, exactAngle: text ? { value, text } : undefined } : c
      )
    };
  };

  const handleFoldChange = (val: number, exact: string | null = null) => {
    setLastMagnetAction(null);
    if (selectedConnIds.size === 0) return;
    const folded = withFoldAngle(val, exact);
    if (!refusesFold(folded)) setNet(folded);
  };

  /** Several edges can have different angles. The shown one, of the first edge, is then given to all of them. */
  const handleFoldConfirm = () => {
    const shown = displayedConnection;
    if (!shown || net.connections.every(conn => !selectedConnIds.has(conn.id) || conn.foldAngle === shown.foldAngle)) return;
    setLastMagnetAction(null);
    const folded = { ...net, connections: net.connections.map(conn => (selectedConnIds.has(conn.id) ? { ...conn, foldAngle: shown.foldAngle, exactAngle: shown.exactAngle } : conn)) };
    if (!refusesFold(folded)) setNet(folded);
  };

  const handleFoldCommit = () => pushHistory(net);

  const ringFold = useMemo(() => {
    if (activeTool !== 'select' || cutQuestion || selectedConnIds.size === 0) return null;
    const chosen = [...selectedConnIds];
    const fold = getRingFold(net, chosen[0]);
    return fold && chosen.every(id => fold.hinges.includes(id)) ? fold : null;
  }, [activeTool, cutQuestion, net, selectedConnIds]);

  const ringChosen = useMemo(() => (ringFold ? [...selectedConnIds].flatMap(id => {
    const conn = net.connections.find(other => other.id === id);
    if (!conn) return [];
    const given = ringDraft.net === net ? ringDraft.angles.get(id) : undefined;
    return [{ id, angle: conn.foldAngle || 0, exact: conn.exactAngle?.text ?? null, ...given }];
  }) : []), [net, ringDraft, ringFold, selectedConnIds]);
  const ringAnglesLeft = useMemo(() => ringFold?.getChoices(ringChosen.map(({ id }) => id)).left ?? 0, [ringChosen, ringFold]);

  const ringResultRef = useRef<RingResult | null>(null);
  useEffect(() => {
    if (!ringFold) {
      ringResultRef.current = null;
      setRingResult(null);
      return;
    }
    const angles = new Map(ringChosen.map(({ id, angle }) => [id, angle]));
    const search = ringFold.search(angles, ringResultRef.current?.fold === ringFold ? ringResultRef.current.shown : undefined);
    let shapes: number[][] = [];
    let status: RingResult['status'] = 'searching';
    const show = () => {
      const last = ringResultRef.current?.fold === ringFold ? ringResultRef.current : null;
      const getDistance = (shape: number[]) => shape.reduce((sum, angle, k) => sum + (angle - last!.shown![k]) ** 2, 0);
      // Another shape that was picked stays when its angles change a little.
      const index = last?.isPicked && last.shown && shapes.length > 0
        ? shapes.reduce((best, shape, k) => (getDistance(shape) < getDistance(shapes[best]) ? k : best), 0)
        : 0;
      ringResultRef.current = { fold: ringFold, shapes, index, shown: shapes[index] ?? last?.shown, isPicked: !!last?.isPicked, status };
      setRingResult(ringResultRef.current);
    };
    /** Searches for some time, or until there is a first shape. Returns whether there is something new to show. */
    const run = (time: number) => {
      const until = performance.now() + time;
      const hadNone = shapes.length === 0;
      let hasNews = false;
      do {
        const { done, value } = search.next();
        if (value) [shapes, hasNews] = [value, true];
        if (done) status = shapes.length === 0 && ringFold.isImpossible(angles) ? 'impossible' : 'done';
      } while (status === 'searching' && !(hadNone && hasNews) && performance.now() < until);
      return status !== 'searching' || hasNews;
    };
    run(RING_FIRST_TIME);
    show();
    let timer = 0;
    const goOn = () => {
      if (status !== 'searching') return;
      timer = window.setTimeout(() => {
        const hadNone = shapes.length === 0;
        if (run(RING_SLICE_TIME)) show();
        if (hadNone && shapes.length > 0) timer = window.setTimeout(goOn, RING_SHAPES_DELAY);
        else goOn();
      }, 0);
    };
    if (shapes.length > 0) timer = window.setTimeout(goOn, RING_SHAPES_DELAY);
    else goOn();
    return () => window.clearTimeout(timer);
  }, [ringChosen, ringFold]);

  const showOtherRingShape = (step: 1 | -1) => {
    const last = ringResultRef.current;
    if (!last || last.shapes.length < 2) return;
    const index = (last.index + step + last.shapes.length) % last.shapes.length;
    ringResultRef.current = { ...last, index, shown: last.shapes[index], isPicked: true };
    setRingResult(ringResultRef.current);
  };

  /** The net with the angles chosen so far, shown in 3D until it is confirmed. */
  const ringPreview = useMemo<PolyNet | null>(() => {
    if (!ringFold || ringResult?.fold !== ringFold || !ringResult.shown) return null;
    const { shown } = ringResult;
    const chosen = new Map(ringChosen.map(hinge => [hinge.id, hinge]));
    const indexOf = new Map(ringFold.hinges.map((id, index) => [id, index]));
    return {
      ...net,
      connections: net.connections.map(conn => {
        const index = indexOf.get(conn.id);
        if (index === undefined) return conn;
        const exact = chosen.get(conn.id)?.exact;
        const foldAngle = shown[index];
        if (!chosen.has(conn.id) && Math.abs(foldAngle - (conn.foldAngle || 0)) < 1e-9) return conn;
        return { ...conn, foldAngle, exactAngle: exact && chosen.get(conn.id)!.angle === foldAngle ? { value: foldAngle, text: exact } : undefined };
      })
    };
  }, [net, ringChosen, ringFold, ringResult]);

  const confirmRingFold = (isSure: boolean) => {
    setAsksToFoldRing(false);
    if (!ringPreview || !ringResult?.shapes.length) return;
    if (ringAnglesLeft > 0 && !isSure) {
      setAsksToFoldRing(true);
      return;
    }
    if (refusesFold(ringPreview)) return;
    setLastMagnetAction(null);
    pushHistory(ringPreview, selectedFaceIds, new Set());
  };

  const pointAtHinge = (id: string | null) => {
    const conn = id && net.connections.find(other => other.id === id);
    setHoveredEdge(conn ? { faceId: conn.faceAId, edgeIndex: conn.edgeAIndex } : null);
  };
  
  useEffect(() => {
    if (!isLinking) setLinkSource(null);
  }, [isLinking]);

  const handlePickLinkEdge = (edge: MagnetEdge | null, in3D: boolean = false) => {
    // In 3D both sides of a link are one edge, so one click glues them in 2D.
    const linked = in3D && edge && activeTool === 'link' && !linkSource ? getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex) : null;
    if (linked?.separate) {
      handleLinkEdges(linked.faceAId, linked.edgeAIndex, linked.faceBId, linked.edgeBIndex);
      return;
    }
    if (edge && linkSource && linkSource.faceId !== edge.faceId && net.faces[linkSource.faceId]) {
      // An edge that does not fit leaves the first one picked.
      if (handleLinkEdges(linkSource.faceId, linkSource.edgeIndex, edge.faceId, edge.edgeIndex)) setLinkSource(null);
      return;
    }
    setLinkSource(linkSource ? null : edge);
  };

  const handleLinkEdges = (faceAId: string, edgeAIdx: number, faceBId: string, edgeBIdx: number): boolean => {
     setLastMagnetAction(null);
     if (!net.faces[faceAId] || !net.faces[faceBId]) return false;
     if (!edgesHaveMatchingLength(net.faces[faceAId].def.vertices, edgeAIdx, net.faces[faceBId].def.vertices, edgeBIdx)) {
       setMessage(t('Only equal-length edges can glue together.'));
       return false;
     }
     // Two nets that already are one body in 3D can only be glued in 2D along the edge that links them.
     const linked = getConnectionForFaceEdge(net, faceAId, edgeAIdx);
     const gluesLink = activeTool === 'link' && !!linked?.separate && linked === getConnectionForFaceEdge(net, faceBId, edgeBIdx);
     if (!gluesLink && getConnectedComponent(net, faceAId).has(faceBId)) { setMessage(t('Already connected!')); return false; }
     if (activeTool === 'linkNets') {
       setActive3DNetRoot(faceAId);
       pushHistory({ ...net, connections: [...net.connections, {
         id: Math.random().toString(36).substr(2,9),
         faceAId: faceBId, edgeAIndex: edgeBIdx,
         faceBId: faceAId, edgeBIndex: edgeAIdx, foldAngle: 0, separate: true
       }] });
       return true;
     }
     const sourceComp = getPlanarComponent(net, faceAId);
     const sourceFace = net.faces[faceAId];
     const targetFace = net.faces[faceBId];
     const transform = getAlignTransform(sourceFace, edgeAIdx, targetFace, edgeBIdx);
     const dRot = transform.rotation - sourceFace.transform.rotation;
     const newFaces = { ...net.faces };
     const pivot = { x: sourceFace.transform.x, y: sourceFace.transform.y };
     const c = Math.cos(dRot); const s = Math.sin(dRot);
     const transX = transform.x - pivot.x; const transY = transform.y - pivot.y;

     sourceComp.forEach(fid => {
        const f = newFaces[fid];
        const rx = f.transform.x - pivot.x; const ry = f.transform.y - pivot.y;
        newFaces[fid] = { ...f, transform: { x: rx * c - ry * s + pivot.x + transX, y: rx * s + ry * c + pivot.y + transY, rotation: f.transform.rotation + dRot } };
     });

     const newConn: Connection = {
        id: Math.random().toString(36).substr(2,9),
        faceAId: faceBId, edgeAIndex: edgeBIdx,
        faceBId: faceAId, edgeBIndex: edgeAIdx, ...(gluesLink ? { foldAngle: linked!.foldAngle, exactAngle: linked!.exactAngle } : { foldAngle: 0 })
     };
     newFaces[faceAId] = { ...newFaces[faceAId], parentId: faceBId, parentEdgeIndex: edgeBIdx, myEdgeIndex: edgeAIdx };
     setActive3DNetRoot(faceAId);
     glueNets({ faces: newFaces, connections: net.connections.filter(conn => !gluesLink || conn !== linked) }, newConn);
     return true;
  };
  
  const handleFlipSelection = (ids: Set<string>) => {
     setLastMagnetAction(null);
     const firstFaceId = Array.from(ids)[0];
     if (firstFaceId) {
       focus3DNetOnFace(firstFaceId);
     }
     if (ids.size > 0) {
        pushHistory(mirrorLinkedNets(net, ids));
     }
  };

  // Live while the color menu is being dragged; one gesture becomes one undo step in commitBucketColor.
  const previewBucketColor = useCallback((color: string) => {
    if (!bucketTargetFaceId || !net.faces[bucketTargetFaceId]) return;
    setLastMagnetAction(null);

    const targetDefinition = net.faces[bucketTargetFaceId].def;
    const updatedFaces: Record<string, PlacedFace> = {};

    Object.values(net.faces).forEach(face => {
      updatedFaces[face.id] = (activeTool === 'bucketFace' ? face.id === bucketTargetFaceId : areFaceDefinitionsEquivalent(face.def, targetDefinition))
        ? { ...face, def: { ...face.def, color } }
        : face;
    });

    const updatedNet = { ...net, faces: updatedFaces };
    bucketPreviewNetRef.current = updatedNet;
    if (activeTool === 'bucket') setFaceColorOverrides(prev => ({ ...prev, [targetDefinition.type]: color })); // new faces of this kind get it too
    setNet(updatedNet);
  }, [activeTool, bucketTargetFaceId, net]);

  const commitBucketColor = useCallback(() => {
    const previewNet = bucketPreviewNetRef.current;
    bucketPreviewNetRef.current = null;
    if (previewNet) pushHistory(previewNet, selectedFaceIds, selectedConnIds);
  }, [pushHistory, selectedConnIds, selectedFaceIds]);

  const selectedRootId = useMemo(() => selectedFaceIds.size > 0 ? Array.from(selectedFaceIds)[0] : undefined, [selectedFaceIds]);
  const isHingeEdge = useCallback((edge: MagnetEdge) => !!getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex), [net]);

  const get3DRootId = useCallback((candidateNet: PolyNet = net) => {
    if (active3DNetRoot && candidateNet.faces[active3DNetRoot]) return active3DNetRoot;
    const firstFaceId = Object.keys(candidateNet.faces)[0];
    return firstFaceId;
  }, [active3DNetRoot, net]);

  const getConnectedComponentExcludingConnections = useCallback((candidateNet: PolyNet, startFaceId: string, removedConnIds: Set<string>) => {
    const visited = new Set<string>();
    const queue = [startFaceId];
    visited.add(startFaceId);

    while (queue.length > 0) {
      const currentFaceId = queue.shift()!;
      candidateNet.connections.forEach(connection => {
        if (removedConnIds.has(connection.id)) return;
        if (connection.faceAId !== currentFaceId && connection.faceBId !== currentFaceId) return;
        const neighborFaceId = connection.faceAId === currentFaceId ? connection.faceBId : connection.faceAId;
        if (!candidateNet.faces[neighborFaceId] || visited.has(neighborFaceId)) return;
        visited.add(neighborFaceId);
        queue.push(neighborFaceId);
      });
    }

    return visited;
  }, []);

  const getAllComponentsExcludingConnections = useCallback((candidateNet: PolyNet, removedConnIds: Set<string>) => {
    const remainingFaceIds = new Set(Object.keys(candidateNet.faces));
    const components: Set<string>[] = [];

    while (remainingFaceIds.size > 0) {
      const nextFaceId = remainingFaceIds.values().next().value as string | undefined;
      if (!nextFaceId) break;
      const component = getConnectedComponentExcludingConnections(candidateNet, nextFaceId, removedConnIds);
      component.forEach(faceId => remainingFaceIds.delete(faceId));
      components.push(component);
    }

    return components;
  }, [getConnectedComponentExcludingConnections]);

  const normalizeMagnetRequest = useCallback((candidateNet: PolyNet, request: MagnetSolveRequest): { request: MagnetSolveRequest | null; validationError: string | null } => {
    if (request.mode === 'regular') {
      return { request, validationError: null };
    }

    if (!request.hingeEdges.every(hinge => getConnectionForFaceEdge(candidateNet, hinge.faceId, hinge.edgeIndex))) {
      return { request: null, validationError: t('Select valid hinge edges before choosing targets.') };
    }
    return { request, validationError: null };
  }, []);

  const applyMagnetUpdates = useCallback((baseNet: PolyNet, updates: { connId: string; delta: number }[]) => {
    const updateByConnId = updates.reduce<Record<string, number>>((acc, update) => {
      acc[update.connId] = update.delta;
      return acc;
    }, {});
    return {
      ...baseNet,
      connections: baseNet.connections.map(conn => (
        typeof updateByConnId[conn.id] === 'number'
          ? { ...conn, foldAngle: (conn.foldAngle || 0) + updateByConnId[conn.id] }
          : conn
      ))
    };
  }, []);

  const buildReversedMagnetRequest = useCallback((request: MagnetSolveRequest): MagnetSolveRequest => ({
    mode: request.mode,
    hingeEdges: [request.hingeEdges[1], request.hingeEdges[0]],
    targetVertices: request.targetVertices ? [request.targetVertices[1], request.targetVertices[0]] : undefined,
    targetEdges: request.targetEdges ? [request.targetEdges[1], request.targetEdges[0]] : undefined
  }), []);

  const solveMagnetRequest = useCallback((baseNet: PolyNet, request: MagnetSolveRequest, rootId?: string) => {
    if (request.hingeEdges.length === 1) return null; // its preview already holds every solution
    if (request.mode === 'regular') {
      return solveMagnetFold(baseNet, request.hingeEdges[0], request.hingeEdges[1], rootId);
    }
    if (request.mode === 'vertex' && request.targetVertices) {
      return solveMagnetFoldByHingesAndVertices(baseNet, request.hingeEdges[0], request.hingeEdges[1], request.targetVertices[0], request.targetVertices[1], rootId);
    }
    if (request.mode === 'edge' && request.targetEdges) {
      return solveMagnetFoldByHingesAndEdges(baseNet, request.hingeEdges[0], request.hingeEdges[1], request.targetEdges[0], request.targetEdges[1], rootId);
    }
    return null;
  }, []);

  const buildUsualMagnetPreview = useCallback((baseNet: PolyNet, request: MagnetSolveRequest, rootId?: string): MagnetGuidePreview3D | null => {
    const targets = request.targetVertices || request.targetEdges;
    if (request.hingeEdges.length === 1 && targets) {
      return getSingleHingeMagnetGuidePreview(baseNet, request.hingeEdges[0], targets, rootId);
    }
    if (request.mode === 'regular') {
      return getRegularMagnetGuidePreview(baseNet, request.hingeEdges[0], request.hingeEdges[1], rootId);
    }
    if (request.mode === 'vertex' && request.targetVertices) {
      return getVertexMagnetGuidePreview(baseNet, request.hingeEdges[0], request.hingeEdges[1], request.targetVertices[0], request.targetVertices[1], rootId);
    }
    if (request.mode === 'edge' && request.targetEdges) {
      return getEdgeMagnetGuidePreview(baseNet, request.hingeEdges[0], request.hingeEdges[1], request.targetEdges[0], request.targetEdges[1], rootId);
    }
    return null;
  }, []);

  // Hinges in rings of faces take the others in their rings along.
  const buildMagnetPreview = useCallback((baseNet: PolyNet, request: MagnetSolveRequest, rootId?: string): MagnetGuidePreview3D | null => {
    const usual = buildUsualMagnetPreview(baseNet, request, rootId);
    const pair = request.targetVertices || request.targetEdges || [request.hingeEdges[0], request.hingeEdges[1]];
    return getRingMagnetPreview(baseNet, request.mode === 'regular' ? null : getHinges(baseNet, request.hingeEdges), pair, usual) ?? usual;
  }, [buildUsualMagnetPreview]);

  // With one hinge, Enter tells that no second one follows.
  const picksMagnetTargets = magnetMode !== 'regular' && (magnetHingesConfirmed || (magnetMode === 'vertex' && selectedMagnetEdges.length === 2));
  const picksMagnetVertices = activeTool === 'magnet' && (magnetMode === 'equal'
    ? equalAnglePicks.picksPairs && equalAngleTarget === 'vertex'
    : magnetMode === 'vertex' && picksMagnetTargets);

  const getCurrentMagnetRequestState = useCallback((): { request: MagnetSolveRequest | null; validationError: string | null } => {
    if (activeTool !== 'magnet' || magnetMode === 'equal' || magnetMode === 'auto' || !(magnetMode === 'regular' ? selectedMagnetEdges.length === 2 : picksMagnetTargets)) {
      return { request: null, validationError: null };
    }
    let rawRequest: MagnetSolveRequest | null = null;
    if (magnetMode === 'regular') {
      rawRequest = {
        mode: 'regular',
        hingeEdges: selectedMagnetEdges
      };
      return { request: rawRequest, validationError: null };
    }
    if (magnetMode === 'vertex' && selectedMagnetVertices.length === 2) {
      rawRequest = {
        mode: 'vertex',
        hingeEdges: selectedMagnetEdges,
        targetVertices: [selectedMagnetVertices[0], selectedMagnetVertices[1]]
      };
      return normalizeMagnetRequest(net, rawRequest);
    }
    if (magnetMode === 'edge' && selectedMagnetTargetEdges.length === 2) {
      rawRequest = {
        mode: 'edge',
        hingeEdges: selectedMagnetEdges,
        targetEdges: [selectedMagnetTargetEdges[0], selectedMagnetTargetEdges[1]]
      };
      return normalizeMagnetRequest(net, rawRequest);
    }
    return { request: null, validationError: null };
  }, [activeTool, magnetMode, net, normalizeMagnetRequest, picksMagnetTargets, selectedMagnetEdges, selectedMagnetTargetEdges, selectedMagnetVertices]);

  const currentMagnetRequestState = useMemo(() => getCurrentMagnetRequestState(), [getCurrentMagnetRequestState]);

  const magnetPreviewState = useMemo<MagnetPreviewState | null>(() => {
    if (!currentMagnetRequestState.request) return null;
    const rootId = get3DRootId();
    const preview = buildMagnetPreview(net, currentMagnetRequestState.request, rootId);
    return preview ? { request: currentMagnetRequestState.request, preview, validationError: currentMagnetRequestState.validationError } : null;
  }, [buildMagnetPreview, currentMagnetRequestState, get3DRootId, net]);
  const previewRootId = magnetPreviewState?.preview.rootId || get3DRootId();
  const magnetRequiresEnter = otherSettings.showMagnetGuides;

  useEffect(() => {
    setSelectedMagnetPreviewIndex(0);
  }, [
    magnetPreviewState?.request.mode,
    magnetPreviewState?.request.hingeEdges[0]?.faceId,
    magnetPreviewState?.request.hingeEdges[0]?.edgeIndex,
    magnetPreviewState?.request.hingeEdges[1]?.faceId,
    magnetPreviewState?.request.hingeEdges[1]?.edgeIndex,
    magnetPreviewState?.preview.candidates.length
  ]);

  const getMagnetResultSignature = useCallback((updates: { connId: string; delta: number }[] | undefined) => (
    (updates || [])
      .slice()
      .sort((a, b) => a.connId.localeCompare(b.connId))
      .map(update => `${update.connId}:${update.delta.toFixed(10)}`)
      .join('|')
  ), []);

  const applyMagnetShape = useCallback((baseNet: PolyNet, candidates: EqualAnglePreview['candidates'], index: number, save: (net: PolyNet) => void) => {
    const nextNet = applyMagnetUpdates(baseNet, candidates[index].updates);
    if (refusesFold(nextNet)) {
      clearMagnetSelection();
      return;
    }
    save(nextNet);
    clearMagnetSelection();
    setLastMagnetAction({ baseNet, primaryUpdates: candidates[index].updates, shapes: { net: nextNet, candidates, index } });
  }, [applyMagnetUpdates, clearMagnetSelection]);

  const commitMagnetRequest = useCallback((request: MagnetSolveRequest, baseNet: PolyNet = net, baseRootId?: string, previewOverride?: MagnetGuidePreview3D | null, preferredCandidateIndex?: number) => {
    const normalizedRequestState = normalizeMagnetRequest(baseNet, request);
    if (!normalizedRequestState.request) {
      setMessage(normalizedRequestState.validationError || t('That magnet setup is invalid.'));
      return false;
    }
    const normalizedRequest = normalizedRequestState.request;
    const rootId = baseRootId ?? get3DRootId(baseNet);
    const preview = previewOverride ?? buildMagnetPreview(baseNet, normalizedRequest, rootId);
    const candidateIndex = typeof preferredCandidateIndex === 'number' ? preferredCandidateIndex : selectedMagnetPreviewIndex;
    const selectedCandidate = preview?.candidates[candidateIndex] || preview?.candidates[0];
    const result = selectedCandidate
      ? { updates: selectedCandidate.updates }
      : preview?.error ? null : solveMagnetRequest(baseNet, normalizedRequest, rootId);
    if (preview?.isRing && result) {
      const candidates = preview.candidates.map(({ updates }) => ({ updates, angles: [] }));
      applyMagnetShape(baseNet, candidates, 0, nextNet => pushHistory(nextNet, new Set(), new Set()));
      return true;
    }
    if (!result) {
      setMessage(
        preview?.error
          ? t('Magnet: {error}', { error: preview.error })
          : normalizedRequest.mode === 'regular'
            ? t('Magnet needs two edges that meet at one live 3D vertex, and at least one adjacent connected hinge that can rotate them together.')
            : normalizedRequestState.validationError || t('That magnet setup has no valid fold for the chosen hinges and targets.')
      );
      return false;
    }

    const nextNet = applyMagnetUpdates(baseNet, result.updates);
    if (refusesFold(nextNet)) return false;
    const alternateCandidate = preview?.candidates.find(candidate => getMagnetResultSignature(candidate.updates) !== getMagnetResultSignature(result.updates));

    pushHistory(nextNet, new Set(), new Set());
    clearMagnetSelection();
    setLastMagnetAction(alternateCandidate ? {
      baseNet,
      primaryUpdates: result.updates,
      alternateUpdates: alternateCandidate.updates
    } : null);
    return true;
  }, [applyMagnetShape, applyMagnetUpdates, buildMagnetPreview, clearMagnetSelection, get3DRootId, getMagnetResultSignature, net, normalizeMagnetRequest, pushHistory, selectedMagnetPreviewIndex, solveMagnetRequest]);

  const pickForEqualAngles = useCallback((pick: MagnetEdge | MagnetVertex, isWholeKind: boolean) => {
    if (!equalAnglePicks.picksPairs) {
      if (!('edgeIndex' in pick)) return;
      // A double click comes as two clicks, and both are taken back together.
      if (isWholeKind) setEqualAnglePicks(toggleKind(net, equalAnglePicks, pick), true);
      else setEqualAnglePicks(toggleHinge(net, equalAnglePicks, pick));
      return;
    }
    const picks = togglePairPick(equalAnglePicks, pick);
    setEqualAnglePicks(picks);
    if (picks.pairs === equalAnglePicks.pairs) return;
    // The shape is applied as soon as the pairs leave no angle free.
    const { candidates, error = null } = picks.pairs.length > 0 ? getEqualAnglePreview(net, picks) : { candidates: [] };
    setEqualAngleProblem(error);
    if (candidates.length > 0) applyMagnetShape(net, candidates, 0, nextNet => pushHistory(nextNet, new Set(), new Set()));
  }, [applyMagnetShape, equalAnglePicks, net, pushHistory, setEqualAnglePicks]);

  // The shapes of a ring differ everywhere, not at one point that could be picked in 3D. The nearest one is applied at once.
  useEffect(() => {
    if (magnetRequiresEnter && magnetPreviewState?.preview.isRing && magnetPreviewState.preview.candidates.length > 0) {
      commitMagnetRequest(magnetPreviewState.request, net, undefined, magnetPreviewState.preview);
    }
  }, [magnetPreviewState]);

  // The other shapes stay at hand until the net changes or the next pick is made.
  const magnetShapes = activeTool === 'magnet' && lastMagnetAction?.shapes?.net === net ? lastMagnetAction.shapes : null;

  const showOtherMagnetShape = useCallback((step: 1 | -1) => {
    if (!lastMagnetAction || !magnetShapes) return;
    const { candidates, index } = magnetShapes;
    if (candidates.length > 1) applyMagnetShape(lastMagnetAction.baseNet, candidates, (index + step + candidates.length) % candidates.length, replaceHistory);
  }, [applyMagnetShape, magnetShapes, lastMagnetAction, replaceHistory]);

  const stopSeekingOtherShapes = useCallback(() => {
    otherShapesWorkerRef.current?.terminate();
    otherShapesWorkerRef.current = null;
    setSeeksOtherShapes(false);
  }, []);
  useEffect(() => { if (!magnetShapes || magnetMode !== 'auto') stopSeekingOtherShapes(); }, [magnetShapes, magnetMode, stopSeekingOtherShapes]);

  // The automatic magnet searches beside the window. Another tool, another click or a change of the net ends that.
  // The first shape is folded as soon as it is known, and others may come after it.
  useEffect(() => {
    if (!netToFold || activeTool !== 'magnet' || magnetMode !== 'auto' || !net.faces[netToFold]) {
      setNetToFold(null);
      return undefined;
    }
    focus3DNetOnFace(netToFold);
    setLastMagnetAction(null);
    stopSeekingOtherShapes();
    let shownCount = 0;
    const worker = new Worker(new URL('./utils/autoFold.worker.ts', import.meta.url), { type: 'module' });
    const fail = (text: string) => { setNetToFold(null); setMessage(text); };
    // Folded to the side where the net is folded already, and as the next shape to the other side.
    const createCandidates = (shapes: ClosedShapes['shapes']) => shapes.flatMap(shape => {
      const turn = net.connections.reduce((sum, { id, foldAngle = 0 }) => sum + (id in shape ? Math.sign(foldAngle) : 0), 0) > 0 ? 1 : -1;
      const side = Math.sign(Object.values(shape).reduce((sum, angle) => sum + angle, 0)) || 1;
      return [turn * side, -turn * side].map(sign => ({
        angles: [],
        updates: net.connections.flatMap(({ id, foldAngle = 0 }) => (id in shape ? [{ connId: id, delta: sign * shape[id] - foldAngle }] : []))
      }));
    });
    worker.onmessage = ({ data: { shapes, problem, isCut, isGoingOn } }: MessageEvent<ClosedShapes>) => {
      if (shownCount > 0) {
        const others = createCandidates(shapes.slice(shownCount));
        if (others.length > 0) setLastMagnetAction(prev => (prev?.baseNet === net && prev.shapes ? { ...prev, shapes: { ...prev.shapes, candidates: [...prev.shapes.candidates, ...others] } } : prev));
        return stopSeekingOtherShapes();
      }
      if (problem === 'lengths') return fail(t('This net cannot be closed, because its open edges have no partners of the same length.'));
      if (problem === 'holes') return fail(t('This net cannot be closed, because its faces already form a loop.'));
      if (shapes.length === 0) return fail(t(isCut ? 'No closed polyhedron was found in time. With larger nets this can happen.' : 'No closed polyhedron was found for this net.'));
      setNetToFold(null);
      if (isGoingOn) {
        shownCount = shapes.length;
        otherShapesWorkerRef.current = worker;
        setSeeksOtherShapes(true);
      }
      return applyMagnetShape(net, createCandidates(shapes), 0, nextNet => pushHistory(nextNet, new Set(), new Set()));
    };
    worker.onerror = ({ message: text }) => (shownCount > 0 ? stopSeekingOtherShapes() : fail(text || t('No closed polyhedron was found for this net.')));
    worker.postMessage({ net, faceId: netToFold });
    return () => { if (shownCount === 0) worker.terminate(); };
  }, [netToFold, net, activeTool, magnetMode]);

  const handleReverseLastMagnet = useCallback(() => {
    if (magnetShapes) showOtherMagnetShape(1);
    if (!lastMagnetAction?.alternateUpdates) return;
    const nextNet = applyMagnetUpdates(lastMagnetAction.baseNet, lastMagnetAction.alternateUpdates);
    if (refusesFold(nextNet)) return;
    pushHistory(nextNet, new Set(), new Set());
    if (!lastMagnetAction.primaryUpdates) {
      setLastMagnetAction(null);
      return;
    }
    setLastMagnetAction({
      baseNet: lastMagnetAction.baseNet,
      primaryUpdates: lastMagnetAction.alternateUpdates,
      alternateUpdates: lastMagnetAction.primaryUpdates
    });
  }, [applyMagnetUpdates, magnetShapes, lastMagnetAction, pushHistory, showOtherMagnetShape]);

  const handleEmptySpaceShortcut = useCallback((shortcut: ShortcutDefinition) => {
    if (shortcutToId(shortcut) === shortcutToId(shortcuts.reverseLastMagnet)) {
      handleReverseLastMagnet();
    }
  }, [handleReverseLastMagnet, shortcuts.reverseLastMagnet]);

  // ---------------- MAGNET TOOL LOGIC ----------------
  const handleMagnetSelect = useCallback((faceId: string, edgeIdx: number, isDoubleWithCtrl = false) => {
    // Both sides of a link between nets are the same hinge.
    const link = getConnectionForFaceEdge(net, faceId, edgeIdx);
    if (link?.separate) [faceId, edgeIdx] = [link.faceAId, link.edgeAIndex];
    setLastMagnetAction(null);
    focus3DNetOnFace(faceId);
    const clickedEdge = { faceId, edgeIndex: edgeIdx };

    if (picksMagnetVertices || magnetMode === 'auto') return;
    if (magnetMode === 'equal') {
      pickForEqualAngles(clickedEdge, isDoubleWithCtrl);
      return;
    }
    if (magnetMode !== 'regular' && !picksMagnetTargets && !isHingeEdge(clickedEdge)) return;

    if (picksMagnetTargets) {
      const existsIdx = selectedMagnetTargetEdges.findIndex(edge => edge.faceId === faceId && edge.edgeIndex === edgeIdx);
      if (existsIdx >= 0) {
        setSelectedMagnetTargetEdges(selectedMagnetTargetEdges.filter((_, index) => index !== existsIdx));
        return;
      }

      const nextTargets = selectedMagnetTargetEdges.length === 0 ? [clickedEdge] : [selectedMagnetTargetEdges[0], clickedEdge];
      setSelectedMagnetTargetEdges(nextTargets);
      if (nextTargets.length === 2 && !magnetRequiresEnter) {
        void commitMagnetRequest({
          mode: 'edge',
          hingeEdges: selectedMagnetEdges,
          targetEdges: [nextTargets[0], nextTargets[1]]
        });
      }
      return;
    }

    const existsIdx = selectedMagnetEdges.findIndex(edge => edge.faceId === faceId && edge.edgeIndex === edgeIdx);
    if (existsIdx >= 0) {
      const nextHinges = selectedMagnetEdges.filter((_, index) => index !== existsIdx);
      setSelectedMagnetEdges(nextHinges);
      setSelectedMagnetVertices([]);
      setSelectedMagnetTargetEdges([]);
      return;
    }

    const nextHinges = selectedMagnetEdges.length === 0 ? [clickedEdge] : [selectedMagnetEdges[0], clickedEdge];
    setSelectedMagnetEdges(nextHinges);
    setSelectedMagnetVertices([]);
    setSelectedMagnetTargetEdges([]);

    if (magnetMode === 'regular' && nextHinges.length === 2 && !magnetRequiresEnter) {
      void commitMagnetRequest({
        mode: 'regular',
        hingeEdges: [nextHinges[0], nextHinges[1]]
      });
    }
  }, [commitMagnetRequest, focus3DNetOnFace, isHingeEdge, net, magnetMode, magnetRequiresEnter, pickForEqualAngles, picksMagnetTargets, picksMagnetVertices, selectedMagnetEdges, selectedMagnetTargetEdges]);

  const handleMagnetSelectVertex = useCallback((faceId: string, vertexIdx: number) => {
    if (!picksMagnetVertices) return;
    setLastMagnetAction(null);
    focus3DNetOnFace(faceId);
    const clickedVertex = { faceId, vertexIndex: vertexIdx };
    if (magnetMode === 'equal') {
      pickForEqualAngles(clickedVertex, false);
      return;
    }
    const existsIdx = selectedMagnetVertices.findIndex(vertex => vertex.faceId === faceId && vertex.vertexIndex === vertexIdx);
    if (existsIdx >= 0) {
      setSelectedMagnetVertices(selectedMagnetVertices.filter((_, index) => index !== existsIdx));
      return;
    }

    const nextVertices = selectedMagnetVertices.length === 0 ? [clickedVertex] : [selectedMagnetVertices[0], clickedVertex];
    setSelectedMagnetVertices(nextVertices);
    if (nextVertices.length === 2 && !magnetRequiresEnter) {
      void commitMagnetRequest({
        mode: 'vertex',
        hingeEdges: selectedMagnetEdges,
        targetVertices: [nextVertices[0], nextVertices[1]]
      });
    }
  }, [commitMagnetRequest, focus3DNetOnFace, magnetMode, magnetRequiresEnter, pickForEqualAngles, picksMagnetVertices, selectedMagnetEdges, selectedMagnetVertices]);

  const visibleNet = useMemo(() => {
      if (!show3D) return { faces: {}, connections: [] };
      
      // Determine which component to show
      let startId = get3DRootId();

      if (!startId || !net.faces[startId]) return { faces: {}, connections: [] };
      
      const connectedIds = getConnectedComponent(net, startId);
      const newFaces: Record<string, PlacedFace> = {};
      connectedIds.forEach(id => { if (net.faces[id]) newFaces[id] = net.faces[id]; });
      const newConns = (ringPreview ?? net).connections.filter(c => connectedIds.has(c.faceAId) && connectedIds.has(c.faceBId));
      return { faces: newFaces, connections: newConns };
  }, [get3DRootId, net, ringPreview, show3D]);

  // One color per group of linked nets. A group keeps its color while others are linked or taken apart.
  const groupColors = useMemo(() => {
    if (colorView === 'sides') {
      const faces = Object.values(net.faces);
      const palette = distinctColors(Math.max(3, ...faces.map(face => face.def.vertices.length)) - 2);
      return new Map(faces.map(face => [face.id, palette[face.def.vertices.length - 3]]));
    }
    if (colorView !== 'nets') return null;
    const groups = getAllComponents(net, getConnectedComponent);
    const known = groupColorIndexRef.current;
    const taken = new Set<number>();
    const indices = groups.map(group => {
      for (const faceId of group) {
        const index = known.get(faceId);
        if (index !== undefined && !taken.has(index)) {
          taken.add(index);
          return index;
        }
      }
      return -1;
    });
    let next = 0;
    indices.forEach((index, i) => {
      if (index >= 0) return;
      while (taken.has(next)) next += 1;
      taken.add(next);
      indices[i] = next;
    });
    const palette = distinctColors(Math.max(0, ...indices) + 1);
    const colors = new Map<string, string>();
    known.clear();
    groups.forEach((group, i) => group.forEach(faceId => {
      known.set(faceId, indices[i]);
      colors.set(faceId, palette[indices[i]]);
    }));
    return colors;
  }, [colorView, net]);

  const openNetFile = useCallback(async (file: File, asEdit: boolean) => {
    let opened: PolyNet;
    try {
      const data = JSON.parse(await file.text());
      opened = { faces: data.faces || {}, connections: data.connections || [] };
    } catch (error) {
      console.error(error);
      setMessage(t('Invalid JSON'));
      return;
    }
    saveFileHandleRef.current = null;
    if (asEdit) {
      pushHistory(opened, new Set(), new Set());
    } else {
      setNet(opened);
      setHistory([{ net: opened, selFaces: new Set(), selConns: new Set() }]);
      setHistoryIndex(0);
    }
    setFaceColorOverrides({});
    setActive3DNetRoot(Object.keys(opened.faces)[0] || null);
  }, [pushHistory]);

  // ---- Tutorial ----
  /** Puts a net on the canvas, without a way back to the one before. */
  const replaceNet = (next: PolyNet, items: HistoryItem[], index: number) => {
    handleEscapeAction();
    setNet(next);
    setHistory(items);
    setHistoryIndex(index);
    setSelectedFaceIds(new Set());
    setSelectedConnIds(new Set());
    const faceIds = Object.keys(next.faces);
    setActive3DNetRoot(faceIds[0] || null);
    if (faceIds.length > 0) setFitRequest(previous => ({ faceIds, nonce: (previous?.nonce || 0) + 1 }));
  };

  const showTutorialScene = (scene: PolyNet | null, needs3D: boolean | undefined, only3D = false) => {
    // The user's nets are set aside, together with the file that Save would write to.
    beforeTutorialRef.current ??= { net, history, historyIndex, file: saveFileHandleRef.current, colors: faceColorOverrides, show3D };
    if (needs3D !== undefined) setShow3D(needs3D);
    setIsCanvasCovered(only3D);
    if (!scene) return;
    saveFileHandleRef.current = null;
    setFaceColorOverrides({});
    setColorView(null);
    setShowsHinges(false);
    replaceNet(scene, [{ net: scene, selFaces: new Set(), selConns: new Set() }], 0);
  };

  const closeTutorial = () => {
    const before = beforeTutorialRef.current;
    beforeTutorialRef.current = null;
    setShowTutorial(false);
    setIsCanvasCovered(false);
    if (!before) return;
    setFaceColorOverrides(before.colors);
    // On a canvas that was empty the last net of the tutorial stays.
    if (Object.keys(before.net.faces).length === 0 && before.history.length <= 1) return;
    saveFileHandleRef.current = before.file;
    setShow3D(before.show3D);
    replaceNet(before.net, before.history, before.historyIndex);
  };

  const addImportedNet = useCallback((imported: PolyNet) => {
    const faces = Object.values(imported.faces);
    const existing = Object.values(net.faces);
    if (existing.length > 0) {
      const [before, added] = [getBounds(existing), getBounds(faces)];
      moveFaces(faces, before.maxX + IMPORT_GAP - added.minX, before.minY - added.minY);
    }
    setImportFiles(null);
    setLastMagnetAction(null);
    setActive3DNetRoot(faces[0].id);
    pushHistory({ faces: { ...net.faces, ...imported.faces }, connections: [...net.connections, ...imported.connections] }, new Set(), new Set());
    setFitRequest(previous => ({ faceIds: faces.map(face => face.id), nonce: (previous?.nonce || 0) + 1 }));
  }, [net, pushHistory]);

  // Lays the selected bodies out again, or all of them, with their shape in 3D unchanged.
  const startRearranging = useCallback(() => {
    const chosen = new Set(selectedFaceIds);
    net.connections.forEach(conn => { if (selectedConnIds.has(conn.id)) chosen.add(conn.faceAId); });
    const source = createSourceFromNet(net, chosen);
    if (source.joins.length > 0) setRearrangement({ net, source });
  }, [net, selectedConnIds, selectedFaceIds]);

  const applyRearrangement = useCallback((arranged: PolyNet) => {
    const faces = Object.values(arranged.faces);
    const others = Object.values(net.faces).filter(face => !arranged.faces[face.id]);
    const [before, after] = [getBounds(faces.map(face => net.faces[face.id])), getBounds(faces)];
    let [x, y] = [before.minX, before.minY];
    if (others.length > 0) {
      const taken = getBounds(others);
      const isInTheWay = x < taken.maxX && taken.minX < x + after.maxX - after.minX && y < taken.maxY && taken.minY < y + after.maxY - after.minY;
      if (isInTheWay) [x, y] = [taken.maxX + IMPORT_GAP, taken.minY];
    }
    moveFaces(faces, x - after.minX, y - after.minY);
    setRearrangement(null);
    setLastMagnetAction(null);
    pushHistory({
      faces: { ...net.faces, ...arranged.faces },
      connections: [...net.connections.filter(conn => !arranged.faces[conn.faceAId]), ...arranged.connections]
    }, new Set(), new Set());
    setFitRequest(previous => ({ faceIds: faces.map(face => face.id), nonce: (previous?.nonce || 0) + 1 }));
  }, [net, pushHistory]);

  // Files dropped anywhere on the window: a saved net opens, anything with a mesh goes to the import dialog.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files');
    const handleDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const handleDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer!.files);
      const meshes = files.filter(file => isMeshFile(file.name));
      const saved = files.find(file => file.name.toLowerCase().endsWith('.json'));
      if (meshes.length > 0) setImportFiles(meshes);
      else if (saved) void openNetFile(saved, true);
      else if (files.length > 0) setMessage(t('PolyLab cannot read {file}.', { file: files[0].name }));
    };
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, [openNetFile]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
        return;
      }
      
      if (matchesShortcut(e, shortcuts.cancel)) {
        e.preventDefault();
        handleEscapeAction();
        return;
      }
      if (matchesShortcut(e, shortcuts.deleteSelection)) {
        e.preventDefault();
        handleDelete();
        return;
      }
      if (matchesShortcut(e, shortcuts.reverseLastMagnet)) {
        e.preventDefault();
        handleReverseLastMagnet();
        return;
      }
      if (matchesShortcut(e, shortcuts.undo)) {
        e.preventDefault();
        undo();
        return;
      }
      if (matchesShortcut(e, shortcuts.redo)) {
        e.preventDefault();
        redo();
        return;
      }
      if (matchesShortcut(e, shortcuts.copy)) {
        e.preventDefault();
        handleCopy();
        return;
      }
      if (matchesShortcut(e, shortcuts.cut)) {
        e.preventDefault();
        handleCut();
        return;
      }
      if (matchesShortcut(e, shortcuts.print)) {
        e.preventDefault();
        setShowPrintModal(true);
        return;
      }
      if (matchesShortcut(e, shortcuts.open)) {
        e.preventDefault();
        loadFileInputRef.current?.click();
        return;
      }
      if (matchesShortcut(e, shortcuts.importMesh)) {
        e.preventDefault();
        setImportFiles([]);
        return;
      }
      if (matchesShortcut(e, shortcuts.rearrangeNets)) {
        e.preventDefault();
        startRearranging();
        return;
      }
      if (matchesShortcut(e, shortcuts.netGroupsView)) {
        e.preventDefault();
        setColorView(prev => (prev === 'nets' ? null : 'nets'));
        return;
      }
      if (matchesShortcut(e, shortcuts.sideCountView)) {
        e.preventDefault();
        setColorView(prev => (prev === 'sides' ? null : 'sides'));
        return;
      }
      if (matchesShortcut(e, shortcuts.hingeView)) {
        e.preventDefault();
        setShowsHinges(prev => !prev);
        return;
      }
      if (matchesShortcut(e, shortcuts.scissorsTool)) {
        e.preventDefault();
        activateTool('scissors');
        return;
      }
      const measureAction = MEASURE_ACTIONS.find(([action]) => matchesShortcut(e, shortcuts[action]));
      if (measureAction) {
        e.preventDefault();
        activateMeasureTool(measureAction[1]);
        return;
      }
      if (matchesShortcut(e, shortcuts.lassoTool)) {
        e.preventDefault();
        activateTool('lasso');
        return;
      }
      if (matchesShortcut(e, shortcuts.reflectTool)) {
        e.preventDefault();
        activateTool('flip');
        return;
      }
      if (matchesShortcut(e, shortcuts.saveAs)) {
        e.preventDefault();
        void saveNetJson(true);
        return;
      }
      if (matchesShortcut(e, shortcuts.exportMesh)) {
        e.preventDefault();
        setShowExportMeshModal(true);
        return;
      }
      if (matchesShortcut(e, shortcuts.save)) {
        e.preventDefault();
        void saveNetJson(false);
        return;
      }
      if (matchesShortcut(e, shortcuts.rotateTool)) {
        e.preventDefault();
        activateTool('rotate');
        return;
      }
      if (matchesShortcut(e, shortcuts.linkTool)) {
        e.preventDefault();
        activateTool('link');
        return;
      }
      if (matchesShortcut(e, shortcuts.linkNetsTool)) {
        e.preventDefault();
        activateTool('linkNets');
        return;
      }
      if (matchesShortcut(e, shortcuts.magnetTool)) {
        e.preventDefault();
        activateMagnetTool('regular');
        return;
      }
      if (matchesShortcut(e, shortcuts.magnetVertexTool)) {
        e.preventDefault();
        activateMagnetTool('vertex');
        return;
      }
      if (matchesShortcut(e, shortcuts.magnetEdgeTool)) {
        e.preventDefault();
        activateMagnetTool('edge');
        return;
      }
      if (matchesShortcut(e, shortcuts.magnetEqualTool)) {
        e.preventDefault();
        activateMagnetTool('equal');
        return;
      }
      if (matchesShortcut(e, shortcuts.magnetAutoTool)) {
        e.preventDefault();
        activateMagnetTool('auto');
        return;
      }
      if (matchesShortcut(e, shortcuts.bucketTool)) {
        e.preventDefault();
        activateTool('bucket');
        return;
      }
      if (matchesShortcut(e, shortcuts.bucketFaceTool)) {
        e.preventDefault();
        activateTool('bucketFace');
        return;
      }
      if (matchesShortcut(e, shortcuts.toggle3D)) {
        e.preventDefault();
        handleToggle3D();
        return;
      }
      if (ringFold && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!e.repeat) confirmRingFold(false);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          showOtherRingShape(e.key === 'ArrowRight' ? 1 : -1);
          return;
        }
      }
      if (activeTool === 'magnet' && magnetMode === 'equal' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!equalAnglePicks.picksPairs) setEqualAnglePicks(confirmHinges(equalAnglePicks));
          return;
        }
      }
      if (magnetShapes && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        showOtherMagnetShape(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (activeTool === 'magnet' && magnetMode !== 'regular' && selectedMagnetEdges.length > 0 && !picksMagnetTargets && e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setMagnetHingesConfirmed(true);
        return;
      }
      if (activeTool === 'magnet' && magnetRequiresEnter && e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const magnetRequestToApply = magnetPreviewState
          ? { request: magnetPreviewState.request, validationError: magnetPreviewState.validationError || null }
          : currentMagnetRequestState;
        if (magnetRequestToApply.request) {
          e.preventDefault();
          void commitMagnetRequest(
            magnetRequestToApply.request,
            net,
            get3DRootId(net),
            magnetPreviewState?.preview ?? null,
            selectedMagnetPreviewIndex
          );
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey) {
        if (e.key >= '3' && e.key <= '9') {
          e.preventDefault();
          const polygonSides = Number.parseInt(e.key, 10);
          if (polygonSides === 3) activateShapePlacement('triangle');
          else if (polygonSides === 4) activateShapePlacement('square');
          else if (polygonSides === 5) activateShapePlacement('pentagon');
          else if (polygonSides === 6) activateShapePlacement('hexagon');
          else activateShapePlacement(`ngon-${polygonSides}`);
        }
      }
      
      if (activeTool === 'rotate') {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
             if (selectedFaceIds.size > 0) {
                 const root = net.faces[Array.from(selectedFaceIds)[0]];
                 if (root) {
                    e.preventDefault();
                    const comp = getPlanarComponent(net, root.id);
                    const dir: 1 | -1 = e.key === 'ArrowRight' ? 1 : -1;
                    const delta = useEdgeAlignedRotation && !isRegularPolygonFace(root)
                      ? getNextEdgeAlignedDelta(root, dir)
                      : (() => {
                          const step = TWO_PI / root.def.vertices.length;
                          const k = Math.round(root.transform.rotation / step);
                          const targetRot = (k + dir) * step;
                          return targetRot - root.transform.rotation;
                        })();

                    if (delta !== null) {
                      handleRotateFaces(Array.from(comp), delta, true);
                    }
                 }
             }
          }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTool,
    activateShapePlacement,
    activateMeasureTool,
    activateTool,
    commitMagnetRequest,
    handleCopy,
    handleCut,
    handleDelete,
    handleEscapeAction,
    handleReverseLastMagnet,
    historyIndex,
    magnetMode,
    picksMagnetTargets,
    magnetPreviewState,
    currentMagnetRequestState,
    handleToggle3D,
    net,
    magnetRequiresEnter,
    equalAnglePicks, pickSteps,
    showOtherMagnetShape, magnetShapes,
    ringAnglesLeft,
    ringFold,
    ringPreview,
    ringResult,
    startRearranging,
    saveNetJson,
    setShowExportMeshModal,
    selectedConnIds,
    selectedFaceIds,
    selectedMagnetEdges,
    selectedMagnetPreviewIndex,
    shortcuts,
    useEdgeAlignedRotation,
    activateMagnetTool,
    get3DRootId
  ]);

  // Nothing else reacts to keys until it is settled where the net is cut.
  const finishCutsRef = useRef(finishCuts);
  finishCutsRef.current = finishCuts;
  const asksForCuts = !!cutQuestion;
  useEffect(() => {
    if (!asksForCuts) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (matchesShortcut(event, shortcuts.fullScreen)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === 'Enter') finishCutsRef.current(true);
      else if (matchesShortcut(event, shortcuts.cancel) || matchesShortcut(event, shortcuts.undo)) finishCutsRef.current(false);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [asksForCuts, shortcuts.cancel, shortcuts.fullScreen, shortcuts.undo]);

  // Works in every menu too, unlike the shortcuts above.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || !matchesShortcut(event, shortcuts.fullScreen)) return;
      const types = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (types && event.target instanceof Element && event.target.closest('input, textarea, select')) return;
      event.preventDefault();
      void window.polylab.toggleFullScreen();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcuts.fullScreen]);

  const displayedConnection = selectedConnIds.size > 0 ? net.connections.find(conn => conn.id === Array.from(selectedConnIds)[0]) : undefined;
  const displayFoldAngle = displayedConnection?.foldAngle ?? 0;
  const firstSelectedFace = selectedRootId ? net.faces[selectedRootId] : null;
  const currentRotationDeg = firstSelectedFace ? (firstSelectedFace.transform.rotation * 180 / Math.PI) : 0;
  const selectedFaceIsIrregular = useMemo(() => {
    if (!firstSelectedFace) return false;
    return !isRegularPolygonFace(firstSelectedFace);
  }, [firstSelectedFace]);

  useEffect(() => {
    if (!selectedFaceIsIrregular) {
      setUseEdgeAlignedRotation(false);
    }
  }, [selectedFaceIsIrregular]);

  const displayedMagnetEdges = useMemo<MarkedEdge[]>(() => {
    if (magnetMode !== 'equal') return [...selectedMagnetEdges, ...selectedMagnetTargetEdges];
    const { groups, pairs, waiting } = equalAnglePicks;
    return [
      ...[...pairs.flat(), ...(waiting ? [waiting] : [])].flatMap(pick => ('edgeIndex' in pick ? [{ ...pick, color: MEETING_COLOR }] : [])),
      ...groups.flatMap((group, index) => group.map(edge => ({ ...edge, color: HINGE_GROUP_COLORS[index % HINGE_GROUP_COLORS.length] })))
    ];
  }, [equalAnglePicks, magnetMode, selectedMagnetEdges, selectedMagnetTargetEdges]);
  // Hinges that turn alone are steady, those in rings of faces blink. While rings are folded, what follows from the chosen angles blinks.
  const [hingeEdges, blinkingEdges] = useMemo(() => {
    const getEdges = (isShown: (id: string) => boolean) => net.connections
      .filter(({ id }) => isShown(id))
      .map(({ faceAId, edgeAIndex }): MagnetEdge => ({ faceId: faceAId, edgeIndex: edgeAIndex }));
    const folded = new Set(ringFold?.hinges);
    const rings = getRings(net);
    return [
      showsHinges ? getEdges(id => (ringFold ? !folded.has(id) : !rings.has(id))) : null,
      ringFold
        ? { edges: getEdges(id => folded.has(id) && !selectedConnIds.has(id)), color: CHOSEN_HINGE_COLOR }
        : showsHinges ? { edges: getEdges(id => rings.has(id)), color: HINGE_COLOR } : null
    ];
  }, [net, ringFold, selectedConnIds, showsHinges]);
  const magnetOptions = useMemo(() => {
    if (activeTool === 'scissors') return getHingeEdges(net);
    if (activeTool !== 'magnet' || magnetMode === 'auto' || picksMagnetVertices) return null;
    if (magnetMode === 'regular') return selectedMagnetEdges.length < 2 ? getEdgesAtOneVertex(net, selectedMagnetEdges[0]) : null;
    if (magnetMode === 'equal') {
      if (!equalAnglePicks.picksPairs) return getHingeEdges(net);
      return getEdgesToMeet(net, equalAnglePicks.waiting && 'edgeIndex' in equalAnglePicks.waiting ? equalAnglePicks.waiting : undefined);
    }
    if (!picksMagnetTargets) return selectedMagnetEdges.length < 2 ? getHingeEdges(net) : null;
    return selectedMagnetTargetEdges.length < 2 ? getEdgesToMeet(net, selectedMagnetTargetEdges[0]) : null;
  }, [activeTool, equalAnglePicks, magnetMode, net, picksMagnetTargets, picksMagnetVertices, selectedMagnetEdges, selectedMagnetTargetEdges]);
  const displayedMagnetVertices = useMemo(() => {
    if (magnetMode !== 'equal') return selectedMagnetVertices;
    const { pairs, waiting } = equalAnglePicks;
    return [...pairs.flat(), ...(waiting ? [waiting] : [])].flatMap(pick => ('vertexIndex' in pick ? [pick] : []));
  }, [equalAnglePicks, magnetMode, selectedMagnetVertices]);

  // Once the lines of a measurement mark the picked places, only the ones to be settled in 2D stay colored.
  const measureMarks = useMemo(() => {
    const isComplete = measurePicks.length >= PICKS_NEEDED[measureKind][0];
    const shown = measurePicks.filter(pick => pick.options || !isComplete);
    const flat = shown.flatMap(pick => pick.options?.map(option => ({ ...option, color: pick.color })) ?? [pick]);
    const getVertices = (picks: MeasurePick[]) => picks.filter((pick): pick is MarkedVertex => 'vertexIndex' in pick);
    return {
      vertices2D: getVertices(flat),
      vertices3D: getVertices(shown),
      edges2D: flat.filter((pick): pick is MarkedEdge => 'edgeIndex' in pick && !!pick.color)
    };
  }, [measureKind, measurePicks]);

  const equalAngleInstruction = useMemo(() => {
    const { groups, picksPairs, waiting } = equalAnglePicks;
    const group = groups.length;
    const open = groups[group - 1].length;
    if (!picksPairs) {
      if (open > 0) return t('Equal hinge angles: group {group} has {hinges}. Press Enter when it is complete', { group, hinges: count(open, 'hinge') });
      if (group > 1) return t('Equal hinge angles: click the hinges of group {group}, or press Enter again if there are no more', { group });
      if (!magnetShapes) {
        return t('Equal hinge angles: click the hinges that share one angle (Ctrl+double click: all of its kind)');
      }
      const { candidates, index } = magnetShapes;
      const angles = candidates[index].angles.map(angle => `${angle.toFixed(4)}°`).join(', ');
      return t('Equal hinge angles: {text}', { text: candidates.length > 1 ? t('{angles}  (← / → for the other shapes)', { angles }) : angles });
    }
    if (!waiting && equalAngleProblem) return t('Equal hinge angles: {text}', { text: equalAngleProblem });
    return t(equalAngleTarget === 'edge'
      ? 'Equal hinge angles: click 2 edges that have to meet ({n}/2)'
      : 'Equal hinge angles: click 2 vertices that have to meet ({n}/2)', { n: waiting ? 1 : 0 });
  }, [equalAnglePicks, equalAngleProblem, magnetShapes, equalAngleTarget, language]);
  const magnetInstruction = useMemo(() => {
    const confirmSuffix = magnetRequiresEnter ? ` ${t('Press Enter to apply.')}` : '';
    const validationError = currentMagnetRequestState.validationError;
    if (magnetMode === 'auto') {
      if (netToFold) return t('Automatic magnet: looking for a closed polyhedron … (Esc stops)');
      if (!magnetShapes) return t('Automatic magnet: click a net to fold it into a closed polyhedron');
      return t(magnetShapes.candidates.length === 2 ? 'Automatic magnet: folded (← / → folds it to the other side)' : 'Automatic magnet: folded, but the net also closes in other ways (← / →)');
    }
    if (magnetShapes) return t(magnetShapes.candidates.length > 1 ? 'Magnet: the nearest shape is folded (← / → for the other shapes)' : 'Magnet: the only shape found is folded');
    if (magnetMode === 'regular') {
      if (selectedMagnetEdges.length < 2) {
        return t('Regular magnet: select 2 edges sharing a live 3D vertex ({n}/2)', { n: selectedMagnetEdges.length });
      }
      if (magnetPreviewState?.preview.error) return t('Magnet: {error}', { error: magnetPreviewState.preview.error });
      return t('Regular magnet: choose the intersection in 3D (green = selected, red = alternate)') + confirmSuffix;
    }
    const picksVertices = magnetMode === 'vertex';
    const title = t(picksVertices ? 'Magnet hinges + vertices' : 'Magnet hinges + edges');
    const n = picksVertices ? selectedMagnetVertices.length : selectedMagnetTargetEdges.length;
    const isSingleHinge = selectedMagnetEdges.length === 1;
    if (!picksMagnetTargets) {
      if (selectedMagnetEdges.length === 0) return t('{title}: select 1 or 2 hinge edges', { title });
      return isSingleHinge
        ? t('{title}: select the second hinge edge, or press Enter to turn only this one', { title })
        : t('{title}: press Enter to confirm the hinge edges', { title });
    }
    if (n < 2) {
      if (picksVertices) return t(isSingleHinge ? '{title}: select 2 vertices to glue, one on each side of the hinge ({n}/2)' : '{title}: select 2 vertices to glue ({n}/2)', { title, n });
      return t(isSingleHinge ? '{title}: select 2 edges to glue, one on each side of the hinge ({n}/2)' : '{title}: select 2 edges to glue ({n}/2)', { title, n });
    }
    const error = validationError || magnetPreviewState?.preview.error;
    if (error) return `${title}: ${error}`;
    if (isSingleHinge && magnetPreviewState?.preview.candidates.length === 1) return t('{title}: the hinge turns until they meet.', { title }) + confirmSuffix;
    return t('{title}: choose the intersection in 3D (green = selected, red = alternate)', { title }) + confirmSuffix;
  }, [netToFold, currentMagnetRequestState.validationError, language, magnetMode, magnetPreviewState, magnetRequiresEnter, magnetShapes, picksMagnetTargets, selectedMagnetEdges.length, selectedMagnetTargetEdges.length, selectedMagnetVertices.length]);
  const measureInstruction = (() => {
    const n = measurePicks.length;
    if (measureKind === 'distance') return t('Distance: click 2 vertices ({n}/2)', { n });
    if (measureKind === 'edgeAngle') return t('Angle: click 2 edges ({n}/2)', { n });
    if (measureKind === 'faceAngle') return t('Angle: click 2 faces ({n}/2)', { n });
    return n < PICKS_NEEDED.vertexAngle[0]
      ? t('Angle: click 3 vertices, the second one is the apex ({n}/3)', { n })
      : t('A fourth vertex gives the angle between the lines 1–2 and 3–4');
  })();
  const showBottomBar = (selectedConnIds.size > 0 && activeTool === 'select' && !ringFold) || (selectedFaceIds.size > 0 && activeTool === 'rotate');

  return (
    <div className={`flex h-screen w-screen overflow-clip font-sans ${uiTheme === 'dark' ? 'ui-theme-dark bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'bg-white text-gray-800'}`}>
      <div className="contents" inert={asksForCuts}>
      <Toolbar 
        activeShape={activeShape}
        onSelectShape={(t) => {
          if (t) {
            activateShapePlacement(t);
          } else {
            setActiveShape(null);
            setActiveTemplate(null);
            setSelectedFaceIds(new Set());
            setSelectedConnIds(new Set());
            setActiveTool('select');
          }
        }}
        onSelectFaceDefinition={selectFaceDefinition}
        onSave={() => {
            void saveNetJson(false);
        }} 
        onSaveAs={() => {
            void saveNetJson(true);
        }}
        onExportMesh={() => setShowExportMeshModal(true)}
        onLoad={(e) => {
             const file = e.target.files?.[0];
             if (file) void openNetFile(file, false);
             e.target.value = '';
        }}
        onImportMesh={() => setImportFiles([])}
        onRearrangeNets={startRearranging}
        loadInputRef={loadFileInputRef}
        activeTool={activeTool}
        onSelectTool={activateTool}
        magnetMode={magnetMode}
        onSelectMagnetMode={activateMagnetTool}
        measureKind={measureKind}
        onSelectMeasureKind={activateMeasureTool}
        showsHinges={showsHinges}
        onToggleHinges={() => setShowsHinges(prev => !prev)}
        onEscapeAction={handleEscapeAction}
        onImportShape={handleImportShape}
        onPrint={() => setShowPrintModal(true)}
        uiTheme={uiTheme}
        shortcutTitles={shortcutTitles}
        shortcuts={shortcuts}
        shortcutError={shortcutError}
        onShortcutChange={handleShortcutChange}
        themes={themes}
        onThemeChange={handleThemeChange}
        customThemeColors={customThemeColors}
        onCustomThemeColorChange={handleCustomThemeColorChange}
        otherSettings={otherSettings}
        onOtherSettingChange={handleOtherSettingChange}
        onStartTutorial={() => setShowTutorial(true)}
      />
      </div>
      
      <div className="min-w-0 flex-1 flex flex-col relative">
        {!otherSettings.hide3DButton && <div className={`absolute top-4 right-4 z-20 flex gap-2 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
             <button onClick={(e) => { (e.currentTarget as HTMLButtonElement).blur(); handleToggle3D(); }}
               className={`group relative flex items-center gap-2 px-3 py-2 rounded shadow-sm border text-sm font-medium transition-colors ${
                 show3D
                   ? 'bg-blue-600 text-white border-blue-700'
                   : uiTheme === 'dark'
                     ? 'bg-[var(--ui-panel)] text-[color:var(--ui-text)] border-[color:var(--ui-border)] hover:bg-[var(--ui-subtle)]'
                     : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
               }`}>
               <Cuboid size={16} /> {t(show3D ? 'Hide 3D' : 'Show 3D')}
               <span className="pointer-events-none absolute right-0 top-full mt-2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg group-hover:opacity-100">
                 {formatShortcut(shortcuts.toggle3D)}
               </span>
             </button>
        </div>}

        {(activeTool !== 'select' || cutQuestion) && (
          <div className="absolute top-4 left-4 z-20 bg-blue-600 text-white px-4 py-2 rounded-full shadow-lg text-sm font-medium pointer-events-none">
             {(netToFold || seeksOtherShapes) && <LoaderCircle size={14} className="mr-2 -mt-0.5 inline animate-spin" />}
             {cutQuestion ? t('Where is it cut? Click the edges to cut (dashed), or none. Enter confirms, Esc cancels') : <>
             {isLinking && linkSource && t('Select the second edge. A click in the middle of another face shows its net in 3D')}
             {activeTool === 'link' && !linkSource && t('Select Source Edge, then Target Edge')}
             {activeTool === 'linkNets' && !linkSource && t('Select an edge on each net: they join in 3D and stay separate in 2D')}
             {activeTool === 'rotate' && t('Click a face to select, then use slider or arrow keys')}
             {activeTool === 'flip' && t('Click a face to reflect its component')}
             {activeTool === 'lasso' && t('Draw around faces to select')}
             {activeTool === 'magnet' && (magnetMode === 'equal' ? equalAngleInstruction : magnetInstruction)}
             {activeTool === 'bucket' && t('Click a face to recolor all congruent faces')}
             {activeTool === 'bucketFace' && t('Click a face to recolor only this one')}
             {activeTool === 'measure' && measureInstruction}
             {activeTool === 'scissors' && t('Click a hinge to cut it')}
             </>}
          </div>
        )}

        {activeTool === 'magnet' && ((magnetMode === 'equal' && equalAnglePicks.picksPairs) || (magnetShapes && magnetShapes.candidates.length > 1)) && (
          <EqualAnglePopup
            uiTheme={uiTheme}
            target={magnetMode === 'equal' && equalAnglePicks.picksPairs ? equalAngleTarget : null}
            onTargetChange={setEqualAngleTarget}
            shapeIndex={magnetShapes?.index ?? 0}
            shapeCount={magnetShapes?.candidates.length ?? 0}
            onOtherShape={showOtherMagnetShape}
          />
        )}

        {ringFold && (
          <RingFoldPanel
            uiTheme={uiTheme}
            chosen={ringChosen}
            left={ringAnglesLeft}
            status={!ringResult || ringResult.shapes.length > 0 ? 'found' : ringResult.status}
            shapeIndex={ringResult?.index ?? 0}
            shapeCount={ringResult?.shapes.length ?? 0}
            onOtherShape={showOtherRingShape}
            onAngleChange={(id, angle, exact) => setRingDraft(prev => ({ net, angles: new Map(prev.net === net ? prev.angles : []).set(id, { angle, exact }) }))}
            onRemove={id => handleSelectConnection(id, false)}
            onPoint={pointAtHinge}
            onConfirm={() => confirmRingFold(false)}
          />
        )}

        {activeTool === 'measure' && <MeasurePanel uiTheme={uiTheme} net={net} kind={measureKind} picks={measurePicks} />}

        <div className="flex-1 flex flex-row relative min-h-0" ref={containerRef}>
          <div ref={canvasPaneRef} style={{ width: show3D ? `${splitRatio * 100}%` : '100%' }} className="relative h-full">
            <Canvas2D 
              net={net} onAddFaces={handleAddFaces}
              onSelectConnection={handleSelectConnection} onSelectHingesOfKind={handleSelectHingesOfKind} onPickNet={activeTool === 'magnet' && magnetMode === 'auto' ? setNetToFold : null} selectedConnectionIds={selectedConnIds}
              activeShape={activeShape} activeTemplate={activeTemplate} faceColorOverrides={faceColorOverrides}
              selectedFaceIds={selectedFaceIds} onSelectionChange={handleSelectionChange}
              onMoveFaces={handleMoveFaces} onRotateFaces={handleRotateFaces}
              activeTool={activeTool} linkSource={linkSource} onPickLinkEdge={handlePickLinkEdge} onFlipSelection={handleFlipSelection}
              onBucketPickFace={(faceId) => { setBucketTargetFaceId(faceId); focus3DNetOnFace(faceId); }}
              onMagnetSelect={handleMagnetSelect}
              onMagnetSelectVertex={handleMagnetSelectVertex}
              onRequestSelectTool={() => activateTool('select')}
              onRequestPivotFace={requestPivotFace}
              onShowFaceIn3D={focus3DNetOnFace}
              selectedMagnetEdges={activeTool === 'measure' ? measureMarks.edges2D : displayedMagnetEdges}
              selectedMagnetVertices={activeTool === 'measure' ? measureMarks.vertices2D : displayedMagnetVertices}
              picksMagnetVertices={picksMagnetVertices}
              magnetOptions={magnetOptions} hingeEdges={hingeEdges} blinkingEdges={blinkingEdges}
              cutQuestion={cutQuestion} onChangeCut={changeCut} onCutHinge={handleScissors}
              measureKind={measureKind} measurePicks={measurePicks} onMeasurePick={pickForMeasuring}
              backgroundClickExitsTool={otherSettings.backgroundClickExitsTool}
              onEmptyShortcut={handleEmptySpaceShortcut}
              hoveredFaceId={hoveredFaceId} setHoveredFaceId={setHoveredFaceId}
              hoveredEdge={hoveredEdge} setHoveredEdge={setHoveredEdge}
              theme={themes.canvas2d}
              customBackgroundColor={customThemeColors.canvas2d}
              groupColors={groupColors}
              fitRequest={fitRequest}
              edgeWidth={otherSettings.edgeWidth2D}
              edgeMarkWidth={otherSettings.edgeMarkWidth2D}
              vertexMarkRadius={otherSettings.vertexMarkRadius2D}
            />
            {netToFold && <BusySign uiTheme={uiTheme} />}
            {isCanvasCovered && (
              <div className={`absolute inset-0 z-20 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
                <div className="menu-panel flex h-full items-center justify-center bg-white p-4 text-center text-sm text-gray-500">{t('This step is solved in 3D.')}</div>
              </div>
            )}
          </div>
          
          {show3D && (
            <>
              <div 
                className={`w-1 cursor-col-resize touch-none z-10 relative transition-colors flex items-center justify-center group ${uiTheme === 'dark' ? 'bg-[var(--ui-divider)] hover:bg-slate-400' : 'bg-gray-200 hover:bg-blue-400'}`}
                onMouseDown={e => e.preventDefault()} // no text selection
                onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId); }}
                onPointerMove={handleSplitDrag}
                onLostPointerCapture={handleSplitEnd}
              >
                  <div className={`w-0.5 h-4 rounded transition-colors ${uiTheme === 'dark' ? 'bg-slate-300 group-hover:bg-white' : 'bg-gray-400 group-hover:bg-white'}`} />
              </div>
              <div style={{ flex: 1 }} className="relative h-full min-w-0" inert={asksForCuts}>
                  <Viewer3D 
                    net={visibleNet}
                    selectedConnIds={selectedConnIds}
                    selectedFaceIds={selectedFaceIds}
                    onSelectConnection={handleSelectConnection} onSelectHingesOfKind={handleSelectHingesOfKind} picksWholeNets={activeTool === 'magnet' && magnetMode === 'auto'}
                    onSelectFace={handle3DFaceSelection}
                    onClearSelection={handle3DBackgroundClick}
                    rootId={previewRootId} activeTool={activeTool}
                    selectedMagnetEdges={displayedMagnetEdges}
                    selectedMagnetVertices={activeTool === 'measure' ? measureMarks.vertices3D : displayedMagnetVertices}
                    picksMagnetVertices={picksMagnetVertices}
                    magnetOptions={magnetOptions} hingeEdges={hingeEdges} blinkingEdges={blinkingEdges}
                    onCutHinge={handleScissors}
                    measureKind={measureKind} measurePicks={measurePicks} onMeasurePick={pick => pickForMeasuring({ ...pick, isFrom3D: true })}
                    linkSource={linkSource}
                    onPickLinkEdge={edge => handlePickLinkEdge(edge, true)}
                    onMagnetSelect={handleMagnetSelect}
                    onMagnetSelectVertex={(faceId, vertexIndex) => (activeTool === 'measure' ? pickForMeasuring({ faceId, vertexIndex, isFrom3D: true }) : handleMagnetSelectVertex(faceId, vertexIndex))}
                    onEmptyShortcut={handleEmptySpaceShortcut}
                    onRequestPivotFace={requestPivotFace}
                    pivotRequest={pivotRequest}
                    magnetGuidePreview={otherSettings.showMagnetGuides ? magnetPreviewState?.preview || null : null}
                    selectedMagnetGuideIndex={selectedMagnetPreviewIndex}
                    onSelectMagnetGuideIndex={index => setSelectedMagnetPreviewIndex(index)}
                    hoveredFaceId={hoveredFaceId} setHoveredFaceId={setHoveredFaceId}
                    hoveredEdge={hoveredEdge} setHoveredEdge={setHoveredEdge}
                    backgroundTheme={themes.view3d}
                    customBackgroundColor={customThemeColors.view3d}
                    faceColors={groupColors}
                    fitRequest={fitRequest}
                    edgeWidth={otherSettings.edgeWidth3D}
                    edgeMarkRadius={otherSettings.edgeMarkRadius}
                    vertexMarkRadius={otherSettings.vertexMarkRadius}
                    marksThroughFaces={otherSettings.marksThroughFaces}
                    pivotInCentroid={otherSettings.pivotInCentroid}
                    isFrozenRef={isSplitMovingRef}
                  />
                  {netToFold && <BusySign uiTheme={uiTheme} />}
              </div>
            </>
          )}
        </div>

        {showBottomBar && (
          <div className={`h-14 border-t flex items-center overflow-hidden px-4 shadow-[0_-2px_10px_rgba(0,0,0,0.05)] z-20 justify-between shrink-0 ${uiTheme === 'dark' ? 'ui-theme-dark bg-[var(--ui-panel)] border-[color:var(--ui-border)] text-[color:var(--ui-text)]' : 'bg-white border-gray-200'}`}>
            <div className="flex items-center gap-6">
              {selectedConnIds.size > 0 && activeTool === 'select' ? (
                <>
                   <span className="text-sm font-bold text-gray-600">{t('Fold Angle')} {selectedConnIds.size > 1 && `(${selectedConnIds.size})`}</span>
                   <div className="flex items-center gap-2">
                      <input 
                        type="range" 
                        min="-180" max="180" step="any"
                        value={displayFoldAngle} 
                        onPointerUp={handleFoldCommit} 
                        onChange={(e) => handleFoldChange(parseFloat(e.target.value))} 
                        className="w-48 accent-blue-600"
                      />
                     <div className={`flex items-center rounded px-2 py-1 border ${uiTheme === 'dark' ? 'bg-[var(--ui-subtle)] border-[color:var(--ui-border)]' : 'bg-gray-100 border-gray-200'}`}>
                          <MathInput 
                            value={displayFoldAngle}
                            onChange={handleFoldChange}
                            onCommit={handleFoldCommit}
                            onConfirm={handleFoldConfirm}
                            className="w-44"
                          />
                          <span className="text-xs text-gray-500 ml-1 mr-2">{t('deg')}</span>
                          <button 
                              className="p-1 text-gray-400 hover:text-blue-600 border-l border-gray-200"
                              onClick={() => setShowCalculator(true)}
                              title={t('Open Calculator')}
                          >
                            <Calculator size={14} />
                          </button>
                          {displayedConnection && <CopyAngleButton connection={displayedConnection} />}
                      </div>
                   </div>
                </>
              ) : selectedFaceIds.size > 0 && activeTool === 'rotate' ? (
                <>
                   <span className="text-sm font-bold text-purple-600">{t('Rotation')}</span>
                   <div className="flex items-center gap-2">
                      <input 
                        type="range" 
                        min="-180" max="180" step="any"
                        value={currentRotationDeg % 360} 
                        onPointerUp={handleCommitRotation} 
                        onChange={(e) => handleRotateAbs(parseFloat(e.target.value))} 
                        className="w-48 accent-purple-600"
                      />
                      <div className={`flex items-center rounded px-2 py-1 border ${uiTheme === 'dark' ? 'bg-[var(--ui-subtle)] border-[color:var(--ui-border)]' : 'bg-gray-100 border-gray-200'}`}>
                         <MathInput
                            value={currentRotationDeg}
                            onChange={handleRotateAbs}
                            onCommit={handleCommitRotation}
                            className="w-44"
                         />
                         <span className="text-xs text-gray-500 ml-1">{t('deg')}</span>
                      </div>
                   </div>
                   <div className="text-xs text-gray-400 border-l border-gray-300 pl-4 ml-2">
                     {t(useEdgeAlignedRotation && selectedFaceIsIrregular ? 'Arrow Keys align the next edge horizontally' : 'Use Arrow Keys for precision')}
                   </div>
                   {selectedFaceIsIrregular && (
                     <label className="flex items-center gap-2 border-l border-gray-300 pl-4 ml-2 text-xs text-gray-500">
                       <input
                         type="checkbox"
                         checked={useEdgeAlignedRotation}
                         onChange={event => {
                           setUseEdgeAlignedRotation(event.target.checked);
                           event.currentTarget.blur();
                         }}
                         className="h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
                       />
                       <span>{t('Align arrows to edges')}</span>
                     </label>
                   )}
                </>
              ) : null}
            </div>
            <div className="text-xs text-gray-400 flex gap-4">
               <span>{t('{n} Faces', { n: Object.keys(net.faces || {}).length })}</span>
               <span>{t('{n} Connections', { n: net.connections?.length || 0 })}</span>
            </div>
          </div>
        )}
      </div>

      {showCalculator && (
        <CalculatorPopup 
           initialExpression={getAngleExpression(displayedConnection)}
           isAngle
           uiTheme={uiTheme}
           onClose={() => setShowCalculator(false)}
           onApply={(val, exact) => { 
             if (selectedConnIds.size === 0) return;
             // Directly push history with new state to avoid race condition with state updates
             const folded = withFoldAngle(val, exact);
             if (!refusesFold(folded)) pushHistory(folded);
           }}
        />
      )}

      {isBucket && (
        <div className="absolute left-12 top-[8.5rem] z-40">
          <ColorPickerPopup
            uiTheme={uiTheme}
            color={bucketTargetFaceId ? net.faces[bucketTargetFaceId]?.def.color : undefined}
            onChange={previewBucketColor}
            onCommit={commitBucketColor}
            onClose={() => { setActiveTool('select'); setBucketTargetFaceId(null); }}
          />
        </div>
      )}
      
      {showPrintModal && (
         <PrintModal 
            net={net}
            selectedFaceIds={selectedFaceIds}
            uiTheme={uiTheme}
            paperTheme={themes.printPaper}
            customPaperColor={customThemeColors.printPaper}
            onClose={() => setShowPrintModal(false)}
         />
      )}

      {showExportMeshModal && (
        <ExportMeshModal
          uiTheme={uiTheme}
          selectedFaceCount={selectedFaceIds.size}
          totalFaceCount={Object.keys(net.faces).length}
          onClose={() => setShowExportMeshModal(false)}
          onExportVertices={exportMeshVerticesCsv}
          onExportIndices={exportMeshIndicesCsv}
          onExportExact={exportExactMesh}
        />
      )}

      {rearrangement?.net === net && (
        <UnfoldDialog
          uiTheme={uiTheme}
          title={t('Rearrange Nets')}
          subtitle={t('The same shape in 3D, cut into other nets.')}
          actionLabel={t('Rearrange')}
          source={rearrangement.source}
          onClose={() => setRearrangement(null)}
          onUse={applyRearrangement}
          allowsTouching={otherSettings.searchAllowsTouchingNets}
          onAllowsTouchingChange={allowed => handleOtherSettingChange('searchAllowsTouchingNets', allowed)}
        />
      )}

      {importFiles && (
        <ImportMeshModal
          uiTheme={uiTheme}
          files={importFiles}
          onFilesChange={setImportFiles}
          onClose={() => setImportFiles(null)}
          onImport={addImportedNet}
          allowsTouching={otherSettings.searchAllowsTouchingNets}
          onAllowsTouchingChange={allowed => handleOtherSettingChange('searchAllowsTouchingNets', allowed)}
        />
      )}

      {showTutorial && (
        <Suspense fallback={null}>
          <Tutorial
            state={{ net, activeTool, activeShape, show3D, showNetGroups, isPrinting: showPrintModal, isExporting: showExportMeshModal }}
            uiTheme={uiTheme}
            language={language}
            onLanguageChange={next => handleOtherSettingChange('language', next)}
            shortcuts={shortcuts}
            onScene={showTutorialScene}
            onClose={closeTutorial}
          />
        </Suspense>
      )}

      {asksToFoldRing && ringFold && (
        <MessageDialog
          uiTheme={uiTheme}
          message={t('The shape is not determined yet, more angles can be chosen: {n}. If you fold it now, the remaining hinges turn as little as possible.', { n: ringAnglesLeft })}
          onClose={() => setAsksToFoldRing(false)}
          action={{ label: t('Fold Anyway'), closeLabel: t('Choose More Hinges'), onConfirm: () => confirmRingFold(true) }}
        />
      )}
      {message !== null && <MessageDialog uiTheme={uiTheme} message={message} onClose={() => setMessage(null)} />}
    </div>
  );
};

export default App;
