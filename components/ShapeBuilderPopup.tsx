import React, { useMemo, useState } from 'react';
import { Calculator, Check, X } from 'lucide-react';
import { ExactShape, FaceDefinition } from '../types';
import { evaluateExact } from '../utils/expression';
import { count, t, TextKey } from '../utils/i18n';
import {
  createKiteFaceDefinition,
  createParallelogramFaceDefinition,
  createSymmetricPentagonFaceDefinition,
  createTrapezoidFaceDefinition,
  createTriangleFaceDefinition
} from '../utils/math';
import { TriangleGiven, TriangleKey, TriangleValues, isTriangleLength, solveTriangle } from '../utils/triangle';
import { CalculatorPopup } from './CalculatorPopup';
import { MenuPanel } from './MenuPanel';

type BuilderKind = 'triangle' | 'kite' | 'trapezoid' | 'parallelogram' | 'pentagon';

interface ShapeBuilderPopupProps {
  kind: BuilderKind;
  top: number;
  uiTheme: 'light' | 'dark';
  onClose: () => void;
  onCreate: (definition: FaceDefinition) => void;
}

type FieldMap = Record<string, string>;

const fieldSections: Record<BuilderKind, Array<{ title: TextKey; columns?: number; fields: Array<{ key: string; label: TextKey; suffix: '' | 'deg' }> }>> = {
  triangle: [
    {
      title: 'Sides',
      columns: 3,
      fields: [
        { key: 'a', label: 'Side a', suffix: '' },
        { key: 'b', label: 'Side b', suffix: '' },
        { key: 'c', label: 'Side c', suffix: '' }
      ]
    },
    {
      title: 'Angles',
      columns: 3,
      fields: [
        { key: 'A', label: 'Angle A', suffix: 'deg' },
        { key: 'B', label: 'Angle B', suffix: 'deg' },
        { key: 'C', label: 'Angle C', suffix: 'deg' }
      ]
    },
    {
      title: 'Heights',
      columns: 3,
      fields: [
        { key: 'ha', label: 'Height ha', suffix: '' },
        { key: 'hb', label: 'Height hb', suffix: '' },
        { key: 'hc', label: 'Height hc', suffix: '' }
      ]
    }
  ],
  kite: [
    {
      title: 'Deltoid / Kite',
      fields: [
        { key: 'sideA', label: 'Top side pair', suffix: '' },
        { key: 'sideB', label: 'Bottom side pair', suffix: '' },
        { key: 'angle', label: 'Top angle', suffix: 'deg' }
      ]
    }
  ],
  trapezoid: [
    {
      title: 'Trapezoid',
      fields: [
        { key: 'topWidth', label: 'Top width', suffix: '' },
        { key: 'bottomWidth', label: 'Bottom width', suffix: '' },
        { key: 'height', label: 'Height', suffix: '' },
        { key: 'offset', label: 'Top offset', suffix: '' }
      ]
    }
  ],
  parallelogram: [
    {
      title: 'Parallelogram',
      fields: [
        { key: 'baseWidth', label: 'Base width', suffix: '' },
        { key: 'sideLength', label: 'Side length', suffix: '' },
        { key: 'angle', label: 'Left bottom angle', suffix: 'deg' }
      ]
    }
  ],
  pentagon: [
    {
      title: 'Symmetric Pentagon',
      fields: [
        { key: 'baseWidth', label: 'Base width', suffix: '' },
        { key: 'shoulderWidth', label: 'Shoulder width', suffix: '' },
        { key: 'wallHeight', label: 'Wall height', suffix: '' },
        { key: 'roofHeight', label: 'Roof height', suffix: '' }
      ]
    }
  ]
};

const initialValues: Record<BuilderKind, FieldMap> = {
  triangle: { a: '1', b: '1', c: '1', A: '', B: '', C: '', ha: '', hb: '', hc: '' },
  kite: { sideA: '1', sideB: '0.7', angle: '72' },
  trapezoid: { topWidth: '0.8', bottomWidth: '1.2', height: '0.8', offset: '0.2' },
  parallelogram: { baseWidth: '1', sideLength: '0.8', angle: '65' },
  pentagon: { baseWidth: '1.2', shoulderWidth: '0.8', wallHeight: '0.5', roofHeight: '0.6' }
};

const titles: Record<BuilderKind, TextKey> = {
  triangle: 'Arbitrary Triangle',
  kite: 'Deltoid / Kite',
  trapezoid: 'Trapezoid',
  parallelogram: 'Parallelogram',
  pentagon: 'Symmetric Pentagon'
};

// Accepts 1.5, 1,5, 1/2, sqrt(3) and Sqrt[3].
const parseValue = (value: string): number | null => evaluateExact(value)?.value ?? null;

// What was typed, for the exact export.
const getExactValue = (value: string) => {
  const result = evaluateExact(value)!;
  return result.exact ?? result.value;
};

// Says what is wrong with the entered values, or null when they define a proper polygon.
function findProblem(kind: Exclude<BuilderKind, 'triangle'>, fields: FieldMap): string | null {
  const allFields = fieldSections[kind].flatMap(section => section.fields);
  const missing = allFields.find(field => parseValue(fields[field.key]) === null);
  if (missing) return t('{field} needs a number.', { field: t(missing.label) });
  const notPositive = allFields.find(field => field.key !== 'offset' && parseValue(fields[field.key])! <= 0);
  if (notPositive) return t('{field} must be greater than 0.', { field: t(notPositive.label) });

  const value = (key: string) => parseValue(fields[key])!;
  if (kind === 'parallelogram' && value('angle') >= 180) return t('The angle must be smaller than 180°.');
  if (kind === 'kite') {
    if (value('angle') >= 360) return t('The top angle must be smaller than 360°.');
    const shortest = value('angle') > 180 ? value('sideA') : value('sideA') * Math.sin(value('angle') * Math.PI / 360);
    if (value('sideB') <= shortest) return t('The bottom sides are too short to meet. They must be longer than {length}.', { length: Number(shortest.toPrecision(4)) });
  }
  return null;
}

const formatComputed = (value: number) => String(Number(value.toPrecision(7)));

function describeTriangle(given: TriangleKey[], solved: TriangleValues | null) {
  if (solved) return t('Enter any three values. The gray ones are calculated from them.');
  if (given.length < 3) return t('Enter {values}.', { values: count(3 - given.length, 'more value') });
  return given.some(isTriangleLength)
    ? t('These three values do not form a triangle.')
    : t('Enter at least one side or height, the angles alone do not set the size.');
}

export const ShapeBuilderPopup: React.FC<ShapeBuilderPopupProps> = ({ kind, top, uiTheme, onClose, onCreate }) => {
  const [values, setValues] = useState<FieldMap>(initialValues[kind]);
  const [error, setError] = useState<string | null>(null);
  const [activeCalcField, setActiveCalcField] = useState<string | null>(null);

  // The three triangle values the user set last, oldest first. All the others are calculated.
  const [given, setGiven] = useState<TriangleKey[]>(['a', 'b', 'c']);
  const solvedTriangle = useMemo(() => {
    if (kind !== 'triangle') return null;
    const known: TriangleGiven = {};
    given.forEach(key => { known[key] = parseValue(values[key]) ?? NaN; });
    return solveTriangle(known);
  }, [given, kind, values]);

  const isComputed = (key: string) => kind === 'triangle' && !given.includes(key as TriangleKey);
  const getFieldText = (key: string) =>
    !isComputed(key) ? values[key] : solvedTriangle ? formatComputed(solvedTriangle[key as TriangleKey]) : '';

  const setField = (key: string, text: string) => {
    setValues(prev => ({ ...prev, [key]: text }));
    setError(null);
    if (kind !== 'triangle') return;
    setGiven(prev => {
      const next = prev.filter(item => item !== key);
      if (!text.trim()) return next;
      next.push(key as TriangleKey);
      if (next.length <= 3) return next;
      const oldest = next.findIndex((_, index) => next.some((item, other) => other !== index && isTriangleLength(item)));
      return next.filter((_, index) => index !== oldest);
    });
  };

  const handleApply = () => {
    let definition: FaceDefinition | null = null;

    if (kind === 'triangle') {
      if (!solvedTriangle) {
        setError(describeTriangle(given, null));
        return;
      }
      definition = createTriangleFaceDefinition(solvedTriangle.a, solvedTriangle.b, solvedTriangle.c);
    } else if (findProblem(kind, values)) {
      setError(findProblem(kind, values));
      return;
    } else if (kind === 'kite') {
      const sideA = parseValue(values.sideA);
      const sideB = parseValue(values.sideB);
      const angle = parseValue(values.angle);
      if (sideA && sideB && angle) {
        definition = createKiteFaceDefinition(sideA, sideB, angle);
      }
    } else if (kind === 'trapezoid') {
      const topWidth = parseValue(values.topWidth);
      const bottomWidth = parseValue(values.bottomWidth);
      const height = parseValue(values.height);
      const offset = parseValue(values.offset);
      if (topWidth && bottomWidth && height && offset !== null) {
        definition = createTrapezoidFaceDefinition(topWidth, bottomWidth, height, offset);
      }
    } else if (kind === 'parallelogram') {
      const baseWidth = parseValue(values.baseWidth);
      const sideLength = parseValue(values.sideLength);
      const angle = parseValue(values.angle);
      if (baseWidth && sideLength && angle) {
        definition = createParallelogramFaceDefinition(baseWidth, sideLength, angle);
      }
    } else if (kind === 'pentagon') {
      const baseWidth = parseValue(values.baseWidth);
      const shoulderWidth = parseValue(values.shoulderWidth);
      const wallHeight = parseValue(values.wallHeight);
      const roofHeight = parseValue(values.roofHeight);
      if (baseWidth && shoulderWidth && wallHeight !== null && roofHeight) {
        definition = createSymmetricPentagonFaceDefinition(baseWidth, shoulderWidth, wallHeight, roofHeight);
      }
    }

    if (!definition) {
      setError(t('Those values do not define a valid polygon yet.'));
      return;
    }

    const exact: ExactShape = kind === 'triangle'
      ? { kind: 'given-triangle', given: given.map(key => [key, getExactValue(values[key])]), sides: [solvedTriangle!.a, solvedTriangle!.b, solvedTriangle!.c] }
      : { kind: kind === 'pentagon' ? 'house' : kind, args: fieldSections[kind].flatMap(section => section.fields).map(field => getExactValue(values[field.key])) };
    onCreate({ ...definition, exact });
    onClose();
  };


  return (
    <>
      <MenuPanel
        className={`w-[460px] max-w-[calc(100vw-6rem)] rounded-2xl border border-gray-200 bg-white shadow-2xl ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}
        style={{ top }}
        onKeyDown={event => {
          if (event.target instanceof HTMLButtonElement) return;
          if (event.key !== 'Enter' || activeCalcField) return;
          event.preventDefault();
          handleApply();
        }}
      >
        <div className="menu-subtle flex items-center justify-between bg-gray-50 border-b border-gray-200 px-5 py-4">
          <div>
            <div className="text-base font-semibold text-gray-800">{t(titles[kind])}</div>
            <div className="text-xs text-gray-500">{t('Enter ratios or lengths. PolyLab keeps the exact proportions you type.')}</div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-4">
            {fieldSections[kind].map(section => (
              <section key={section.title} className="space-y-2">
                {kind === 'triangle' && (
                  <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{t(section.title)}</div>
                )}
                <div className={`grid gap-3 ${section.columns === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
                  {section.fields.map(field => (
                    <label key={field.key} className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">{t(field.label)}</span>
                      <div className="menu-surface flex items-center rounded-lg border border-gray-300 bg-white focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
                        <input
                          type="text"
                          value={getFieldText(field.key)}
                          onFocus={event => event.target.select()}
                          onChange={event => setField(field.key, event.target.value)}
                          className={`min-w-0 flex-1 rounded-l-lg px-3 py-2 text-sm outline-none ${isComputed(field.key) ? 'text-gray-400' : 'text-gray-800'}`}
                        />
                        {field.suffix && <span className="px-2 text-xs text-gray-400">{t(field.suffix)}</span>}
                        <button
                          type="button"
                          onClick={() => setActiveCalcField(field.key)}
                          className="border-l border-gray-200 px-2 text-gray-400 hover:text-blue-600"
                          title={t('Open calculator for {field}', { field: t(field.label) })}
                        >
                          <Calculator size={15} />
                        </button>
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            ))}
          </div>

          {kind === 'triangle' && !error && (
            <div className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700">
              {describeTriangle(given, solvedTriangle)}
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
        </div>

        <div className="menu-subtle flex items-center justify-end gap-3 border-t border-gray-200 bg-gray-50 px-5 py-4">
          <button onClick={onClose} className="menu-hover rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">
            {t('Cancel')}
          </button>
          <button onClick={handleApply} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            <Check size={16} />
            {t('Use Shape')}
          </button>
        </div>
      </MenuPanel>

      {activeCalcField && (
        <CalculatorPopup
          initialExpression={getFieldText(activeCalcField)}
          isAngle={fieldSections[kind].some(section => section.fields.some(field => field.key === activeCalcField && field.suffix === 'deg'))}
          uiTheme={uiTheme}
          onClose={() => setActiveCalcField(null)}
          onApply={(value, exact, text) => {
            setField(activeCalcField, /^-?[\d.,]+$/.test(text) ? text : exact ?? value.toString());
            setActiveCalcField(null);
          }}
        />
      )}
    </>
  );
};
