import React, { useEffect, useRef } from 'react';
import { Download, X } from 'lucide-react';
import { t } from '../utils/i18n';

/** .github/workflows/installer.yml puts the installer of the newest version here. */
const INSTALLER_URL = 'https://github.com/GalZajc/PolyLab/releases/download/windows/PolyLab-Setup.exe';

/** Shown on the website in place of a function that needs the computer. */
export const DesktopAppDialog: React.FC<{ uiTheme: 'light' | 'dark'; onClose: () => void }> = ({ uiTheme, onClose }) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Escape closes only this dialog, not the one below it.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  return (
    <div className={`fixed inset-0 z-[86] flex items-center justify-center bg-black/30 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
      <div role="dialog" aria-label={t('This only works in the desktop app')} className="menu-panel w-[26rem] max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <span className="text-base font-semibold text-gray-800">{t('This only works in the desktop app')}</span>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p>{t('It needs Mathematica, which runs on your computer, and a website cannot start it.')}</p>
        <p>{t('Download PolyLab for Windows and open the downloaded file. It installs everything PolyLab needs, asks about a desktop icon and starts the app. Mathematica has to be installed separately.')}</p>
        <p className="text-xs text-gray-500">{t('Windows may warn about an unknown publisher: choose More info, then Run anyway.')}</p>
        <div className="flex justify-end">
          <a href={INSTALLER_URL} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 font-medium text-white hover:bg-blue-700">
            <Download size={16} />
            {t('Download The App')}
          </a>
        </div>
      </div>
    </div>
  );
};
