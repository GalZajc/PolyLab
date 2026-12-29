import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { t } from '../utils/i18n';

interface EqualAnglePopupProps {
  uiTheme: 'light' | 'dark';
  /** null while hinges are picked. */
  target: 'edge' | 'vertex' | null;
  onTargetChange: (target: 'edge' | 'vertex') => void;
  shapeIndex: number;
  shapeCount: number;
  onOtherShape: (step: 1 | -1) => void;
}

/** What has to meet, and which of the shapes found is applied. */
export const EqualAnglePopup: React.FC<EqualAnglePopupProps> = ({ uiTheme, target, onTargetChange, shapeIndex, shapeCount, onOtherShape }) => {
  const isDark = uiTheme === 'dark';
  const plain = isDark ? 'text-[color:var(--ui-text)] hover:bg-[var(--ui-subtle)]' : 'text-gray-700 hover:bg-gray-100';
  return (
    <div className={`absolute left-4 top-16 z-20 flex items-center gap-1 rounded-lg border p-1 text-xs shadow-lg ${isDark ? 'border-[color:var(--ui-border)] bg-[var(--ui-panel)]' : 'border-gray-200 bg-white'}`}>
      {target && ([['edge', 'Edges'], ['vertex', 'Vertices']] as const).map(([value, label]) => (
        <button
          key={value}
          onClick={event => { event.currentTarget.blur(); onTargetChange(value); }}
          className={`rounded px-2 py-1 ${target === value ? 'bg-blue-600 text-white' : plain}`}
        >
          {t(label)}
        </button>
      ))}
      {shapeCount > 1 && (
        <div className={`flex items-center ${target ? 'ml-1 border-l pl-1' : ''} ${isDark ? 'border-[color:var(--ui-border)] text-[color:var(--ui-text)]' : 'border-gray-200 text-gray-700'}`}>
          <button onClick={event => { event.currentTarget.blur(); onOtherShape(-1); }} aria-label={t('Previous Shape')} className={`rounded p-1 ${plain}`}><ChevronLeft size={12} /></button>
          <span className="px-1 tabular-nums">{shapeIndex + 1} / {shapeCount}</span>
          <button onClick={event => { event.currentTarget.blur(); onOtherShape(1); }} aria-label={t('Next Shape')} className={`rounded p-1 ${plain}`}><ChevronRight size={12} /></button>
        </div>
      )}
    </div>
  );
};
