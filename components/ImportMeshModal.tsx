import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { PolyNet } from '../types';
import { findMissingFile, MESH_EXTENSIONS, RawMesh, readMeshFiles } from '../utils/meshFiles';
import { PreparedMesh, prepareMesh, suggestMerge } from '../utils/meshPrepare';
import { createFlatNet, createSourceFromMesh } from '../utils/meshToNet';
import { count, t } from '../utils/i18n';
import { UnfoldDialog } from './UnfoldDialog';

interface ImportMeshModalProps {
  uiTheme: 'light' | 'dark';
  files: File[];
  onFilesChange: (files: File[]) => void;
  onClose: () => void;
  onImport: (net: PolyNet) => void;
  allowsTouching: boolean;
  onAllowsTouchingChange: (allowed: boolean) => void;
}

const isCsv = (file: File) => file.name.toLowerCase().endsWith('.csv');
const nextFrame = () => new Promise(resolve => setTimeout(resolve, 30));

export const ImportMeshModal: React.FC<ImportMeshModalProps> = ({ uiTheme, files, onFilesChange, onClose, onImport, allowsTouching, onAllowsTouchingChange }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState<RawMesh | null>(null);
  const [mesh, setMesh] = useState<PreparedMesh | null>(null);
  const [mergeCoplanar, setMergeCoplanar] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);

  const check = async (source: RawMesh, merge: boolean, isCurrent: () => boolean = () => true) => {
    setIsReading(true);
    setMessage(null);
    await nextFrame(); // lets the dialog show that it is busy
    if (!isCurrent()) return;
    try {
      setMesh(prepareMesh(source, merge));
    } catch (error) {
      setMesh(null);
      setMessage((error as Error).message);
    }
    setIsReading(false);
  };

  useEffect(() => {
    let current = true;
    setRaw(null);
    setMesh(null);
    setMessage(null);
    if (files.length === 0) return;
    void (async () => {
      setIsReading(true);
      try {
        const missing = await findMissingFile(files);
        const loaded = missing ? null : await readMeshFiles(files);
        if (!current) return;
        setMessage(missing);
        if (loaded) {
          setRaw(loaded);
          setMergeCoplanar(suggestMerge(loaded));
          await check(loaded, suggestMerge(loaded), () => current);
        }
      } catch (error) {
        console.error(error);
        if (current) setMessage((error as Error).message || t('This file could not be read.'));
      }
      if (current) setIsReading(false);
    })();
    return () => { current = false; };
  }, [files]);

  const chooseFiles = (chosen: File[]) => {
    if (chosen.length === 0) return;
    // The second half of a CSV pair may come on its own.
    const completesPair = files.length === 1 && chosen.length === 1 && !raw && isCsv(files[0]) && isCsv(chosen[0]) && files[0].name !== chosen[0].name;
    onFilesChange(completesPair ? [...files, ...chosen] : chosen);
  };

  const source = useMemo(() => (mesh && !mesh.isFlat && !isReading ? createSourceFromMesh(mesh) : null), [mesh, isReading]);
  const flatNet = useMemo(() => (mesh?.isFlat ? createFlatNet(mesh) : null), [mesh]);

  const summary = mesh && [
    count(mesh.polygons.length, 'face'),
    count(mesh.vertexCount, 'vertex'),
    t(mesh.isFlat ? 'flat net' : mesh.isClosed ? 'closed surface' : 'open surface'),
    ...(mesh.bodyCount > 1 ? [t('{n} separate bodies', { n: mesh.bodyCount })] : [])
  ].join(' · ');

  return (
    <UnfoldDialog
      uiTheme={uiTheme}
      title={t('Import Mesh')}
      subtitle={t('STL, OBJ, OFF, PLY, 3MF, AMF, GLB, DAE, FBX, 3DS, WRL, VTK, or the two CSV files from Export Mesh.')}
      actionLabel={t('Import')}
      source={source}
      readyNet={flatNet}
      onClose={onClose}
      onUse={onImport}
      allowsTouching={allowsTouching}
      onAllowsTouchingChange={onAllowsTouchingChange}
    >
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="menu-surface menu-hover flex w-full items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-60"
      >
        <FolderOpen size={16} className="shrink-0" />
        <span className="min-w-0 break-words">{files.length > 0 ? files.map(file => file.name).join(', ') : t('Choose files, or drop them on the window')}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        accept={MESH_EXTENSIONS.join(',')}
        onChange={event => {
          chooseFiles(Array.from(event.target.files || []));
          event.target.value = '';
        }}
      />

      {message && <div className="text-sm text-red-600">{message}</div>}
      {isReading && <div className="text-sm text-gray-500">{t('Reading and checking…')}</div>}

      {mesh && !isReading && (
        <div className="space-y-1 text-xs text-gray-500">
          <div className="text-sm font-medium text-gray-700">{summary}</div>
          {mesh.notes.map(note => <div key={note}>{note}</div>)}
        </div>
      )}

      {raw && !mesh?.isFlat && (
        <label className="menu-surface flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
          <span>{t('Merge coplanar faces')}</span>
          <input
            type="checkbox"
            checked={mergeCoplanar}
            disabled={isReading}
            onChange={event => {
              setMergeCoplanar(event.target.checked);
              void check(raw, event.target.checked);
            }}
          />
        </label>
      )}
    </UnfoldDialog>
  );
};
