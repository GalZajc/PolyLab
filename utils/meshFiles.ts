// Reads mesh files into plain points and polygons, without checking or repairing them.
import * as THREE from 'three';
import { t } from './i18n';

export interface RawMesh {
  points: number[][];
  polygons: number[][];
  /** CSS colour per polygon, where the file has them. */
  colors?: (string | undefined)[];
  /** PolyLab's own export: coordinates already are in its units and directions. */
  native?: boolean;
}

export const MESH_EXTENSIONS = ['.csv', '.stl', '.obj', '.off', '.ply', '.3mf', '.amf', '.glb', '.gltf', '.dae', '.fbx', '.3ds', '.wrl', '.vtk', '.vtp'];

export const isMeshFile = (name: string) => MESH_EXTENSIONS.includes(extensionOf(name));

const extensionOf = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();

const toCssColor = (channels: number[]) =>
  `#${channels.slice(0, 3).map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;

/** Text that explains which file is still missing, or null when the chosen files form a mesh. */
export async function findMissingFile(files: File[]): Promise<string | null> {
  const csv = files.filter(file => extensionOf(file.name) === '.csv');
  if (csv.length !== 1 || files.length !== 1) return null;
  const rows = parseCsvRows(await csv[0].text());
  if (rows.length > 0 && rows.every(row => row.length === 9)) return null;
  return isIndexTable(rows)
    ? t('This CSV holds the indices. Add the CSV with the vertices.')
    : t('This CSV holds the vertices. Add the CSV with the indices.');
}

// The VTK loader looks at the first 250 bytes and fails on files that are shorter.
function padToHeader(buffer: ArrayBuffer): ArrayBuffer {
  if (buffer.byteLength >= 250) return buffer;
  const padded = new Uint8Array(250).fill(10); // line feeds
  padded.set(new Uint8Array(buffer));
  return padded.buffer;
}

export async function readMeshFiles(files: File[]): Promise<RawMesh> {
  const file = files[0];
  if (files.some(item => !isMeshFile(item.name))) {
    throw new Error(t('PolyLab cannot read {file}.', { file: files.find(item => !isMeshFile(item.name))!.name }));
  }
  if (files.every(item => extensionOf(item.name) === '.csv')) return readCsv(await Promise.all(files.map(item => item.text())));
  if (files.length > 1) throw new Error(t('Choose one mesh file, or two CSV files with vertices and indices.'));

  const buffer = await file.arrayBuffer();
  const text = () => new TextDecoder().decode(buffer);
  switch (extensionOf(file.name)) {
    case '.stl': return readStl(buffer);
    case '.obj': return readObj(text());
    case '.off': return readOff(text());
    case '.ply': return readPly(buffer);
    default: return readWithThree(extensionOf(file.name), buffer, text);
  }
}

// ---- CSV, as written by Export Mesh ----

function parseCsvRows(text: string): number[][] {
  return text.split(/\r?\n/)
    .map(line => line.trim().split(/[\s,;]+/).filter(Boolean).map(Number))
    .filter(row => row.length > 0 && row.every(Number.isFinite));
}

const isIndexTable = (rows: number[][]) =>
  rows.length > 0 && rows.every(row => row.length >= 3 && row.every(value => Number.isInteger(value) && value >= 0));

function readCsv(texts: string[]): RawMesh {
  const tables = texts.map(parseCsvRows);
  if (tables.length === 1) {
    if (!tables[0].length || tables[0].some(row => row.length !== 9)) throw new Error(t('A CSV mesh needs two files: vertices and indices.'));
    const points = tables[0].flatMap(row => [row.slice(0, 3), row.slice(3, 6), row.slice(6, 9)]);
    return { points, polygons: tables[0].map((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]) };
  }
  if (tables.length !== 2) throw new Error(t('Choose exactly two CSV files: vertices and indices.'));

  for (const [vertices, indices] of [tables, [tables[1], tables[0]]]) {
    const width = vertices[0]?.length;
    if ((width !== 2 && width !== 3) || vertices.some(row => row.length !== width) || !isIndexTable(indices)) continue;
    let lowest = Infinity;
    let highest = -Infinity;
    indices.forEach(row => row.forEach(index => { lowest = Math.min(lowest, index); highest = Math.max(highest, index); }));
    const base = lowest === 1 && highest === vertices.length ? 1 : 0;
    if (highest - base >= vertices.length) continue;
    return {
      points: vertices.map(row => [row[0], row[1], row[2] ?? 0]),
      polygons: indices.map(row => row.map(index => index - base)),
      native: true
    };
  }
  throw new Error(t('These two CSV files do not fit together as vertices and indices.'));
}

// ---- STL ----

function readStl(buffer: ArrayBuffer): RawMesh {
  const view = new DataView(buffer);
  const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const points: number[][] = [];
  if (count > 0 && 84 + 50 * count <= buffer.byteLength) {
    for (let i = 0; i < count; i += 1) {
      for (let corner = 0; corner < 3; corner += 1) {
        const at = 84 + 50 * i + 12 + 12 * corner;
        points.push([view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true)]);
      }
    }
  } else {
    for (const match of new TextDecoder().decode(buffer).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
      points.push([Number(match[1]), Number(match[2]), Number(match[3])]);
    }
  }
  return { points, polygons: Array.from({ length: Math.floor(points.length / 3) }, (_, i) => [3 * i, 3 * i + 1, 3 * i + 2]) };
}

// ---- OBJ, OFF, PLY: read here because their polygons are worth keeping whole ----

function readObj(text: string): RawMesh {
  const points: number[][] = [];
  const polygons: number[][] = [];
  for (const line of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const [keyword, ...parts] = line.trim().split(/\s+/);
    if (keyword === 'v') points.push(parts.slice(0, 3).map(Number));
    else if (keyword === 'f') {
      polygons.push(parts.filter(part => !part.startsWith('#')).map(part => {
        const index = Number.parseInt(part, 10);
        return index < 0 ? points.length + index : index - 1;
      }));
    }
  }
  return { points, polygons };
}

function readOff(text: string): RawMesh {
  const lines = text.split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean);
  const header = lines[0].match(/^(ST)?(C)?(N)?OFF\b/i);
  if (header) {
    lines[0] = lines[0].slice(header[0].length).trim();
    if (!lines[0]) lines.shift();
  }
  const [pointCount, faceCount] = lines[0].split(/\s+/).map(Number);
  const rows = lines.slice(1).map(line => line.split(/\s+/).map(Number));
  const polygons: number[][] = [];
  const colors: (string | undefined)[] = [];
  lines.slice(1 + pointCount, 1 + pointCount + faceCount).forEach(line => {
    const parts = line.split(/\s+/);
    const count = Number(parts[0]);
    polygons.push(parts.slice(1, 1 + count).map(Number));
    const color = parts.slice(1 + count);
    const isFraction = color.some(value => value.includes('.'));
    colors.push(color.length >= 3 ? toCssColor(color.map(value => Number(value) * (isFraction ? 255 : 1))) : undefined);
  });
  return { points: rows.slice(0, pointCount).map(row => row.slice(0, 3)), polygons, colors };
}

type PlyProperty = { name: string; type: string; countType?: string };

function readPly(buffer: ArrayBuffer): RawMesh {
  const head = new TextDecoder('latin1').decode(buffer.slice(0, 65536));
  const end = head.match(/end_header\r?\n/);
  if (!head.startsWith('ply') || !end) throw new Error(t('This PLY file has no valid header.'));
  const headerLines = head.slice(0, end.index).split(/\r?\n/);
  const format = headerLines.find(line => line.startsWith('format'))?.split(/\s+/)[1];
  const elements: { name: string; count: number; properties: PlyProperty[] }[] = [];
  for (const line of headerLines) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'element') elements.push({ name: parts[1], count: Number(parts[2]), properties: [] });
    else if (parts[0] === 'property') {
      elements[elements.length - 1].properties.push(parts[1] === 'list'
        ? { name: parts[4], countType: parts[2], type: parts[3] }
        : { name: parts[2], type: parts[1] });
    }
  }

  const start = end.index! + end[0].length;
  let next: (type: string) => number;
  if (format === 'ascii') {
    const tokens = new TextDecoder().decode(buffer.slice(start)).split(/\s+/).filter(Boolean);
    let at = 0;
    next = () => Number(tokens[at++]);
  } else {
    const view = new DataView(buffer);
    const little = format === 'binary_little_endian';
    let at = start;
    next = type => {
      const [size, read] = ({
        char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
        short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
        int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
        float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64']
      } as Record<string, [number, string]>)[type];
      const value = (view as any)[read](at, little);
      at += size;
      return value;
    };
  }

  const points: number[][] = [];
  const polygons: number[][] = [];
  const colors: (string | undefined)[] = [];
  for (const element of elements) {
    for (let i = 0; i < element.count; i += 1) {
      const row: Record<string, any> = {};
      for (const property of element.properties) {
        row[property.name] = property.countType
          ? Array.from({ length: next(property.countType) }, () => next(property.type))
          : next(property.type);
      }
      if (element.name === 'vertex') points.push([row.x, row.y, row.z]);
      else if (element.name === 'face') {
        polygons.push(row.vertex_indices || row.vertex_index || []);
        const scale = element.properties.some(p => p.name === 'red' && p.type.startsWith('float')) ? 255 : 1;
        colors.push(row.red === undefined ? undefined : toCssColor([row.red, row.green, row.blue].map(value => value * scale)));
      }
    }
  }
  return { points, polygons, colors };
}

// ---- Everything else goes through the loaders that come with three.js ----

async function readWithThree(extension: string, buffer: ArrayBuffer, text: () => string): Promise<RawMesh> {
  const load = async (): Promise<any> => {
    switch (extension) {
      case '.3mf': return new (await import('three/examples/jsm/loaders/3MFLoader.js')).ThreeMFLoader().parse(buffer);
      case '.amf': return new (await import('three/examples/jsm/loaders/AMFLoader.js')).AMFLoader().parse(buffer);
      case '.dae': return new (await import('three/examples/jsm/loaders/ColladaLoader.js')).ColladaLoader().parse(text(), '').scene;
      case '.fbx': return new (await import('three/examples/jsm/loaders/FBXLoader.js')).FBXLoader().parse(buffer, '');
      case '.3ds': return new (await import('three/examples/jsm/loaders/TDSLoader.js')).TDSLoader().parse(buffer, '');
      case '.wrl': return new (await import('three/examples/jsm/loaders/VRMLLoader.js')).VRMLLoader().parse(text(), '');
      case '.vtk':
      case '.vtp': return new (await import('three/examples/jsm/loaders/VTKLoader.js')).VTKLoader().parse(padToHeader(buffer), '');
      default: {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        return (await new GLTFLoader().parseAsync(extension === '.glb' ? buffer : text(), '')).scene;
      }
    }
  };

  const loaded = await load();
  const root: THREE.Object3D = loaded.isBufferGeometry ? new THREE.Mesh(loaded) : loaded;
  const points: number[][] = [];
  const polygons: number[][] = [];
  root.updateMatrixWorld(true);
  root.traverse((object: any) => {
    const position = object.isMesh && object.geometry?.getAttribute('position');
    if (!position) return;
    const first = points.length;
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) points.push(point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld).toArray());
    const index = object.geometry.getIndex();
    const count = index ? index.count : position.count;
    const mirrored = object.matrixWorld.determinant() < 0;
    for (let i = 0; i + 2 < count; i += 3) {
      const triangle = [i, i + 1, i + 2].map(k => first + (index ? index.getX(k) : k));
      polygons.push(mirrored ? triangle.reverse() : triangle);
    }
  });
  return { points, polygons };
}
