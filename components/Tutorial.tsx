import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { Language, PolyNet } from '../types';
import { t, TextKey } from '../utils/i18n';
import { formatShortcut, ShortcutAction, ShortcutDefinition } from '../utils/shortcuts';
import { getSolid, hasSolid, Solid, SolidName } from '../utils/tutorialSolids';
import { StepProgress, TUTORIAL_STEPS, TutorialState } from '../utils/tutorialSteps';
import { loadTutorialState, saveTutorialState } from '../utils/tutorialState';
import { NetPicture, SolidPicture } from './SolidPicture';

// ---- Parameters ----
const CHECK_INTERVAL = 250; // ms
const WINDOW_MARGIN = 12;   // px
const BOTTOM_BAR_HEIGHT = 56;
const PICTURE_SIZE = 150;

interface TutorialProps {
  state: TutorialState;
  uiTheme: 'light' | 'dark';
  language: Language;
  onLanguageChange: (language: Language) => void;
  shortcuts: Record<ShortcutAction, ShortcutDefinition>;
  /** Puts a net on the canvas and closes the dialogs, or only shows or hides the 3D view. */
  onScene: (net: PolyNet | null, show3D: boolean | undefined) => void;
  onClose: () => void;
}

const FLAGS = [['sl', 'Slovenščina'], ['en', 'English']] as const;
const button = 'rounded-lg px-3 py-1.5 text-sm font-medium';
const plainButton = `${button} menu-hover border border-gray-300 text-gray-700 hover:bg-gray-100`;
const mainButton = `${button} bg-blue-600 text-white hover:bg-blue-700`;
// Focus stays on the canvas, because Enter confirms the magnets.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

const describeFaces = ({ faces }: Solid, name: SolidName) => {
  const names: Record<number, TextKey> = { 3: 'Triangles', 4: name === 'spikedTetrahedron' ? 'Trapezoids' : 'Squares', 5: 'Pentagons', 6: 'Hexagons' };
  const sizes = faces.map(face => face.length);
  return [...new Set(sizes)].sort((a, b) => a - b).map(size => `${t(names[size])}: ${sizes.filter(other => other === size).length}`).join(', ');
};

/** Leads through all tools with small puzzles and looks whether they are solved. It only reads the state of the app and gives it the nets to start with. */
const Tutorial: React.FC<TutorialProps> = ({ state, uiTheme, language, onLanguageChange, shortcuts, onScene, onClose }) => {
  const [stored] = useState(loadTutorialState);
  const [stepIndex, setStepIndex] = useState<number | null>(null); // null = the question at the start
  const [isDone, setIsDone] = useState(false);
  const [hides, setHides] = useState(false);
  const [mark, setMark] = useState<DOMRect | null>(null);
  const [shift, setShift] = useState({ x: 0, y: 0 }); // where the user dragged the window, for all steps
  const [flashes, setFlashes] = useState(false); // until the window is moved, and only when the tutorial begins
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const progressRef = useRef<StepProgress | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const onSceneRef = useRef(onScene);
  onSceneRef.current = onScene;
  const step = stepIndex === null ? null : TUTORIAL_STEPS[stepIndex];
  const netPicture = useMemo(() => step?.netPicture?.(), [step]);
  const continued = TUTORIAL_STEPS.findIndex(other => other.id === stored.step);

  const start = (index: number, isRestart = false) => {
    const next = TUTORIAL_STEPS[index];
    const keeps = !next.scene || (!isRestart && !!next.keeps?.(stateRef.current.net));
    const net = keeps ? stateRef.current.net : next.scene!();
    onScene(keeps ? null : net, next.show3D);
    progressRef.current = { start: net, fewestFaces: Infinity, pressed: new Set(), openSection: null };
    setIsDone(false);
    setMark(null);
    setFlashes(index === 0 && stepIndex === null);
    setStepIndex(index);
    saveTutorialState({ isHidden: hides || index === TUTORIAL_STEPS.length - 1, step: index === TUTORIAL_STEPS.length - 1 ? null : next.id });
  };

  const answerLater = () => {
    if (hides) saveTutorialState({ isHidden: true, step: stored.step });
    onClose();
  };

  // Looks a few times a second instead of after every change, so that it never slows a drag down.
  useEffect(() => {
    if (!step) return;
    let checkedNet: PolyNet | null = null;
    let isSolved = false;
    const findButton = () => (step.button ? document.querySelector(`[aria-label^="${CSS.escape(t(step.button))}"]`) : null);
    // In a low window the toolbar moves with the wheel.
    const button = findButton();
    const { top, bottom } = button?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
    const deltaY = bottom > window.innerHeight ? bottom - window.innerHeight + WINDOW_MARGIN : Math.min(0, top - WINDOW_MARGIN);
    if (deltaY) button?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY }));
    const check = () => {
      const progress = progressRef.current!;
      const current = stateRef.current;
      progress.fewestFaces = Math.min(progress.fewestFaces, Object.keys(current.net.faces).length);
      progress.openSection = document.querySelector('[data-section][aria-expanded="true"]')?.getAttribute('data-section') ?? null;
      if (step.fold || (step.goal && !step.isDone)) {
        if (checkedNet !== current.net) {
          checkedNet = current.net;
          const folded = !isSolved && step.fold?.(current.net);
          if (folded) onSceneRef.current(folded, true);
          isSolved ||= !!folded || hasSolid(current.net, step.goal!);
        }
      } else isSolved = !!step.isDone?.(current, progress);
      if (isSolved) setIsDone(true);
      const rect = findButton()?.getBoundingClientRect() ?? null;
      setMark(before => (before?.x === rect?.x && before?.y === rect?.y ? before : rect));
    };
    const handleClick = (event: MouseEvent) => {
      const text = event.target instanceof Element && event.target.closest('button')?.textContent?.trim();
      if (text === t('Fit')) progressRef.current!.pressed.add('Fit');
    };
    const timer = window.setInterval(check, CHECK_INTERVAL);
    document.addEventListener('click', handleClick, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('click', handleClick, true);
    };
  }, [step, language]);

  const theme = uiTheme === 'dark' ? 'ui-theme-dark' : '';

  if (!step) {
    return (
      <div className={`absolute inset-0 z-[85] flex items-center justify-center bg-black/30 ${theme}`}>
        <div role="dialog" aria-label={t('Learn PolyLab step by step?')} className="menu-panel w-[26rem] max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-2xl">
          <div className="flex items-center justify-between gap-3">
            <span className="text-base font-semibold text-gray-800">{t('Learn PolyLab step by step?')}</span>
            <span className="flex gap-1">
              {FLAGS.map(([key, name]) => (
                <button key={key} type="button" title={name} aria-pressed={language === key} onClick={() => onLanguageChange(key)} className={`rounded p-[3px] ${language === key ? 'outline outline-1 outline-blue-500' : ''}`}>
                  <img src={`./flags/${key}.svg`} alt={name} className="block h-4 w-6 rounded-sm" />
                </button>
              ))}
            </span>
          </div>
          <p>{t('A puzzle for every tool, with Platonic, Archimedean and stranger solids. It takes about 20 minutes. You can stop at any time and continue later.')}</p>
          {Object.keys(state.net.faces).length > 0 && <p>{t('Your nets come back when you close the tutorial.')}</p>}
          <label className="flex items-center gap-2 text-xs text-gray-500">
            <input type="checkbox" checked={hides} onChange={event => setHides(event.target.checked)} />
            {t('Do not show this again (it stays in the settings)')}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={answerLater} className={plainButton}>{t(hides ? 'Close' : 'Later')}</button>
            {continued > 0 && <button type="button" onClick={() => start(0)} className={plainButton}>{t('From the beginning')}</button>}
            <button type="button" autoFocus onClick={event => { event.currentTarget.blur(); start(Math.max(0, continued)); }} className={mainButton}>
              {continued > 0 ? t('Continue with step {n}', { n: continued + 1 }) : t('Start')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isLast = stepIndex === TUTORIAL_STEPS.length - 1;
  const parts = step.text[language].split(/(\{[^}]+\}|<[^>]+>)/);

  return (
    <>
      {mark && !isDone && (
        <div
          className="pointer-events-none fixed z-[84] animate-pulse rounded-lg ring-4 ring-amber-400"
          style={{ left: mark.x, top: mark.y, width: mark.width, height: mark.height }}
        />
      )}
      <div
        role="dialog"
        aria-label={t('Tutorial')}
        onMouseDown={keepFocus}
        className={`menu-panel fixed z-[85] w-[21rem] max-w-[calc(100vw-5rem)] overflow-hidden rounded-xl border border-gray-200 bg-white text-sm text-gray-700 shadow-2xl ${theme} ${flashes ? 'tutorial-flash' : ''}`}
        style={{
          bottom: WINDOW_MARGIN + BOTTOM_BAR_HEIGHT,
          right: WINDOW_MARGIN, // the nets to click are on the left
          translate: `${shift.x}px ${shift.y}px`
        }}
      >
        <div
          className="menu-subtle flex cursor-move touch-none items-center gap-2 border-b border-gray-200 bg-gray-50 px-3 py-2"
          onPointerDown={event => {
            if (event.target instanceof Element && event.target.closest('button')) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { x: event.clientX - shift.x, y: event.clientY - shift.y };
          }}
          onPointerMove={event => {
            if (!dragRef.current) return;
            // The bar it is dragged by never leaves the window.
            const x = Math.max(WINDOW_MARGIN, Math.min(window.innerWidth - WINDOW_MARGIN, event.clientX));
            const y = Math.max(WINDOW_MARGIN, Math.min(window.innerHeight - WINDOW_MARGIN, event.clientY));
            setFlashes(false);
            setShift({ x: x - dragRef.current.x, y: y - dragRef.current.y });
          }}
          onLostPointerCapture={() => { dragRef.current = null; }}
        >
          <span className="min-w-0 flex-1 truncate font-semibold text-gray-800">{step.title[language]}</span>
          <span className="shrink-0 text-xs tabular-nums text-gray-500">{stepIndex! + 1} / {TUTORIAL_STEPS.length}</span>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600" title={t('Close, and continue later')} aria-label={t('Close, and continue later')}><X size={16} /></button>
        </div>
        <div className="h-0.5 bg-blue-600" style={{ width: `${100 * (stepIndex! + 1) / TUTORIAL_STEPS.length}%` }} />
        <div className="px-3 py-2.5">
          <p className="leading-relaxed">
            {parts.map((part, index) => {
              if (part.startsWith('<')) return <b key={index}>{t(part.slice(1, -1) as TextKey)}</b>;
              if (!part.startsWith('{')) return part;
              const key = part.slice(1, -1);
              return (
                <kbd key={index} className="menu-subtle whitespace-nowrap rounded border border-gray-300 bg-gray-100 px-1 py-px font-sans text-xs text-gray-800">
                  {key in shortcuts ? formatShortcut(shortcuts[key as ShortcutAction]) : key}
                </kbd>
              );
            })}
          </p>
          {step.goal && (
            <div className="mt-2 text-center text-[11px] text-gray-500">
              <div className="mb-1 flex items-center justify-around">
                <SolidPicture solid={step.goal} size={PICTURE_SIZE} title={t('Drag to turn it')} />
                {netPicture && <NetPicture net={netPicture} size={PICTURE_SIZE} />}
              </div>
              {describeFaces(getSolid(step.goal), step.goal)}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-gray-200 px-3 py-2">
          {isDone && !isLast && <span role="status" className="flex items-center gap-1 text-sm font-semibold text-emerald-500"><Check size={16} />{t('Correct')}</span>}
          <span className="flex-1" />
          {step.scene && (
            <button type="button" onClick={() => start(stepIndex!, true)} className="rounded p-1.5 text-gray-400 hover:text-gray-600" title={t('Start this step again')} aria-label={t('Start this step again')}><RotateCcw size={15} /></button>
          )}
          {stepIndex! > 0 && <button type="button" onClick={() => start(stepIndex! - 1)} className={plainButton}>{t('Back')}</button>}
          <button type="button" onClick={() => (isLast ? onClose() : start(stepIndex! + 1))} className={isDone || step.isInfo ? mainButton : plainButton}>
            {t(isLast ? 'Finish' : isDone || step.isInfo ? 'Next' : 'Skip')}
          </button>
        </div>
      </div>
    </>
  );
};

export default Tutorial;
