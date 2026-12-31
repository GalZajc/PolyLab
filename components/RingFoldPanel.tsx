import React from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react';
import { t } from '../utils/i18n';
import { MathInput } from './MathInput';

export interface ChosenHinge {
  id: string;
  /** Degrees */
  angle: number;
}

interface RingFoldPanelProps {
  uiTheme: 'light' | 'dark';
  chosen: ChosenHinge[];
  /** How many more angles are free. */
  left: number;
  /** What came of the search for a shape with the chosen angles. */
  status: 'found' | 'searching' | 'done' | 'impossible';
  shapeIndex: number;
  shapeCount: number;
  onOtherShape: (step: 1 | -1) => void;
  onAngleChange: (id: string, angle: number, exact: string | null) => void;
  onRemove: (id: string) => void;
  /** Marks the hinge of a row in the net. */
  onPoint: (id: string | null) => void;
  onConfirm: () => void;
}

/** The angles that are given for hinges in rings of faces. All other hinges in these rings follow from them. */
export const RingFoldPanel: React.FC<RingFoldPanelProps> = ({
  uiTheme, chosen, left, status, shapeIndex, shapeCount, onOtherShape, onAngleChange, onRemove, onPoint, onConfirm
}) => {
  const isDark = uiTheme === 'dark';
  const hasShape = status === 'found';
  const plain = isDark ? 'hover:bg-[var(--ui-subtle)]' : 'hover:bg-gray-100';
  return (
    <div
      data-ring-fold
      className={`absolute left-4 top-4 z-20 w-80 max-w-[calc(100%-2rem)] rounded-lg border p-2 text-xs shadow-lg ${isDark ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white text-gray-800'}`}
      onPointerLeave={() => onPoint(null)}
    >
      <div className="text-sm font-semibold">
        {left > 0 ? t('Hinges still to choose: {n}', { n: left }) : t('All angles are determined')}
      </div>
      <div className="mt-0.5 text-gray-500">
        {t(left > 0 ? 'Click blinking hinges and give their angles. The others follow.' : 'The blinking hinges follow from the chosen ones.')}
      </div>
      <div className="mt-2 max-h-[40vh] space-y-1 overflow-y-auto">
        {chosen.map(({ id, angle }, index) => (
          <div key={id} className="flex items-center gap-1.5" onPointerEnter={() => onPoint(id)} onFocus={() => onPoint(id)}>
            <span className="w-4 shrink-0 text-right tabular-nums text-gray-500">{index + 1}</span>
            <input
              type="range" min="-180" max="180" step="any" value={angle}
              onChange={event => onAngleChange(id, parseFloat(event.target.value), null)}
              onPointerUp={event => event.currentTarget.blur()}
              className="w-24 shrink-0 accent-red-600"
            />
            <div className={`flex min-w-0 flex-1 items-center rounded border px-1.5 py-0.5 ${isDark ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-100'}`}>
              <MathInput value={angle} onChange={(value, exact) => onAngleChange(id, value, exact)} onCommit={() => undefined} className="w-full min-w-0" />
              <span className="ml-1 text-gray-500">°</span>
            </div>
            <button type="button" onClick={() => { onPoint(null); onRemove(id); }} aria-label={t('Remove')} className={`shrink-0 rounded p-1 text-gray-500 ${plain}`}><X size={12} /></button>
          </div>
        ))}
      </div>
      {status === 'searching' && <div className="mt-2 flex items-center gap-1.5 text-gray-500"><LoaderCircle size={12} className="animate-spin" />{t('Looking for a shape...')}</div>}
      {status === 'done' && <div className="mt-2 text-red-500">{t('No shape with these angles was found.')}</div>}
      {status === 'impossible' && <div className="mt-2 text-red-500">{t('There is no shape with these angles.')}</div>}
      <div className="mt-2 flex items-center gap-1">
        {hasShape && shapeCount > 1 && (
          <>
            <button type="button" onClick={event => { event.currentTarget.blur(); onOtherShape(-1); }} aria-label={t('Previous Shape')} className={`rounded p-1 ${plain}`}><ChevronLeft size={12} /></button>
            <span className="px-1 tabular-nums">{shapeIndex + 1} / {shapeCount}</span>
            <button type="button" onClick={event => { event.currentTarget.blur(); onOtherShape(1); }} aria-label={t('Next Shape')} className={`rounded p-1 ${plain}`}><ChevronRight size={12} /></button>
          </>
        )}
        <span className="flex-1" />
        <button type="button" disabled={!hasShape} onClick={event => { event.currentTarget.blur(); onConfirm(); }} className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700 disabled:opacity-40">
          {t('Fold')}
        </button>
      </div>
    </div>
  );
};
