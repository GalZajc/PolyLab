import React, { useEffect, useState } from 'react';
import { MeasureKind, MeasurePick, PolyNet } from '../types';
import { MeasuredValue, Measurement, measure } from '../utils/measure';
import { t } from '../utils/i18n';
import { CopyButton } from './CopyButton';

const DELAY = 100; // ms without a change, so that dragging a net or a slider stays smooth
const DECIMALS = 6;

interface MeasurePanelProps {
  uiTheme: 'light' | 'dark';
  net: PolyNet;
  kind: MeasureKind;
  picks: MeasurePick[];
}

/** The measured value in the flat net and in the folded body. Green buttons copy an exact value, the others digits. */
export const MeasurePanel: React.FC<MeasurePanelProps> = ({ uiTheme, net, kind, picks }) => {
  const [result, setResult] = useState<Measurement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setResult(measure(net, kind, picks)), DELAY);
    return () => window.clearTimeout(timer);
  }, [net, kind, picks]);

  if (!result) return null;
  const isDark = uiTheme === 'dark';
  const row = (label: string, measured: MeasuredValue | null, missing: string) => (
    <div className="flex items-center gap-2" data-measure={label}>
      <span className="w-5 font-semibold text-gray-500">{label}</span>
      {measured ? (
        <>
          <span className="tabular-nums">{Number(measured.value.toFixed(DECIMALS))}{kind === 'distance' ? '' : '°'}</span>
          {measured.formula && !/^-?\d+$/.test(measured.formula) && <span className="max-w-[22rem] truncate font-mono text-gray-500">{measured.formula}</span>}
          <span className="flex-1" />
          <CopyButton
            getText={() => measured.formula ?? String(measured.value)}
            title={measured.formula ? t('Copy the exact value: {formula}', { formula: measured.formula }) : t('Copy the digits')}
            className={measured.formula ? 'bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30' : 'text-gray-400 hover:text-blue-600'}
          />
        </>
      ) : <span className="text-gray-500">{missing}</span>}
    </div>
  );

  return (
    <div className={`absolute left-4 top-16 z-20 space-y-1 rounded-lg border px-2 py-1.5 text-xs shadow-lg ${isDark ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-white text-gray-800'}`}>
      {row('2D', result.flat, t(result.isOpen ? 'Click the right place of each color in 2D' : 'Not defined'))}
      {row('3D', result.folded, t(result.isOneBody ? 'Not defined' : 'Not in one body'))}
    </div>
  );
};
