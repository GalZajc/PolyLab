import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { PolyNet } from '../types';
import { createNet, createUnfoldProblem, getBounds, getCorners, NetSource } from '../utils/meshToNet';
import { EXTRA_NETS, NetSearch, NetSearchStatus } from '../utils/unfoldSearch';
import { count, t } from '../utils/i18n';

// ---- Parameters ----
const PAGE = { name: 'A4', width: 190, height: 277, gap: 4 }; // mm, inside the usual margins, with room for glue tabs
const INTERNAL_EDGE = 60;

interface UnfoldDialogProps {
  uiTheme: 'light' | 'dark';
  title: string;
  subtitle: string;
  actionLabel: string;
  /** Faces to split into nets. The search starts as soon as they are here. */
  source: NetSource | null;
  /** A finished net that needs no search. */
  readyNet?: PolyNet | null;
  onClose: () => void;
  onUse: (net: PolyNet) => void;
  allowsTouching: boolean;
  onAllowsTouchingChange: (allowed: boolean) => void;
  children?: React.ReactNode;
}

export const UnfoldDialog: React.FC<UnfoldDialogProps> = ({ uiTheme, title, subtitle, actionLabel, source, readyNet, onClose, onUse, allowsTouching, onAllowsTouchingChange, children }) => {
  const searchRef = useRef<NetSearch | null>(null);
  const [level, setLevel] = useState(0);
  const [status, setStatus] = useState<NetSearchStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const isSearching = !!status && status.phase !== 'done' && !error;

  useEffect(() => {
    setStatus(null);
    setError(null);
    if (!source) return;
    const search = new NetSearch(createUnfoldProblem(source, allowsTouching), source.bodyCount, PAGE, level, setStatus, problem => {
      console.error(problem);
      setError(problem.message);
    });
    searchRef.current = search;
    return () => search.stop();
  }, [allowsTouching, source]);

  useEffect(() => {
    if (!isSearching) return;
    const start = performance.now();
    setSeconds(0);
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [allowsTouching, isSearching, level]);

  const solution = status?.layout ?? status?.solution ?? null;
  const net = useMemo(() => (source && solution ? createNet(source, solution) : null), [source, solution]);
  const maxLevel = source
    ? EXTRA_NETS.filter(extra => extra === 0 || source.bodyCount + extra <= source.definitions.length / 2).length - 1
    : 0;
  const layout = status?.layout ?? null;
  const usableNet = readyNet ?? net;

  let progress = t('Unfolding…');
  if (status?.phase === 'fewest' && status.solution) progress = t('{nets} so far, looking for fewer…', { nets: count(status.solution.netCount, 'net') });
  if (status?.phase === 'compact' || status?.phase === 'pack') progress = t('Fitting the nets to the page…');

  return (
    <div className={`absolute inset-0 z-[80] flex items-center justify-center bg-black/30 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
      <div className="menu-panel flex max-h-[calc(100vh-2rem)] w-[26rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="menu-subtle flex items-center justify-between rounded-t-2xl border-b border-gray-200 px-5 py-4">
          <div>
            <div className="text-base font-semibold text-gray-800">{title}</div>
            <div className="text-xs text-gray-500">{subtitle}</div>
          </div>
          <button type="button" onClick={onClose} className="ml-3 text-gray-400 hover:text-gray-600" aria-label={t('Close')}>
            <X size={18} />
          </button>
        </div>

        <div className="thin-scrollbar min-h-0 space-y-3 overflow-y-auto px-5 py-4">
          {children}
          {error && <div className="text-sm text-red-600">{error}</div>}

          {source && !error && (
            <>
              <div className="flex h-60 justify-center">
                {net && <NetPreview net={net} page={layout ? { width: PAGE.width / layout.scale, height: PAGE.height / layout.scale } : null} />}
              </div>
              {maxLevel > 0 && (
                <div>
                  <input
                    type="range"
                    min={0}
                    max={maxLevel}
                    step={1}
                    value={level}
                    aria-label={t('Number of nets')}
                    onChange={event => {
                      const next = Number(event.target.value);
                      setLevel(next);
                      searchRef.current?.setLevel(next);
                    }}
                    className="w-full accent-blue-600"
                  />
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>{t('Fewest nets')}</span>
                    <span>{t('More nets, larger on the page')}</span>
                  </div>
                </div>
              )}
              <label className="flex items-center justify-between text-sm text-gray-700">
                <span>{t('Nets may touch themselves (hard to cut out)')}</span>
                <input type="checkbox" checked={allowsTouching} onChange={event => onAllowsTouchingChange(event.target.checked)} />
              </label>
              {layout && (
                <div className="text-sm font-medium text-gray-700">
                  {t('{nets} · edge length up to {length} cm on {page}', { nets: count(layout.netCount, 'net'), length: (layout.scale * INTERNAL_EDGE / 10).toFixed(2), page: PAGE.name })}
                </div>
              )}
              {isSearching && (
                <div className="space-y-2" role="status">
                  <div className="flex justify-between text-sm text-gray-700">
                    <span>{progress}</span>
                    <span className="tabular-nums text-gray-500">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
                  </div>
                  <div className="progress-running h-1.5 overflow-hidden rounded-full bg-gray-200"><div className="h-full w-1/3 rounded-full bg-blue-600" /></div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
          <button type="button" onClick={onClose} className="menu-hover rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
            {t('Cancel')}
          </button>
          <button
            type="button"
            disabled={!usableNet}
            onClick={() => usableNet && onUse(usableNet)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Check size={16} />
            {isSearching && solution ? t('Use {nets} Now', { nets: count(solution.netCount, 'Net') }) : actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

const NetPreview: React.FC<{ net: PolyNet; page: { width: number; height: number } | null }> = React.memo(({ net, page }) => {
  const faces = Object.values(net.faces);
  const bounds = getBounds(faces);
  const [x, y, width, height] = page
    ? [0, 0, page.width, page.height]
    : [bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY];
  const line = Math.max(width, height) / 900;
  return (
    <svg viewBox={`${x - 4 * line} ${y - 4 * line} ${width + 8 * line} ${height + 8 * line}`} className="h-full max-w-full">
      {page && <rect width={width} height={height} fill="#ffffff" stroke="#9ca3af" strokeWidth={2 * line} />}
      {faces.map(face => (
        <polygon key={face.id} points={getCorners(face).map(point => `${point.x},${point.y}`).join(' ')} fill={face.def.color} stroke="#1f2937" strokeWidth={line} />
      ))}
    </svg>
  );
}, (previous, next) => previous.net === next.net);
