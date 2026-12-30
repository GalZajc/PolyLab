
import React, { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { evaluateExact } from '../utils/expression';

interface MathInputProps {
  value: number;
  /** exact is the typed expression for Mathematica, null for a number copied with many digits. */
  onChange: (value: number, exact: string | null) => void;
  onCommit: () => void;
  /** Enter on the number that was shown already. */
  onConfirm?: () => void;
  className?: string;
}

const formatNumber = (value: number) => {
  if (!Number.isFinite(value)) return '';
  return value.toPrecision(17);
};

export const MathInput: React.FC<MathInputProps> = ({ value, onChange, onCommit, onConfirm, className }) => {
  const [strVal, setStrVal] = useState(formatNumber(value));
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync with external value when not being edited by user
  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
       setStrVal(formatNumber(value));
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setStrVal(val);
    const res = evaluateExact(val);
    
    // If valid, update parent immediately for live feedback
    if (res !== null) {
        setError(false);
        onChange(res.value, res.exact); 
    } else {
        // If invalid (typing...), just set error state but don't update parent value yet
        setError(true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // Ready before the blur, which commits it.
      if (onConfirm && strVal === formatNumber(value)) flushSync(onConfirm);
      e.currentTarget.blur(); // Triggers onBlur
    }
    // Prevent app-level shortcuts (like arrow keys for rotation) while typing
    e.stopPropagation();
  };

  const handleBlur = () => {
    const res = evaluateExact(strVal);
    if (res !== null) {
        setError(false);
        setStrVal(formatNumber(res.value));
        onCommit();
    } else {
        // Revert to last valid value
        setStrVal(formatNumber(value));
        setError(false);
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      value={strVal}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className={`plain-field outline-none bg-transparent font-mono text-sm ${className} ${error ? 'text-red-500' : 'text-gray-700'}`}
    />
  );
};
