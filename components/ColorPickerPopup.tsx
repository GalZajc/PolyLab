import React, { useEffect, useRef } from 'react';
import { t } from '../utils/i18n';
import { createColorPicker } from './colorPicker/color-picker.js';
import './colorPicker/color-picker.css';

interface ColorPickerPopupProps {
  uiTheme: 'light' | 'dark';
  color?: string;
  alpha?: boolean;
  onChange: (cssColor: string) => void;
  onCommit?: () => void;
  onClose: () => void;
}

const OPTIONS_STORAGE_KEY = 'polylab-color-picker-v1';

const loadOptions = (): { mode?: 'hsv' | 'rgb'; normalized?: boolean } => {
  try {
    const { mode, normalized } = JSON.parse(window.localStorage.getItem(OPTIONS_STORAGE_KEY) || '{}');
    return { mode: mode === 'rgb' ? 'rgb' : 'hsv', normalized: normalized === true };
  } catch {
    return {};
  }
};

// Opens the shared color menu where this component's marker sits in the layout.
export const ColorPickerPopup: React.FC<ColorPickerPopupProps> = props => {
  const markerRef = useRef<HTMLSpanElement>(null);
  const pickerRef = useRef<ReturnType<typeof createColorPicker> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const picker = createColorPicker({
      ...loadOptions(),
      color: propsRef.current.color,
      alpha: propsRef.current.alpha,
      theme: propsRef.current.uiTheme,
      labels: { mode: t('Color space'), units: t('Units') },
      onChange: color => propsRef.current.onChange(color),
      onCommit: () => propsRef.current.onCommit?.(),
      onClose: () => propsRef.current.onClose(),
      onOptions: options => window.localStorage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify(options))
    });
    const { left, top } = markerRef.current!.getBoundingClientRect();
    picker.open(left, top);
    pickerRef.current = picker;
    return () => picker.destroy();
  }, [props.alpha]);

  useEffect(() => {
    if (props.color) pickerRef.current?.setColor(props.color);
  }, [props.color]);

  useEffect(() => { pickerRef.current?.setTheme(props.uiTheme); }, [props.uiTheme]);

  return <span ref={markerRef} className="absolute left-full top-0 ml-2" />;
};
