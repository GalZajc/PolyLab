import React, { useEffect, useState } from 'react';
import { Connection, PolyNet } from '../types';
import { ExactAngle, findExactAngle } from '../utils/exactAngles';
import { t } from '../utils/i18n';
import { CopyButton } from './CopyButton';

const CHECK_DELAY = 150; // ms without a change, so that dragging the slider stays smooth

interface CopyAngleButtonProps {
  net: PolyNet;
  connection: Connection;
}

/** Copies the fold angle, as a formula if there is one. The button is green while the angle is exact. */
export const CopyAngleButton: React.FC<CopyAngleButtonProps> = ({ net, connection }) => {
  const [checked, setChecked] = useState<{ net: PolyNet; connection: Connection; exact: ExactAngle | null } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setChecked({ net, connection, exact: findExactAngle(net, connection) }), CHECK_DELAY);
    return () => window.clearTimeout(timer);
  }, [net, connection]);

  const exact = checked?.net === net && checked.connection === connection ? checked.exact : null;
  const title = !exact
    ? t('Copy the angle')
    : exact.text
      ? t('Copy the exact angle: {formula}', { formula: exact.text })
      : t('Copy the angle. It is exact, because corners that meet in 3D determine it');

  return (
    <CopyButton
      getText={() => findExactAngle(net, connection)?.text ?? (connection.foldAngle || 0).toPrecision(17)}
      title={title}
      className={`ml-1 ${exact ? 'bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30' : 'text-gray-400 hover:text-blue-600'}`}
    />
  );
};
