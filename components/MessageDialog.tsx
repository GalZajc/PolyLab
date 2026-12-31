import React, { useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { t } from '../utils/i18n';

interface MessageDialogProps {
  uiTheme: 'light' | 'dark';
  message: string;
  onClose: () => void;
  /** Makes the warning a question: Enter does this, Escape only closes it. */
  action?: { label: string; closeLabel: string; onConfirm: () => void };
}

/** A warning in the style of the program. Like a system message box it takes all keys until it is closed. */
export const MessageDialog: React.FC<MessageDialogProps> = ({ uiTheme, message, onClose, action }) => {
  const handleKeyRef = useRef<(key: string) => void>(() => undefined);
  handleKeyRef.current = key => (action && key === 'Enter' ? action.onConfirm() : onClose());

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      // The key that caused the warning may still be held down.
      if (!event.repeat && ['Enter', 'Escape', ' '].includes(event.key)) handleKeyRef.current(event.key);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  return (
    <div role="alertdialog" aria-label={message} className={`absolute inset-0 z-[90] flex items-center justify-center bg-black/30 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
      <div className="menu-panel w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-gray-200 bg-white p-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-500" />
          <div className="max-h-[60vh] min-w-0 overflow-y-auto break-words text-sm text-gray-700">{message}</div>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          {action && (
            <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100">
              {action.closeLabel}
            </button>
          )}
          <button type="button" onClick={action?.onConfirm ?? onClose} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
            {action?.label ?? t('OK')}
          </button>
        </div>
      </div>
    </div>
  );
};
