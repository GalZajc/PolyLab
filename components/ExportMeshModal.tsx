import React, { useEffect, useState } from 'react';
import { Download, LoaderCircle, X } from 'lucide-react';
import { ExactExportReport } from '../types';

export interface MeshExportOptions {
  exportMode: '2d' | '3d';
  deduplicateVertices: boolean;
  triangulate: boolean;
}

interface ExportMeshModalProps {
  uiTheme: 'light' | 'dark';
  selectedFaceCount: number;
  totalFaceCount: number;
  onClose: () => void;
  onExportVertices: (options: MeshExportOptions) => void;
  onExportIndices: (options: MeshExportOptions) => void;
  onExportExact: (options: MeshExportOptions) => Promise<ExactExportReport | null>;
}

const STOPPING = 'Stopping';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function describeReport(report: ExactExportReport): string {
  if (report.error) return report.error;
  const { vertices = 0, polygons = 0, approximate = 0, looseAngles = [], inexactFaces = 0 } = report;
  const saved = `Saved ${plural(vertices, 'vertex', 'vertices')} and ${plural(polygons, 'polygon', 'polygons')}`;
  if (approximate === 0) return `${saved}, all exact.`;
  const angles = looseAngles.slice(0, 3).map(angle => `${Number(angle.toFixed(4))}°`).join(', ') + (looseAngles.length > 3 ? ', ...' : '');
  const reasons = [
    looseAngles.length > 0 && `nothing determines the fold ${looseAngles.length === 1 ? 'angle' : 'angles'} ${angles}`,
    inexactFaces > 0 && `${plural(inexactFaces, 'face has', 'faces have')} no exact definition`
  ].filter(Boolean).join(' and ') || 'no formula of reasonable length was found';
  return `${saved}. ${plural(approximate, 'vertex is', 'vertices are')} given to 30 digits only, because ${reasons}.`;
}

export const ExportMeshModal: React.FC<ExportMeshModalProps> = ({
  uiTheme,
  selectedFaceCount,
  totalFaceCount,
  onClose,
  onExportVertices,
  onExportIndices,
  onExportExact
}) => {
  const [exportMode, setExportMode] = useState<'2d' | '3d'>('3d');
  const [deduplicateVertices, setDeduplicateVertices] = useState(false);
  const [triangulate, setTriangulate] = useState(false);
  const [progress, setProgress] = useState<string | null>(null); // while Mathematica works
  const [report, setReport] = useState<ExactExportReport | null>(null);

  useEffect(() => {
    const stopListening = window.polylab.onExportExactProgress(text => setProgress(current => current === null || current === STOPPING ? current : text));
    return () => {
      stopListening();
      void window.polylab.cancelExportExact();
    };
  }, []);

  const exportExact = async () => {
    setReport(null);
    setProgress('Starting Mathematica');
    const result = await onExportExact({ exportMode, deduplicateVertices, triangulate });
    setProgress(null);
    setReport(result);
  };

  const cancel = () => {
    if (progress === null) {
      onClose();
      return;
    }
    setProgress(STOPPING);
    void window.polylab.cancelExportExact();
  };

  const exportCount = selectedFaceCount > 0 ? selectedFaceCount : totalFaceCount;

  return (
    <div className={`absolute inset-0 z-[80] flex items-center justify-center bg-black/30 ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`}>
      <div className="menu-panel w-[32rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="menu-subtle rounded-t-2xl flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div>
            <div className="text-base font-semibold text-gray-800">Export Mesh</div>
            <div className="text-xs text-gray-500">
              Exporting {exportCount} face{exportCount === 1 ? '' : 's'} as two CSV files or one exact MX file.
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close Export Mesh">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <div className="menu-surface rounded-lg border border-gray-200 bg-gray-50 p-1">
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setExportMode('2d')}
                className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${exportMode === '2d' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                2D
              </button>
              <button
                type="button"
                onClick={() => setExportMode('3d')}
                className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${exportMode === '3d' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                3D
              </button>
            </div>
          </div>
          <label className="menu-surface flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
            <span>Remove duplicated vertices</span>
            <input
              type="checkbox"
              checked={deduplicateVertices}
              onChange={event => setDeduplicateVertices(event.target.checked)}
            />
          </label>
          <label className="menu-surface flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
            <span>Triangulize</span>
            <input
              type="checkbox"
              checked={triangulate}
              onChange={event => setTriangulate(event.target.checked)}
            />
          </label>
          <div className="text-xs text-gray-500">
            If nothing is selected, the whole net is exported. The MX file holds fractions and roots, with edges of length 1.
          </div>
          {progress !== null && (
            <div className="flex items-center gap-2 text-xs text-blue-600">
              <LoaderCircle size={14} className="animate-spin" />
              {progress} ...
            </div>
          )}
          {report && (
            <div className={`rounded-lg px-3 py-2 text-xs ${report.error ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'}`}>
              <div>{describeReport(report)}</div>
              {!report.error && <code className="mt-1 block select-text break-all">{`{v, f} = Import["${report.file}"]`}</code>}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
          <button type="button" onClick={cancel} className="menu-hover rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onExportVertices({ exportMode, deduplicateVertices, triangulate })}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Download size={16} />
            Vertices CSV
          </button>
          <button
            type="button"
            onClick={() => onExportIndices({ exportMode, deduplicateVertices, triangulate })}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Download size={16} />
            Indices CSV
          </button>
          <button
            type="button"
            disabled={progress !== null}
            onClick={() => void exportExact()}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            title="Exact coordinates for Mathematica"
          >
            <Download size={16} />
            Exact MX
          </button>
        </div>
      </div>
    </div>
  );
};
