
import React, { useState, useEffect, useRef } from 'react';
import { X, Check, Calculator } from 'lucide-react';
import { acceptResult, evaluateExact } from '../utils/expression';
import { t, translateMessage } from '../utils/i18n';
import { DesktopAppDialog } from './DesktopAppDialog';

interface CalculatorProps {
  initialExpression: string;
  /** Angles are applied in degrees. */
  isAngle: boolean;
  uiTheme: 'light' | 'dark';
  onClose: () => void;
  /** exact is the expression for Mathematica, null when only digits are known. */
  onApply: (value: number, exact: string | null, text: string) => void;
}

const { mathematica } = window.polylab;

export const CalculatorPopup: React.FC<CalculatorProps> = ({ initialExpression, isAngle, uiTheme, onClose, onApply }) => {
  const [expression, setExpression] = useState(initialExpression);
  const [mode, setMode] = useState<'DEG' | 'RAD'>('DEG');
  const [notebook, setNotebook] = useState<string | null>(null); // what is happening in Mathematica
  const [offersApp, setOffersApp] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const result = evaluateExact(expression, mode === 'DEG');

  useEffect(() => {
    inputRef.current?.focus();
    // Mathematica reports every save of the notebook.
    if (!mathematica) return;
    const stopListening = mathematica.onExpression(({ text, value, error }) => {
      if (error || text === undefined || value === undefined) {
        setNotebook(error ? translateMessage(error) : t('Mathematica gave no number.'));
        return;
      }
      setNotebook(null);
      setExpression(acceptResult(text, value, isAngle));
      inputRef.current?.focus();
    });
    return () => {
      stopListening();
      void mathematica.closeNotebook();
    };
  }, []);

  const openNotebook = async () => {
    if (!mathematica) {
      setOffersApp(true);
      return;
    }
    setNotebook(t('Opening Mathematica ...'));
    const problem = await mathematica.openNotebook({
      title: t('PolyLab expression'),
      instruction: t('Type an expression below and press Ctrl+S. PolyLab takes the value of the last one.')
    });
    setNotebook(problem ? translateMessage(problem) : t('Type it in Mathematica, then press Ctrl+S.'));
  };

  const handleInsert = (token: string, cursorOffset: number = 0) => {
    const input = inputRef.current;
    if (input) {
        const start = input.selectionStart || 0;
        const end = input.selectionEnd || 0;
        const newExpr = expression.substring(0, start) + token + expression.substring(end);
        setExpression(newExpr);
        
        // Restore focus and move cursor after the inserted token + offset
        setTimeout(() => {
            input.focus();
            const newCursorPos = start + token.length + cursorOffset;
            input.setSelectionRange(newCursorPos, newCursorPos);
        }, 0);
    } else {
        setExpression(expression + token);
    }
  };

  const handleApply = () => {
      if (!result) return;
      // An angle calculated in radians is converted, because the application always expects degrees.
      const inRadians = isAngle && mode === 'RAD';
      onApply(
        inRadians ? result.value * (180 / Math.PI) : result.value,
        inRadians && result.exact ? `(${result.exact})/Degree` : result.exact,
        expression.trim()
      );
      onClose();
  };

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm" onMouseDown={onClose}>
      <div className={`menu-panel bg-white rounded-xl shadow-2xl border border-gray-200 w-80 overflow-hidden animate-in zoom-in-95 duration-100 flex flex-col ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`} onMouseDown={e => e.stopPropagation()}>
        {/* Header */}
        <div className="menu-subtle bg-gray-50 p-3 flex justify-between items-center border-b border-gray-200 shrink-0">
          <div className="flex items-center gap-2 text-gray-700 font-semibold text-sm">
            <Calculator size={16} className="text-blue-600" />
            <span>{t('Calculator')}</span>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition-colors"><X size={18} /></button>
        </div>

        {/* Display */}
        <div className="menu-surface p-4 bg-white shrink-0">
            <div className="relative">
                <input 
                    ref={inputRef}
                    value={expression}
                    onChange={event => setExpression(event.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleApply()}
                    className="w-full text-lg font-mono bg-gray-50 border border-gray-300 rounded p-2 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-gray-800 placeholder-gray-300 pr-10"
                    placeholder="0"
                    autoFocus
                />
                <button 
                    className="absolute right-2 top-2.5 text-[10px] font-bold text-gray-500 hover:text-blue-600 bg-gray-200 hover:bg-blue-100 px-1.5 py-0.5 rounded cursor-pointer transition-colors select-none" 
                    onClick={() => setMode(mode === 'DEG' ? 'RAD' : 'DEG')}
                    title={t('Toggle Degrees/Radians')}
                >
                    {mode}
                </button>
            </div>
            <div className="mt-2 flex h-6 items-center justify-between gap-3 text-sm font-medium text-gray-500">
                <button
                    onClick={openNotebook}
                    className="menu-hover shrink-0 rounded bg-gray-200 px-2 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-300"
                    title={t('Type the expression in a Mathematica notebook and press Ctrl+S there')}
                >
                    Mathematica
                </button>
                <span className="ml-auto truncate text-right">
                    {result ? `= ${parseFloat(result.value.toFixed(8))}` : expression.trim() && <span className="text-red-400">...</span>}
                </span>
            </div>
            {notebook && <div className="mt-1 text-xs text-gray-500">{notebook}</div>}
        </div>

        {/* Keypad */}
        <div className="menu-subtle bg-gray-50 p-2 grid grid-cols-4 gap-1">
            {/* Row 1 */}
            <Btn onClick={() => handleInsert('(')}>(</Btn>
            <Btn onClick={() => handleInsert(')')}>)</Btn>
            <Btn onClick={() => handleInsert('^')}>^</Btn>
            <Btn onClick={() => handleInsert('/')} accent>/</Btn>
            
            {/* Row 2 */}
            <Btn onClick={() => handleInsert('7')}>7</Btn>
            <Btn onClick={() => handleInsert('8')}>8</Btn>
            <Btn onClick={() => handleInsert('9')}>9</Btn>
            <Btn onClick={() => handleInsert('*')} accent>×</Btn>
            
            {/* Row 3 */}
            <Btn onClick={() => handleInsert('4')}>4</Btn>
            <Btn onClick={() => handleInsert('5')}>5</Btn>
            <Btn onClick={() => handleInsert('6')}>6</Btn>
            <Btn onClick={() => handleInsert('-')} accent>-</Btn>
            
            {/* Row 4 */}
            <Btn onClick={() => handleInsert('1')}>1</Btn>
            <Btn onClick={() => handleInsert('2')}>2</Btn>
            <Btn onClick={() => handleInsert('3')}>3</Btn>
            <Btn onClick={() => handleInsert('+')} accent>+</Btn>

            {/* Row 5 */}
            <Btn onClick={() => handleInsert('0')}>0</Btn>
            <Btn onClick={() => handleInsert('.')}>.</Btn>
            <Btn onClick={() => handleInsert('sqrt()', -1)}>√</Btn>
            <button onClick={handleApply} className="bg-blue-600 text-white rounded p-2 hover:bg-blue-700 active:scale-95 flex items-center justify-center transition-all shadow-sm">
                <Check size={20} />
            </button>
        </div>

        {/* Extended Functions */}
        <div className="menu-subtle bg-gray-100 p-2 grid grid-cols-4 gap-1 border-t border-gray-200 shrink-0">
            <SmallBtn onClick={() => handleInsert('sin()', -1)}>sin</SmallBtn>
            <SmallBtn onClick={() => handleInsert('cos()', -1)}>cos</SmallBtn>
            <SmallBtn onClick={() => handleInsert('tan()', -1)}>tan</SmallBtn>
            <SmallBtn onClick={() => handleInsert('pi')}>π</SmallBtn>
            
            <SmallBtn onClick={() => handleInsert('asin()', -1)}>asin</SmallBtn>
            <SmallBtn onClick={() => handleInsert('acos()', -1)}>acos</SmallBtn>
            <SmallBtn onClick={() => handleInsert('atan()', -1)}>atan</SmallBtn>
            <SmallBtn onClick={() => handleInsert('e')}>e</SmallBtn>
        </div>
      </div>
    </div>
    {offersApp && <DesktopAppDialog uiTheme={uiTheme} onClose={() => setOffersApp(false)} />}
    </>
  );
};

const Btn: React.FC<{ children: React.ReactNode, onClick: () => void, accent?: boolean }> = ({ children, onClick, accent }) => (
    <button onClick={onClick} className={`h-10 rounded font-medium text-lg transition-all active:scale-95 shadow-sm border border-gray-200/50 ${accent ? 'bg-blue-50 text-blue-700 hover:bg-blue-100' : 'menu-hover bg-white text-gray-700 hover:bg-gray-50'}`}>
        {children}
    </button>
);

const SmallBtn: React.FC<{ children: React.ReactNode, onClick: () => void }> = ({ children, onClick }) => (
    <button onClick={onClick} className="menu-hover h-8 rounded text-xs font-medium text-gray-600 bg-gray-200 hover:bg-gray-300 active:scale-95 transition-colors">
        {children}
    </button>
);
    
