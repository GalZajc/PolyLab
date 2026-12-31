import React, { useEffect, useRef, useState } from 'react';
import { FaceDefinition, ShapeType } from '../types';
import { MagnetMode, MeasureKind, ToolName } from '../types';
import {
  Download,
  Upload,
  MousePointer2,
  Settings,
  X,
  Link,
  FlipHorizontal,
  RotateCw,
  Lasso,
  Magnet,
  PaintBucket,
  Printer,
  ChevronDown,
  Plus
} from 'lucide-react';
import {
  catalanShapePresets,
  createKiteFaceDefinition,
  createParallelogramFaceDefinition,
  createSymmetricPentagonFaceDefinition,
  createTrapezoidFaceDefinition,
  createTriangleFaceDefinition,
  getShapeDefinition
} from '../utils/math';
import { MenuPanel } from './MenuPanel';
import { ShapeBuilderPopup } from './ShapeBuilderPopup';
import { SettingsPopup } from './SettingsPopup';
import { ShortcutAction, ShortcutDefinition } from '../utils/shortcuts';
import { OtherSettings } from '../utils/settings';
import { t, TextKey } from '../utils/i18n';

interface ToolbarProps {
  activeShape: ShapeType | null;
  onSelectShape: (type: ShapeType | null) => void;
  onSelectFaceDefinition: (definition: FaceDefinition) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onExportMesh: () => void;
  onLoad: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onImportMesh: () => void;
  onRearrangeNets: () => void;
  loadInputRef?: React.RefObject<HTMLInputElement | null>;

  activeTool: ToolName;
  onSelectTool: (tool: ToolName) => void;
  magnetMode: MagnetMode;
  onSelectMagnetMode: (mode: MagnetMode) => void;
  measureKind: MeasureKind;
  onSelectMeasureKind: (kind: MeasureKind) => void;
  onEscapeAction: () => void;

  onImportShape: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPrint: () => void;
  uiTheme: 'light' | 'dark';
  shortcutTitles: Record<ShortcutAction, string>;
  shortcuts: Record<ShortcutAction, ShortcutDefinition>;
  shortcutError: string | null;
  onShortcutChange: (action: ShortcutAction, shortcut: ShortcutDefinition) => boolean;
  themes: {
    ui: 'light' | 'dark' | 'custom';
    canvas2d: 'light' | 'dark' | 'custom';
    view3d: 'light' | 'dark' | 'custom';
    printPaper: 'light' | 'dark' | 'custom';
  };
  onThemeChange: (key: 'ui' | 'canvas2d' | 'view3d' | 'printPaper', value: 'light' | 'dark' | 'custom') => void;
  customThemeColors: {
    ui: string;
    canvas2d: string;
    view3d: string;
    printPaper: string;
  };
  onCustomThemeColorChange: (key: 'ui' | 'canvas2d' | 'view3d' | 'printPaper', value: string) => void;
  otherSettings: OtherSettings;
  onOtherSettingChange: <K extends keyof OtherSettings>(key: K, value: OtherSettings[K]) => void;
  onStartTutorial: () => void;
}

const OUTLINE_WIDTH = 1.25; // of the shapes on the buttons

const DefinitionIcon: React.FC<{ definition: FaceDefinition; className?: string }> = ({ definition, className }) => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  definition.vertices.forEach(vertex => {
    minX = Math.min(minX, vertex.x);
    maxX = Math.max(maxX, vertex.x);
    minY = Math.min(minY, vertex.y);
    maxY = Math.max(maxY, vertex.y);
  });

  const pad = 1.5;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;
  const points = definition.vertices.map(vertex => `${vertex.x},${vertex.y}`).join(' ');

  return (
    <svg
      viewBox={`${minX - pad} ${minY - pad} ${width} ${height}`}
      className={`shape-icon ${className ?? ''}`}
      fill={definition.color}
      strokeWidth={OUTLINE_WIDTH}
      preserveAspectRatio="xMidYMid meet"
    >
      <polygon points={points} vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

const PolygonIcon: React.FC<{ type: ShapeType; className?: string }> = ({ type, className }) => (
  <DefinitionIcon definition={getShapeDefinition(type)} className={className} />
);

const NgonIcon: React.FC<{ className?: string }> = ({ className }) => {
  const points = '12,2 19.8,5.8 22,14.5 17,22 7,22 2,14.5 4.2,5.8';
  return (
    <svg viewBox="0 0 24 24" className={`shape-icon ${className ?? ''}`} strokeWidth={OUTLINE_WIDTH}>
      <polygon points={points} fill="#cffafe" />
      <text x="12" y="15" textAnchor="middle" fill="#334155" stroke="none" fontSize="10" fontWeight="bold" fontFamily="sans-serif">n</text>
    </svg>
  );
};

const CatalanIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={`shape-icon ${className ?? ''}`} strokeWidth={OUTLINE_WIDTH}>
    <polygon points="12,2 21,12 12,22 3,12" fill="#fcd34d" />
    <text x="12" y="15" textAnchor="middle" fill="#334155" stroke="none" fontSize="10" fontWeight="bold" fontFamily="sans-serif">C</text>
  </svg>
);

const TooltipBubble: React.FC<{ text: string }> = ({ text }) => (
  <span className="pointer-events-none absolute left-full top-1/2 z-[70] ml-2 -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-none group-hover:opacity-100">
    {text}
  </span>
);

const CustomShapeIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={`shape-icon ${className ?? ''}`} strokeWidth={OUTLINE_WIDTH}>
    <path d="M3 10 L12 3 L21 10 V21 H3 Z" fill="#fbcfe8" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M12 17 V9" stroke="#334155" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M9 12 L12 9 L15 12" stroke="#334155" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ShapeButton: React.FC<{
  type: ShapeType;
  active: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  title: string;
  icon?: React.ReactNode;
}> = ({ type, active, onClick, title, icon }) => (
  <button
    onClick={event => {
      event.currentTarget.blur();
      onClick(event);
    }}
    className={`group relative my-0.5 flex h-[34px] w-[34px] shrink-0 select-none items-center justify-center rounded border shadow transition-colors ${
      active ? 'bg-blue-100 border-blue-500 text-blue-700' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-600'
    }`}
    aria-label={title}
  >
    <div className="pointer-events-none flex h-[26px] w-[26px] items-center justify-center">
      {icon ? icon : <PolygonIcon type={type} className="h-full w-full" />}
    </div>
    <TooltipBubble text={title} />
  </button>
);

const MeasureIcon: React.FC<{ kind: MeasureKind }> = ({ kind }) => (
  <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {kind === 'distance' && ( // a tape measure, pulled out
      <>
        <path d="M2 19.5V9a5.5 5.5 0 0 1 5.5-5.5h1A5.5 5.5 0 0 1 14 9v10.5z" />
        <circle cx="8" cy="10.5" r="2.5" />
        <path d="M14 15h8M14 19.5h8M22 14v7.5M17 15v2M19.5 15v2" />
      </>
    )}
    {(kind === 'edgeAngle' || kind === 'vertexAngle') && (
      <>
        <path d="M21 19.5H4L14.5 4.5M11 19.5a7 7 0 0 0-3-5.7" />
        {kind === 'vertexAngle' && <path d="M21 19.5h0M4 19.5h0M14.5 4.5h0" strokeWidth="5.5" />}
      </>
    )}
    {kind === 'faceAngle' && <path d="M12 7.5L2.5 3v13.5L12 21zM12 7.5L21.5 3v13.5L12 21z" />}
  </svg>
);

const MEASURE_TOOLS: { kind: MeasureKind; title: TextKey; shortcutAction: ShortcutAction }[] = [
  { kind: 'distance', title: 'Measure Distance', shortcutAction: 'distanceTool' },
  { kind: 'edgeAngle', title: 'Measure Angle: 2 Edges', shortcutAction: 'edgeAngleTool' },
  { kind: 'vertexAngle', title: 'Measure Angle: 3 or 4 Vertices', shortcutAction: 'vertexAngleTool' },
  { kind: 'faceAngle', title: 'Measure Angle: 2 Faces', shortcutAction: 'faceAngleTool' }
];

const ToolButton: React.FC<{
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  title: string;
  hidesTooltip?: boolean;
}> = ({ icon, active, onClick, title, hidesTooltip = false }) => (
  <button
    onClick={event => {
      event.currentTarget.blur();
      onClick();
    }}
    className={`group relative my-0.5 flex h-[34px] w-[34px] shrink-0 select-none items-center justify-center rounded border shadow transition-colors ${
      active ? 'bg-purple-100 border-purple-500 text-purple-700' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-600'
    }`}
    aria-label={title}
  >
    {icon}
    {!hidesTooltip && <TooltipBubble text={title} />}
  </button>
);

export const Toolbar: React.FC<ToolbarProps> = ({
  activeShape,
  onSelectShape,
  onSelectFaceDefinition,
  onSave,
  onSaveAs,
  onExportMesh,
  onLoad,
  onImportMesh,
  onRearrangeNets,
  loadInputRef,
  activeTool,
  onSelectTool,
  magnetMode,
  onSelectMagnetMode,
  measureKind,
  onSelectMeasureKind,
  onEscapeAction,
  onImportShape,
  onPrint,
  uiTheme,
  shortcutTitles,
  shortcuts,
  shortcutError,
  onShortcutChange,
  themes,
  onThemeChange,
  customThemeColors,
  onCustomThemeColorChange,
  otherSettings,
  onOtherSettingChange,
  onStartTutorial
}) => {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [showNgonInput, setShowNgonInput] = useState(false);
  const [showCatalanMenu, setShowCatalanMenu] = useState(false);
  const [showMagnetMenu, setShowMagnetMenu] = useState(false);
  const [showSaveMenu, setShowSaveMenu] = useState(false);
  const [showOpenMenu, setShowOpenMenu] = useState(false);
  const [showLinkMenu, setShowLinkMenu] = useState(false);
  const [showBucketMenu, setShowBucketMenu] = useState(false);
  const [bucketTool, setBucketTool] = useState<'bucket' | 'bucketFace'>('bucket'); // the variant used last
  const [showMoreTools, setShowMoreTools] = useState(false);
  const [linkTool, setLinkTool] = useState<'link' | 'linkNets'>('link'); // the variant used last
  const [ngonValue, setNgonValue] = useState('7');
  const [builderKind, setBuilderKind] = useState<'triangle' | 'kite' | 'trapezoid' | 'parallelogram' | 'pentagon' | null>(null);
  const [builderTop, setBuilderTop] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  // In a low window the wheel moves the buttons. The bar itself is not a scroll container, because that would clip the menus beside it.
  const scrollButtons = (delta: number) => {
    const bar = toolbarRef.current;
    const buttons = buttonsRef.current;
    if (!bar || !buttons) return;
    const { paddingTop, paddingBottom } = getComputedStyle(bar);
    const available = bar.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    const maxScroll = Math.max(0, buttons.offsetHeight - available);
    setScrollTop(current => Math.max(0, Math.min(maxScroll, current + delta)));
  };

  useEffect(() => {
    const observer = new ResizeObserver(() => scrollButtons(0));
    observer.observe(toolbarRef.current!);
    observer.observe(buttonsRef.current!);
    return () => observer.disconnect();
  }, []);

  const closeMenus = () => {
    setShowNgonInput(false);
    setShowCatalanMenu(false);
    setShowMagnetMenu(false);
    setShowSaveMenu(false);
    setShowOpenMenu(false);
    setShowLinkMenu(false);
    setShowBucketMenu(false);
    setShowMoreTools(false);
    setBuilderKind(null);
    setShowSettings(false);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      closeMenus();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (toolbarRef.current?.contains(event.target as Node)) return;
      closeMenus();
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  useEffect(() => {
    if (activeTool === 'link' || activeTool === 'linkNets') setLinkTool(activeTool);
    if (activeTool === 'bucket' || activeTool === 'bucketFace') setBucketTool(activeTool);
  }, [activeTool]);

  const previewDefinitions = {
    triangle: createTriangleFaceDefinition(3, 4, 5, '#f59e0b'),
    kite: createKiteFaceDefinition(0.7, 1, 72, '#8b5cf6'),
    trapezoid: createTrapezoidFaceDefinition(0.8, 1.2, 0.8, 0.2, '#fb7185'),
    parallelogram: createParallelogramFaceDefinition(1, 0.8, 65, '#2dd4bf'),
    pentagon: createSymmetricPentagonFaceDefinition(0.8, 1.2, 0.45, 0.6, '#38bdf8')
  };

  const handleNgonClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.blur();
    closeMenus();
    setShowNgonInput(true);
  };

  const submitNgon = () => {
    const parsedValue = Number.parseInt(ngonValue, 10);
    if (parsedValue >= 3 && parsedValue <= 50) {
      onSelectShape(`ngon-${parsedValue}`);
      onSelectTool('select');
      closeMenus();
    }
  };

  const handleShapeSelect = (type: ShapeType) => {
    onSelectShape(type);
    onSelectTool('select');
    closeMenus();
  };

  const handleFaceDefinitionSelect = (definition: FaceDefinition | null) => {
    if (!definition) return;
    onSelectFaceDefinition(definition);
    onSelectTool('select');
    closeMenus();
  };

  const withShortcut = (title: TextKey, action?: ShortcutAction) =>
    action ? `${t(title)} (${shortcutTitles[action]})` : t(title);

  const withFixedShortcut = (title: TextKey, label?: string) =>
    label ? `${t(title)} (${label})` : t(title);

  const handleToolButtonClick = (tool: ToolName) => {
    if (activeTool === tool) {
      closeMenus();
      onEscapeAction();
      return;
    }
    closeMenus();
    onSelectTool(tool);
  };

  const magnetModeOptions: { mode: MagnetMode; title: TextKey; shortcutAction: ShortcutAction }[] = [
    { mode: 'regular', title: 'Regular Magnet', shortcutAction: 'magnetTool' },
    { mode: 'vertex', title: 'Hinges + Vertices', shortcutAction: 'magnetVertexTool' },
    { mode: 'edge', title: 'Hinges + Edges', shortcutAction: 'magnetEdgeTool' },
    { mode: 'equal', title: 'Equal Hinge Angles', shortcutAction: 'magnetEqualTool' }
  ];

  const linkOptions: { tool: 'link' | 'linkNets'; title: TextKey; shortcutAction: ShortcutAction }[] = [
    { tool: 'link', title: 'Glue Nets', shortcutAction: 'linkTool' },
    { tool: 'linkNets', title: 'Link, Separate in 2D', shortcutAction: 'linkNetsTool' }
  ];

  const bucketOptions: { tool: 'bucket' | 'bucketFace'; title: TextKey; shortcutAction: ShortcutAction }[] = [
    { tool: 'bucket', title: 'All Congruent Faces', shortcutAction: 'bucketTool' },
    { tool: 'bucketFace', title: 'Only One Face', shortcutAction: 'bucketFaceTool' }
  ];

  const activeMagnetOption = magnetModeOptions.find(option => option.mode === magnetMode) || magnetModeOptions[0];

  return (
    <>
      <div
        ref={toolbarRef}
        onWheel={event => { if (!(event.target as Element).closest('.menu-panel')) scrollButtons(event.deltaY); }}
        className={`relative z-30 flex h-full w-12 shrink-0 select-none flex-col items-center overflow-visible border-r py-2.5 ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-subtle)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-gray-100'}`}
      >
      <div ref={buttonsRef} style={{ marginTop: -scrollTop }} className="flex min-h-full w-full shrink-0 flex-col items-center">
        <button
          onClick={event => {
            event.currentTarget.blur();
            if (activeTool === 'select' && !activeShape) {
              onEscapeAction();
              return;
            }
            onSelectShape(null);
            onSelectTool('select');
          }}
          className={`group relative mb-2 rounded p-2 ${activeTool === 'select' && !activeShape ? 'bg-blue-200 text-blue-800' : 'hover:bg-gray-200 text-gray-600'}`}
          aria-label={withShortcut('Select Mode / Cancel', 'cancel')}
        >
          <MousePointer2 size={20} />
          <TooltipBubble text={withShortcut('Select Mode / Cancel', 'cancel')} />
        </button>

        <div className="mb-1.5 w-8 border-b border-gray-300" />

        <ToolButton title={withShortcut('Lasso Select', 'lassoTool')} active={activeTool === 'lasso'} onClick={() => handleToolButtonClick('lasso')} icon={<Lasso size={22} />} />
        <div className="relative">
          <ToolButton title={withShortcut(linkTool === 'link' ? 'Glue Nets (Select 2 edges)' : 'Link Nets, Separate in 2D (Select 2 edges)', linkTool === 'link' ? 'linkTool' : 'linkNetsTool')} active={activeTool === 'link' || activeTool === 'linkNets'} onClick={() => handleToolButtonClick(linkTool)} icon={<Link size={22} />} />
          <button
            type="button"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showLinkMenu;
              closeMenus();
              setShowLinkMenu(shouldOpen);
            }}
            className="absolute bottom-0 right-0 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm hover:bg-gray-100"
            aria-label={t('Open Link Modes')}
          >
            <ChevronDown size={9} />
          </button>
          {showLinkMenu && (
            <MenuPanel className={`top-0 w-60 rounded-xl border p-2 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 px-2 pt-1 text-xs font-semibold text-gray-500">{t('Link Modes')}</div>
              <div className="space-y-1">
                {linkOptions.map(option => (
                  <button
                    key={option.tool}
                    type="button"
                    onClick={() => {
                      closeMenus();
                      onSelectTool(option.tool);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                      linkTool === option.tool ? 'bg-blue-100 text-blue-700' : 'menu-hover text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <span>{t(option.title)}</span>
                    <span className="text-[11px] text-gray-500">{shortcutTitles[option.shortcutAction]}</span>
                  </button>
                ))}
              </div>
            </MenuPanel>
          )}
        </div>
        <ToolButton title={withShortcut('Rotate Tool (Select face)', 'rotateTool')} active={activeTool === 'rotate'} onClick={() => handleToolButtonClick('rotate')} icon={<RotateCw size={22} />} />
        <ToolButton title={withShortcut('Reflect Selection', 'reflectTool')} active={activeTool === 'flip'} onClick={() => handleToolButtonClick('flip')} icon={<FlipHorizontal size={22} />} />
        <div className="relative">
          <ToolButton title={withShortcut(activeMagnetOption.title, activeMagnetOption.shortcutAction)} active={activeTool === 'magnet'} onClick={() => {
            if (activeTool === 'magnet') {
              closeMenus();
              onEscapeAction();
              return;
            }
            closeMenus();
            onSelectMagnetMode(magnetMode);
          }} icon={<Magnet size={22} />} />
          <button
            type="button"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showMagnetMenu;
              closeMenus();
              setShowMagnetMenu(shouldOpen);
            }}
            className="absolute bottom-0 right-0 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm hover:bg-gray-100"
            aria-label={t('Open Magnet Modes')}
          >
            <ChevronDown size={9} />
          </button>
          {showMagnetMenu && (
            <MenuPanel className={`top-0 w-64 rounded-xl border p-2 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 px-2 pt-1 text-xs font-semibold text-gray-500">{t('Magnet Modes')}</div>
              <div className="space-y-1">
                {magnetModeOptions.map(option => (
                  <button
                    key={option.mode}
                    type="button"
                    onClick={() => {
                      onSelectMagnetMode(option.mode);
                      closeMenus();
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                      magnetMode === option.mode ? 'bg-blue-100 text-blue-700' : 'menu-hover text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <span>{t(option.title)}</span>
                    <span className="text-[11px] text-gray-500">{shortcutTitles[option.shortcutAction]}</span>
                  </button>
                ))}
              </div>
            </MenuPanel>
          )}
        </div>
        <div className="relative">
          <ToolButton title={withShortcut(bucketTool === 'bucket' ? 'Color Bucket' : 'Color One Face', bucketTool === 'bucket' ? 'bucketTool' : 'bucketFaceTool')} active={activeTool === 'bucket' || activeTool === 'bucketFace'} onClick={() => handleToolButtonClick(activeTool === 'bucket' || activeTool === 'bucketFace' ? activeTool : bucketTool)} icon={<PaintBucket size={20} />} />
          <button
            type="button"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showBucketMenu;
              closeMenus();
              setShowBucketMenu(shouldOpen);
            }}
            className="absolute bottom-0 right-0 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm hover:bg-gray-100"
            aria-label={t('Open Color Modes')}
          >
            <ChevronDown size={9} />
          </button>
          {showBucketMenu && (
            <MenuPanel className={`top-0 w-60 rounded-xl border p-2 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 px-2 pt-1 text-xs font-semibold text-gray-500">{t('Color Modes')}</div>
              <div className="space-y-1">
                {bucketOptions.map(option => (
                  <button
                    key={option.tool}
                    type="button"
                    onClick={() => {
                      closeMenus();
                      onSelectTool(option.tool);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                      bucketTool === option.tool ? 'bg-blue-100 text-blue-700' : 'menu-hover text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <span>{t(option.title)}</span>
                    <span className="text-[11px] text-gray-500">{shortcutTitles[option.shortcutAction]}</span>
                  </button>
                ))}
              </div>
            </MenuPanel>
          )}
        </div>

        {/* Tools that are used less often. A new one goes into this menu. */}
        <div className="relative">
          <ToolButton title={t('More Tools')} active={activeTool === 'measure'} hidesTooltip={showMoreTools} onClick={() => {
            const shouldOpen = !showMoreTools;
            closeMenus();
            setShowMoreTools(shouldOpen);
          }} icon={<Plus size={22} />} />
          {showMoreTools && (
            <MenuPanel className={`top-0 flex w-max max-w-[11rem] flex-wrap gap-x-1 !overflow-visible rounded-xl border px-1.5 py-1 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              {MEASURE_TOOLS.map(({ kind, title, shortcutAction }) => {
                const isActive = activeTool === 'measure' && measureKind === kind;
                return (
                  <ToolButton key={kind} title={withShortcut(title, shortcutAction)} active={isActive} icon={<MeasureIcon kind={kind} />} onClick={() => {
                    closeMenus();
                    if (isActive) onEscapeAction();
                    else onSelectMeasureKind(kind);
                  }} />
                );
              })}
            </MenuPanel>
          )}
        </div>

        <div className="mb-1.5 mt-1.5 w-8 border-b border-gray-300" />

        {!otherSettings.hideRegularPolygonButtons && (
          <>
            <ShapeButton type="triangle" title={withFixedShortcut('Triangle', '3')} active={activeShape === 'triangle'} onClick={() => handleShapeSelect('triangle')} />
            <ShapeButton type="square" title={withFixedShortcut('Square', '4')} active={activeShape === 'square'} onClick={() => handleShapeSelect('square')} />
            <ShapeButton type="pentagon" title={withFixedShortcut('Pentagon', '5')} active={activeShape === 'pentagon'} onClick={() => handleShapeSelect('pentagon')} />
            <ShapeButton type="hexagon" title={withFixedShortcut('Hexagon', '6')} active={activeShape === 'hexagon'} onClick={() => handleShapeSelect('hexagon')} />
          </>
        )}

        <div className="relative">
          <button
            onClick={handleNgonClick}
            className={`group relative my-0.5 flex h-[34px] w-[34px] shrink-0 select-none items-center justify-center rounded border shadow transition-colors ${
              activeShape && activeShape.startsWith('ngon') ? 'bg-blue-100 border-blue-500 text-blue-700' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-600'
            }`}
            aria-label={withFixedShortcut('Custom N-gon', '7-9')}
          >
            <NgonIcon className="h-[26px] w-[26px]" />
            <TooltipBubble text={withFixedShortcut('Custom N-gon', '7-9')} />
          </button>

          {showNgonInput && (
            <MenuPanel className={`top-0 w-48 rounded-lg border p-3 shadow-xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700">{t('Sides (3-50)')}</span>
                <button onClick={() => setShowNgonInput(false)} className="text-gray-400 hover:text-gray-600">
                  <X size={14} />
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={ngonValue}
                  min={3}
                  max={50}
                  onChange={event => setNgonValue(event.target.value)}
                  onBlur={event => {
                    const parsedValue = Number.parseInt(event.target.value, 10);
                    setNgonValue(Number.isFinite(parsedValue) ? String(parsedValue) : '7');
                  }}
                  className={`w-full rounded border px-2 py-1 text-sm outline-none focus:border-blue-500 ${uiTheme === 'dark' ? 'border-[color:var(--ui-field-border)] bg-[var(--ui-surface)] text-[color:var(--ui-text)]' : 'border-gray-300 bg-white text-gray-900'}`}
                  autoFocus
                  onKeyDown={event => event.key === 'Enter' && submitNgon()}
                />
                <button onClick={submitNgon} className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700">
                  {t('OK')}
                </button>
              </div>
            </MenuPanel>
          )}
        </div>

        {previewDefinitions.triangle && (
          <ShapeButton
            type="triangle-builder"
            title={t('Arbitrary Triangle')}
            active={false}
            onClick={event => {
              closeMenus();
              setBuilderKind('triangle');
              setBuilderTop(event.currentTarget.offsetTop);
            }}
            icon={<DefinitionIcon definition={previewDefinitions.triangle} className="h-full w-full" />}
          />
        )}
        {previewDefinitions.kite && (
          <ShapeButton
            type="kite-builder"
            title={t('Deltoid / Kite')}
            active={false}
            onClick={event => {
              closeMenus();
              setBuilderKind('kite');
              setBuilderTop(event.currentTarget.offsetTop);
            }}
            icon={<DefinitionIcon definition={previewDefinitions.kite} className="h-full w-full" />}
          />
        )}
        {previewDefinitions.trapezoid && (
          <ShapeButton
            type="trapezoid-builder"
            title={t('Trapezoid')}
            active={false}
            onClick={event => {
              closeMenus();
              setBuilderKind('trapezoid');
              setBuilderTop(event.currentTarget.offsetTop);
            }}
            icon={<DefinitionIcon definition={previewDefinitions.trapezoid} className="h-full w-full" />}
          />
        )}
        {previewDefinitions.parallelogram && (
          <ShapeButton
            type="parallelogram-builder"
            title={t('Parallelogram')}
            active={false}
            onClick={event => {
              closeMenus();
              setBuilderKind('parallelogram');
              setBuilderTop(event.currentTarget.offsetTop);
            }}
            icon={<DefinitionIcon definition={previewDefinitions.parallelogram} className="h-full w-full" />}
          />
        )}
        {previewDefinitions.pentagon && (
          <ShapeButton
            type="pentagon-builder"
            title={t('Symmetric Pentagon')}
            active={false}
            onClick={event => {
              closeMenus();
              setBuilderKind('pentagon');
              setBuilderTop(event.currentTarget.offsetTop);
            }}
            icon={<DefinitionIcon definition={previewDefinitions.pentagon} className="h-full w-full" />}
          />
        )}

        <div>
          <button
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showCatalanMenu;
              closeMenus();
              setShowCatalanMenu(shouldOpen);
            }}
            className="group relative my-0.5 flex h-[34px] w-[34px] shrink-0 select-none items-center justify-center rounded border border-gray-200 bg-white text-gray-600 shadow transition-colors hover:bg-gray-50"
            aria-label={t('Catalan Solid Face Presets')}
          >
            <CatalanIcon className="h-[26px] w-[26px]" />
            <TooltipBubble text={t('Catalan Solid Face Presets')} />
          </button>
        </div>

        {showCatalanMenu && (
          <MenuPanel className={`bottom-3 w-64 rounded-xl border p-3 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
            <div className="mb-2 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-gray-800">{t('Catalan Faces')}</div>
                <div className="text-[11px] text-gray-500">{t('Preset face polygons for classic Catalan solids.')}</div>
              </div>
              <button onClick={() => setShowCatalanMenu(false)} className="text-gray-400 hover:text-gray-600">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-1">
              {catalanShapePresets.map(preset => {
                const definition = preset.create();
                if (!definition) return null;
                return (
                  <button
                    key={preset.id}
                    onClick={() => handleFaceDefinitionSelect(definition)}
                    className="menu-hover flex w-full items-center gap-3 rounded-lg border border-gray-200 px-2 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                    title={t(preset.title)}
                  >
                    <div className="h-8 w-8 shrink-0 text-gray-600">
                      <DefinitionIcon definition={definition} className="h-full w-full" />
                    </div>
                    <span className="leading-tight">{t(preset.title)}</span>
                  </button>
                );
              })}
            </div>
          </MenuPanel>
        )}

        <label className="group relative my-0.5 flex h-[34px] w-[34px] shrink-0 cursor-pointer select-none items-center justify-center rounded border border-gray-200 bg-white text-gray-600 shadow transition-colors hover:bg-gray-50" aria-label={t('Import Custom Shape (CSV/TXT)')}>
          <div className="flex h-[26px] w-[26px] items-center justify-center">
            <CustomShapeIcon className="h-full w-full" />
          </div>
          <input type="file" className="hidden" accept=".csv,.txt,.dat" onChange={onImportShape} />
          <TooltipBubble text={t('Import Custom Shape (CSV/TXT)')} />
        </label>

        <div className="flex-1" />

        <div className="mb-4 w-8 border-b border-gray-300" />

        <button onClick={event => { event.currentTarget.blur(); onPrint(); closeMenus(); }} className="group relative mb-2 rounded p-2 text-gray-600 hover:bg-gray-200" aria-label={withShortcut('Print / Export', 'print')}>
          <Printer size={20} />
          <TooltipBubble text={withShortcut('Print / Export', 'print')} />
        </button>

        <div className="relative mb-2">
          <button onClick={event => { event.currentTarget.blur(); onSave(); closeMenus(); }} className="group relative rounded p-2 text-gray-600 hover:bg-gray-200" aria-label={withShortcut('Save', 'save')}>
            <Download size={20} />
            <TooltipBubble text={withShortcut('Save', 'save')} />
          </button>
          <button
            type="button"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showSaveMenu;
              closeMenus();
              setShowSaveMenu(shouldOpen);
            }}
            className="absolute bottom-0 right-0 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm hover:bg-gray-100"
            aria-label={t('Open Save Menu')}
          >
            <ChevronDown size={9} />
          </button>
          {showSaveMenu && (
            <MenuPanel className={`bottom-0 w-52 rounded-xl border p-2 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 px-2 pt-1 text-xs font-semibold text-gray-500">{t('Save Options')}</div>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onSave();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Save')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.save}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSaveAs();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Save As')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.saveAs}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportMesh();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Export Mesh')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.exportMesh}</span>
                </button>
              </div>
            </MenuPanel>
          )}
        </div>
        <div className="relative mb-2">
          <label className="group relative block cursor-pointer rounded p-2 text-gray-600 hover:bg-gray-200" aria-label={withShortcut('Open', 'open')}>
            <Upload size={20} />
            <input ref={loadInputRef} type="file" className="hidden" accept=".json" onChange={onLoad} />
            <TooltipBubble text={withShortcut('Open', 'open')} />
          </label>
          <button
            type="button"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              const shouldOpen = !showOpenMenu;
              closeMenus();
              setShowOpenMenu(shouldOpen);
            }}
            className="absolute bottom-0 right-0 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm hover:bg-gray-100"
            aria-label={t('Open Import Menu')}
          >
            <ChevronDown size={9} />
          </button>
          {showOpenMenu && (
            <MenuPanel className={`bottom-0 w-52 rounded-xl border p-2 shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white'}`}>
              <div className="mb-2 px-2 pt-1 text-xs font-semibold text-gray-500">{t('Open Options')}</div>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    loadInputRef?.current?.click();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Open')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.open}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onImportMesh();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Import Mesh')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.importMesh}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRearrangeNets();
                    closeMenus();
                  }}
                  className="menu-hover flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  <span>{t('Rearrange Nets')}</span>
                  <span className="text-[11px] text-gray-500">{shortcutTitles.rearrangeNets}</span>
                </button>
              </div>
            </MenuPanel>
          )}
        </div>

        <button
          onClick={event => {
            event.currentTarget.blur();
            const shouldOpen = !showSettings;
            closeMenus();
            setShowSettings(shouldOpen);
          }}
          className="group relative mb-2 rounded p-2 text-gray-500 hover:bg-gray-200"
          aria-label={t('Settings')}
        >
          <Settings size={20} />
          <TooltipBubble text={t('Settings')} />
        </button>
        {builderKind && (
          <ShapeBuilderPopup uiTheme={uiTheme} kind={builderKind} top={builderTop} onClose={() => setBuilderKind(null)} onCreate={definition => handleFaceDefinitionSelect(definition)} />
        )}
        {showSettings && (
          <SettingsPopup
            uiTheme={uiTheme}
            shortcuts={shortcuts}
            shortcutError={shortcutError}
            onShortcutChange={onShortcutChange}
            themes={themes}
            onThemeChange={onThemeChange}
              customThemeColors={customThemeColors}
              onCustomThemeColorChange={onCustomThemeColorChange}
              otherSettings={otherSettings}
              onOtherSettingChange={onOtherSettingChange}
              onStartTutorial={() => { closeMenus(); onStartTutorial(); }}
              onClose={() => setShowSettings(false)}
            />
          )}
      </div>
      </div>
    </>
  );
};
