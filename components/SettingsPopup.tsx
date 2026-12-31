import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, GraduationCap, Keyboard, Moon, Settings, Sun, X } from 'lucide-react';
import {
  ShortcutAction,
  ShortcutDefinition,
  SHORTCUT_LABELS,
  formatShortcut,
  shortcutFromKeyboardEvent,
  shortcutFromMouseEvent,
  FIXED_SHORTCUTS,
  SHORTCUT_ACTIONS
} from '../utils/shortcuts';
import { EDGE_MARK_2D_RANGE, EDGE_MARK_RANGE, EDGE_WIDTH_RANGE, OtherSettings, VERTEX_MARK_2D_RANGE, VERTEX_MARK_RANGE } from '../utils/settings';
import { t } from '../utils/i18n';
import { ColorPickerPopup } from './ColorPickerPopup';

type ThemeMode = 'light' | 'dark' | 'custom';

const LANGUAGES = [['sl', 'Slovenščina'], ['en', 'English']] as const;
const SWITCHES = [
  ['showMagnetGuides', 'Show Magnet Circles Preview And Require Enter'],
  ['marksLikeHinges', 'Equal-Angle Magnet: A Click Marks All Hinges Of The Same Kind'],
  ['allowsTouchingNets', 'Glue Nets Even Where They Touch Or Overlap Themselves'],
  ['backgroundClickExitsTool', 'Background Click Exits Active Tool'],
  ['hideRegularPolygonButtons', 'Hide Regular 3/4/5/6-Gon Buttons'],
  ['hide3DButton', 'Hide The Button For The 3D View'],
  ['hideEscapeButton', 'Hide The Select / Cancel Button (Esc)'],
  ['framedButtons', 'Frames Around The Buttons On The Left'],
  ['marksThroughFaces', 'Show 3D Marks Through Faces'],
  ['pivotInCentroid', 'Keep The 3D Pivot In The Centroid Of The Net']
] as const;
const SLIDERS = [
  ['edgeWidth2D', 'Thickness Of Edges In 2D', EDGE_WIDTH_RANGE],
  ['edgeWidth3D', 'Thickness Of Edges In 3D', EDGE_WIDTH_RANGE],
  ['edgeMarkWidth2D', 'Thickness Of Marked Edges In 2D', EDGE_MARK_2D_RANGE],
  ['vertexMarkRadius2D', 'Size Of Marked Vertices In 2D', VERTEX_MARK_2D_RANGE],
  ['edgeMarkRadius', 'Thickness Of Marked Edges In 3D', EDGE_MARK_RANGE],
  ['vertexMarkRadius', 'Size Of Marked Vertices In 3D', VERTEX_MARK_RANGE]
] as const;

interface SettingsPopupProps {
  uiTheme: 'light' | 'dark';
  shortcuts: Record<ShortcutAction, ShortcutDefinition>;
  shortcutError: string | null;
  onShortcutChange: (action: ShortcutAction, shortcut: ShortcutDefinition) => boolean;
  themes: {
    ui: ThemeMode;
    canvas2d: ThemeMode;
    view3d: ThemeMode;
    printPaper: ThemeMode;
  };
  onThemeChange: (key: 'ui' | 'canvas2d' | 'view3d' | 'printPaper', value: ThemeMode) => void;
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
  onClose: () => void;
}

export const SettingsPopup: React.FC<SettingsPopupProps> = ({
  uiTheme,
  shortcuts,
  shortcutError,
  onShortcutChange,
  themes,
  onThemeChange,
  customThemeColors,
  onCustomThemeColorChange,
  otherSettings,
  onOtherSettingChange,
  onStartTutorial,
  onClose
}) => {
  const [openSection, setOpenSection] = useState<'shortcuts' | 'appearance' | 'other' | null>(null);
  const [listeningAction, setListeningAction] = useState<ShortcutAction | null>(null);
  const [customColorTarget, setCustomColorTarget] = useState<'ui' | 'canvas2d' | 'view3d' | 'printPaper' | null>(null);
  const pendingMouseShortcutRef = useRef<ShortcutDefinition | null>(null);
  const pendingMouseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!listeningAction) return;

    const clearPendingMouseShortcut = () => {
      if (pendingMouseTimerRef.current !== null) {
        window.clearTimeout(pendingMouseTimerRef.current);
        pendingMouseTimerRef.current = null;
      }
      pendingMouseShortcutRef.current = null;
    };

    const applyShortcut = (shortcut: ShortcutDefinition) => {
      const accepted = onShortcutChange(listeningAction, shortcut);
      if (accepted) {
        clearPendingMouseShortcut();
        setListeningAction(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutFromKeyboardEvent(event);
      if (!shortcut) return;
      event.preventDefault();
      event.stopPropagation();
      applyShortcut(shortcut);
    };

    const handleMouseUp = (event: MouseEvent) => {
      const shortcut = shortcutFromMouseEvent(event, 1);
      if (!shortcut) return;
      event.preventDefault();
      event.stopPropagation();

      const pending = pendingMouseShortcutRef.current;
      if (
        pending &&
        pending.mouseButton === shortcut.mouseButton &&
        !!pending.ctrlOrMeta === !!shortcut.ctrlOrMeta &&
        !!pending.shift === !!shortcut.shift &&
        !!pending.alt === !!shortcut.alt
      ) {
        clearPendingMouseShortcut();
        applyShortcut({ ...shortcut, clickCount: 2 });
        return;
      }

      clearPendingMouseShortcut();
      pendingMouseShortcutRef.current = shortcut;
      pendingMouseTimerRef.current = window.setTimeout(() => {
        applyShortcut(shortcut);
      }, 260);
    };

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('mouseup', handleMouseUp, true);
    window.addEventListener('contextmenu', handleContextMenu, true);
    return () => {
      clearPendingMouseShortcut();
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('mouseup', handleMouseUp, true);
      window.removeEventListener('contextmenu', handleContextMenu, true);
    };
  }, [listeningAction, onShortcutChange]);

  const sectionButtonClass = 'flex w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50';

  return (
    <div className={`menu-panel absolute bottom-3 left-full z-50 ml-2 max-h-[calc(100%-1.5rem)] w-[30rem] overflow-visible rounded-2xl border shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark border-[color:var(--ui-border)] bg-[var(--ui-panel)] text-[color:var(--ui-text)]' : 'border-gray-200 bg-gray-100'}`}>
      <div className={`menu-subtle sticky top-0 z-10 flex items-center justify-between rounded-t-2xl border-b px-5 py-3.5 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-100'}`}>
        <div className="flex items-center gap-2 text-base font-semibold text-gray-800">
          <Settings size={18} className="text-blue-600" />
          <span>{t('Settings')}</span>
        </div>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600" title={t('Close')}>
          <X size={18} />
        </button>
      </div>

      <div className="thin-scrollbar max-h-[calc(100vh-8rem)] space-y-3 overflow-y-auto p-3">
        <div className="flex gap-2">
          {LANGUAGES.map(([language, name]) => (
            <button
              key={language}
              type="button"
              title={name}
              aria-pressed={otherSettings.language === language}
              onClick={() => onOtherSettingChange('language', language)}
              className={`rounded p-[3px] ${otherSettings.language === language ? 'outline outline-1 outline-blue-500' : ''}`}
            >
              <img src={`./flags/${language}.svg`} alt={name} className="block h-5 w-[30px] rounded-sm" />
            </button>
          ))}
          <button type="button" onClick={onStartTutorial} className="menu-hover ml-auto flex items-center gap-1.5 rounded px-2 text-xs font-medium text-gray-700 hover:bg-gray-200">
            <GraduationCap size={15} className="text-blue-600" />
            {t('Tutorial')}
          </button>
        </div>

        <div className={`menu-subtle rounded-xl border p-2 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-100'}`}>
          <button type="button" data-section="shortcuts" aria-expanded={openSection === 'shortcuts'} onClick={() => setOpenSection(openSection === 'shortcuts' ? null : 'shortcuts')} className={sectionButtonClass}>
            <span className="flex items-center gap-2">
              <Keyboard size={16} className="text-blue-600" />
              {t('Shortcuts')}
            </span>
            <ChevronDown size={16} className={`transition-transform ${openSection === 'shortcuts' ? 'rotate-180' : ''}`} />
          </button>

          {openSection === 'shortcuts' && (
            <div className={`menu-surface mt-2 space-y-2 rounded-lg border p-3 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-surface)]' : 'border-gray-200 bg-white'}`}>
              <div className="text-xs text-gray-500">{t('Click a shortcut button, then press a key combination or click a mouse combination. Duplicate assignments are rejected.')}</div>
              {shortcutError && (
                <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {shortcutError}
                </div>
              )}
              {SHORTCUT_ACTIONS.map(action => (
                <div key={action} className={`menu-subtle grid grid-cols-[1fr_auto] items-center gap-3 rounded-lg border px-3 py-2 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-50'}`}>
                  <span className="text-sm text-gray-700">{t(SHORTCUT_LABELS[action])}</span>
                  <button
                    type="button"
                    onClick={() => setListeningAction(current => current === action ? null : action)}
                    className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      listeningAction === action
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'menu-hover border-gray-300 bg-white text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {listeningAction === action ? t('Press / Click...') : formatShortcut(shortcuts[action])}
                  </button>
                </div>
              ))}
              {FIXED_SHORTCUTS.map(([label, keys]) => (
                <div key={label} className={`menu-subtle grid grid-cols-[1fr_auto] items-center gap-3 rounded-lg border px-3 py-2 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-50'}`}>
                  <span className="text-sm text-gray-700">{t(label)}</span>
                  <span className="whitespace-nowrap px-3 py-1.5 text-xs font-medium text-gray-500">{keys === 'Ctrl + Click' ? t(keys) : keys}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`menu-subtle rounded-xl border p-2 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-100'}`}>
          <button type="button" data-section="appearance" aria-expanded={openSection === 'appearance'} onClick={() => setOpenSection(openSection === 'appearance' ? null : 'appearance')} className={sectionButtonClass}>
            <span className="flex items-center gap-2">
              <Moon size={16} className="text-indigo-600" />
              {t('Dark Mode')}
            </span>
            <ChevronDown size={16} className={`transition-transform ${openSection === 'appearance' ? 'rotate-180' : ''}`} />
          </button>

          {openSection === 'appearance' && (
            <div className={`menu-surface mt-2 space-y-2 rounded-lg border p-3 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-surface)]' : 'border-gray-200 bg-gray-50'}`}>
              {([
                ['ui', 'Menus And Bars'],
                ['canvas2d', '2D Canvas'],
                ['view3d', '3D Background'],
                ['printPaper', 'Print Paper Preview']
              ] as const).map(([themeKey, label]) => {
                return (
                  <div key={themeKey} className={`menu-subtle rounded-lg border px-3 py-3 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-white'}`}>
                    <div className="mb-2 text-sm font-medium text-gray-700">{t(label)}</div>
                    <div className={`menu-surface flex gap-2 rounded-lg border p-1 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-surface)]' : 'border-gray-200 bg-gray-50'}`}>
                      {(['light', 'dark', 'custom'] as const).map(mode => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            onThemeChange(themeKey, mode);
                            setCustomColorTarget(mode === 'custom' && customColorTarget !== themeKey ? themeKey : null);
                          }}
                          className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                            themes[themeKey] === mode
                              ? 'bg-blue-100 text-blue-700'
                              : 'menu-hover text-gray-600 hover:bg-gray-100'
                          }`}
                        >
                          {mode === 'light' ? <Sun size={14} /> : mode === 'dark' ? <Moon size={14} /> : <Settings size={14} />}
                          {t(mode === 'light' ? 'Light' : mode === 'dark' ? 'Dark' : 'Custom')}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={`menu-subtle rounded-xl border p-2 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-100'}`}>
          <button type="button" data-section="other" aria-expanded={openSection === 'other'} onClick={() => setOpenSection(openSection === 'other' ? null : 'other')} className={sectionButtonClass}>
            <span className="flex items-center gap-2">
              <Settings size={16} className="text-blue-600" />
              {t('Other Settings')}
            </span>
            <ChevronDown size={16} className={`transition-transform ${openSection === 'other' ? 'rotate-180' : ''}`} />
          </button>

          {openSection === 'other' && (
            <div className={`menu-surface mt-2 space-y-2 rounded-lg border p-3 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-surface)]' : 'border-gray-200 bg-white'}`}>
              {SWITCHES.map(([key, label]) => (
                <label key={key} className={`menu-subtle flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm text-gray-700 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-50'}`}>
                  <span>{t(label)}</span>
                  <input
                    type="checkbox"
                    checked={otherSettings[key]}
                    onChange={event => onOtherSettingChange(key, event.target.checked)}
                  />
                </label>
              ))}
              {SLIDERS.map(([key, label, range]) => (
                <label key={key} className={`menu-subtle flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm text-gray-700 ${uiTheme === 'dark' ? 'border-[color:var(--ui-border)] bg-[var(--ui-subtle)]' : 'border-gray-200 bg-gray-50'}`}>
                  <span>{t(label)}</span>
                  <input
                    type="range"
                    {...range}
                    value={otherSettings[key]}
                    onChange={event => onOtherSettingChange(key, Number(event.target.value))}
                    className="w-32 shrink-0 accent-blue-600"
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {customColorTarget && (
        <ColorPickerPopup
          key={customColorTarget}
          uiTheme={uiTheme}
          color={customThemeColors[customColorTarget]}
          alpha={false}
          onChange={color => onCustomThemeColorChange(customColorTarget, color)}
          onClose={() => setCustomColorTarget(null)}
        />
      )}
    </div>
  );
};
