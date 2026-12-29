import React, { useEffect, useState } from 'react';
import { Connection } from '../types';
import { findAngleFormula } from '../utils/exactAngles';
import { t } from '../utils/i18n';
import { CopyButton } from './CopyButton';

const CHECK_DELAY = 150; // ms without a change, so that dragging the slider stays smooth

/** Copies the fold angle: its exact formula, when the button is green, otherwise its digits. */
export const CopyAngleButton: React.FC<{ connection: Connection }> = ({ connection }) => {
  const [checked, setChecked] = useState<{ connection: Connection; formula: string | null } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setChecked({ connection, formula: findAngleFormula(connection) }), CHECK_DELAY);
    return () => window.clearTimeout(timer);
  }, [connection]);

  const formula = checked?.connection === connection ? checked.formula : null;

  return (
    <CopyButton
      getText={() => findAngleFormula(connection) ?? String(connection.foldAngle || 0)}
      title={formula ? t('Copy the exact angle: {formula}', { formula }) : t('Copy the digits of the angle')}
      className={`ml-1 ${formula ? 'bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30' : 'text-gray-400 hover:text-blue-600'}`}
    />
  );
};
