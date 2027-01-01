
import React, { useState, useRef, useMemo, useEffect } from 'react';
import { X, Printer, FileDown, LayoutGrid, Maximize, RotateCw } from 'lucide-react';
import { PolyNet, Point2D, PlacedFace } from '../types';
import { applyTransform2D, build3DCoincidenceGraph, createTransform2D, faceEdgeRefKey, generateGlueTab, getAllComponents, getConnectionForFaceEdge, getEdgeWorldPoints, getPlanarComponent, isPointInPolygon } from '../utils/math';
import type { PackPiece, PackResult } from '../utils/packing';
import { getNetCuts, getOutlinePath } from '../utils/cuts';
import { startPacking } from '../utils/unfoldSearch';
import { createPrintPage } from '../utils/printPage';
import { t } from '../utils/i18n';

interface PrintModalProps {
  net: PolyNet;
  selectedFaceIds: Set<string>;
  uiTheme: 'light' | 'dark';
  paperTheme: 'light' | 'dark' | 'custom';
  customPaperColor?: string;
  onClose: () => void;
}

// Paper dimensions in mm
const PAPER_SIZES = {
    'A4': { width: 210, height: 297 },
    'A3': { width: 297, height: 420 },
    'Letter': { width: 215.9, height: 279.4 }
};

const MAX_MARGIN = 50; // mm
const MARGINS = [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']] as const;
const CUT_DASH = 1.5; // mm
const PIECE_GAP = 1; // mm between arranged nets, measured from their glue tabs

interface TabRef {
  faceId: string;
  edgeIndex: number;
}

interface Arrangement extends PackResult {
  /** The tabs the arrangement left room for. */
  tabs: TabRef[];
}

function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const onSegment = (p: Point2D, q: Point2D, r: Point2D) =>
    Math.min(p.x, r.x) <= q.x && q.x <= Math.max(p.x, r.x) &&
    Math.min(p.y, r.y) <= q.y && q.y <= Math.max(p.y, r.y);

  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  if (d1 === 0 && onSegment(a1, b1, a2)) return true;
  if (d2 === 0 && onSegment(a1, b2, a2)) return true;
  if (d3 === 0 && onSegment(b1, a1, b2)) return true;
  if (d4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

interface Outline {
  points: Point2D[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function createOutline(points: Point2D[]): Outline {
  const outline = { points, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  points.forEach(({ x, y }) => {
    outline.minX = Math.min(outline.minX, x); outline.maxX = Math.max(outline.maxX, x);
    outline.minY = Math.min(outline.minY, y); outline.maxY = Math.max(outline.maxY, y);
  });
  return outline;
}

function outlinesIntersect(a: Outline, b: Outline): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY && polygonIntersectsPolygon(a.points, b.points);
}

// How badly a glue tab would lie over the faces and over the tabs that are there already.
function scoreTab(tab: Outline, faces: Outline[], tabs: Outline[]): number {
  let score = 0;
  faces.forEach(face => {
    if (!outlinesIntersect(tab, face)) return;
    score += 100;
    tab.points.slice(1, -1).forEach(point => {
      if (isPointInPolygon(point, face.points)) score += 10;
    });
  });
  tabs.forEach(existing => {
    if (outlinesIntersect(tab, existing)) score += 25;
  });
  return score;
}

function polygonIntersectsPolygon(a: Point2D[], b: Point2D[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j];
      const b2 = b[(j + 1) % b.length];
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }

  return isPointInPolygon(a[0], b) || isPointInPolygon(b[0], a);
}

const getTransform = (face: PlacedFace) => createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);

function getTabPoints(face: PlacedFace, edgeIndex: number, height: number, angle: number): Point2D[] {
  const [p1, p2] = getEdgeWorldPoints(face.def.vertices, getTransform(face), edgeIndex);
  return Math.hypot(p1.x - p2.x, p1.y - p2.y) <= 1 ? [] : generateGlueTab(p1, p2, height, angle);
}

// Which edges of the printed faces get a glue tab
function chooseTabs(net: PolyNet, facesToPrint: PlacedFace[], strategy: 'all' | 'shared3d', height: number, angle: number): TabRef[] {
  const printedFaceIds = new Set(facesToPrint.map(face => face.id));
  const result: TabRef[] = [];
  const getOutline = (face: PlacedFace) => createOutline(face.def.vertices.map(vertex => applyTransform2D(getTransform(face), vertex)));
  const createTab = (face: PlacedFace, edgeIndex: number): Outline | null => {
    const points = getTabPoints(face, edgeIndex, height, angle);
    return points.length > 0 ? createOutline(points) : null;
  };
  const forEachOpenEdge = (faces: PlacedFace[], isPresent: (faceId: string) => boolean, visit: (face: PlacedFace, edgeIndex: number) => void) => {
    faces.forEach(face => face.def.vertices.forEach((_, edgeIndex) => {
      const conn = getConnectionForFaceEdge(net, face.id, edgeIndex);
      // Nets that are linked only in 3D are still cut along that edge.
      if (conn && !conn.separate && isPresent(conn.faceAId === face.id ? conn.faceBId : conn.faceAId)) return;
      visit(face, edgeIndex);
    }));
  };

  if (strategy === 'all') {
    forEachOpenEdge(facesToPrint, id => printedFaceIds.has(id), (face, edgeIndex) => {
      if (createTab(face, edgeIndex)) result.push({ faceId: face.id, edgeIndex });
    });
  } else {
    const graph = build3DCoincidenceGraph(net, facesToPrint[0]?.id);
    const getGroupKey = (face: PlacedFace, edgeIndex: number) => {
      const info = graph.edgeInfoByRefKey[faceEdgeRefKey(face.id, edgeIndex)];
      return info ? [info.startGroupId, info.endGroupId].sort().join('|') : `${face.id}:${edgeIndex}`;
    };
    type Candidate = TabRef & { netIndex: number; tab: Outline };
    const chooseTab = (group: Candidate[], faces: (candidate: Candidate) => Outline[], tabs: (candidate: Candidate) => Outline[]) => {
      let best = group[0];
      let bestScore = Infinity;
      group.forEach(candidate => {
        const score = scoreTab(candidate.tab, faces(candidate), tabs(candidate));
        if (score < bestScore) {
          bestScore = score;
          best = candidate;
        }
      });
      return best;
    };
    const collect = (faces: PlacedFace[], isPresent: (faceId: string) => boolean, netOf: Map<string, number>) => {
      const groups = new Map<string, Candidate[]>();
      forEachOpenEdge(faces, isPresent, (face, edgeIndex) => {
        const tab = createTab(face, edgeIndex);
        if (!tab) return;
        const key = getGroupKey(face, edgeIndex);
        groups.set(key, [...(groups.get(key) || []), { netIndex: netOf.get(face.id)!, faceId: face.id, edgeIndex, tab }]);
      });
      return groups;
    };

    // Edges shared by two nets come first and look at every net, printed or not. That way both nets agree on
    // which one gets the tab, even when they are printed one after the other.
    const nets = getAllComponents(net, getPlanarComponent);
    const netOf = new Map<string, number>();
    nets.forEach((ids, index) => ids.forEach(id => netOf.set(id, index)));
    const netFaces: Outline[][] = nets.map(() => []);
    const netTabs: Outline[][] = nets.map(() => []);
    const allFaces = Object.values(net.faces) as PlacedFace[];
    allFaces.forEach(face => {
      netFaces[netOf.get(face.id)!].push(getOutline(face));
    });
    const decided = new Set<string>();
    const printedTabs: Outline[] = [];
    if (nets.length > 1) {
      collect(allFaces, () => true, netOf).forEach((group, key) => {
        if (group.every(candidate => candidate.netIndex === group[0].netIndex)) return;
        decided.add(key);
        const chosen = chooseTab(group, candidate => netFaces[candidate.netIndex], candidate => netTabs[candidate.netIndex]);
        netTabs[chosen.netIndex].push(chosen.tab);
        if (!printedFaceIds.has(chosen.faceId)) return;
        result.push({ faceId: chosen.faceId, edgeIndex: chosen.edgeIndex });
        printedTabs.push(chosen.tab);
      });
    }

    const printedOutlines = facesToPrint.map(getOutline);
    collect(facesToPrint, id => printedFaceIds.has(id), netOf).forEach((group, key) => {
      if (decided.has(key)) return;
      const { faceId, edgeIndex, tab } = chooseTab(group, () => printedOutlines, () => printedTabs);
      printedTabs.push(tab);
      result.push({ faceId, edgeIndex });
    });
  }
  return result;
}

// Outlines of the pieces and their tabs for the packing
function createPieces(net: PolyNet, faces: PlacedFace[], pieceOf: Map<string, number>, tabs: TabRef[]): PackPiece[] {
  const pieces = Array.from({ length: new Set(pieceOf.values()).size }, () => ({ edges: [] as number[], tabEdges: [] as number[] }));
  const add = (list: number[], face: PlacedFace, edgeIndex: number) => {
    const [p, q] = getEdgeWorldPoints(face.def.vertices, getTransform(face), edgeIndex);
    list.push(p.x, p.y, q.x, q.y);
  };
  faces.forEach(face => face.def.vertices.forEach((_, edgeIndex) => {
    const conn = getConnectionForFaceEdge(net, face.id, edgeIndex);
    const isInner = conn && !conn.separate && pieceOf.has(conn.faceAId) && pieceOf.has(conn.faceBId);
    if (!isInner) add(pieces[pieceOf.get(face.id)!].edges, face, edgeIndex);
  }));
  tabs.forEach(({ faceId, edgeIndex }) => add(pieces[pieceOf.get(faceId)!].tabEdges, net.faces[faceId], edgeIndex));
  return pieces.map(({ edges, tabEdges }) => ({ edges: Float64Array.from(edges), tabEdges: Float64Array.from(tabEdges) }));
}

// Edge length in cm for a scale in mm per internal unit (an edge is 60), rounded down to stay inside the margins
const toEdgeLength = (scale: number) => Math.floor(scale * 6 * 1000) / 1000;

function getExtent(geometry: { faces: { points: Point2D[] }[]; tabs: { points: Point2D[] }[] }, degrees: number) {
  const [c, s] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const list of [geometry.faces, geometry.tabs]) {
    for (const { points } of list) {
      for (const p of points) {
        const x = p.x * c - p.y * s;
        const y = p.x * s + p.y * c;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return minX === Infinity ? { w: 1, h: 1, cx: 0, cy: 0 } : { w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

export const PrintModal: React.FC<PrintModalProps> = ({ net, selectedFaceIds, uiTheme, paperTheme, customPaperColor, onClose }) => {
  const [paperSize, setPaperSize] = useState<'A4' | 'A3' | 'Letter'>('A4');
  const [unit, setUnit] = useState<'cm' | 'in'>('cm');
  const [edgeLength, setEdgeLength] = useState(3.0); // default 3 cm
  const [edgeLengthInput, setEdgeLengthInput] = useState('3');
  const [style, setStyle] = useState<'color' | 'outline'>('color');
  const [showTabs, setShowTabs] = useState(true);
  const [tabStrategy, setTabStrategy] = useState<'all' | 'shared3d'>('shared3d');
  const [tabHeightCm, setTabHeightCm] = useState(0.4);
  const [tabAngle, setTabAngle] = useState(40);
  const [margins, setMargins] = useState({ top: 10, bottom: 10, left: 10, right: 10 }); // mm
  const [showsAllMargins, setShowsAllMargins] = useState(false);
  const [lineWidth, setLineWidth] = useState(0.2); // mm - Thicker default
  const [rotationOffset, setRotationOffset] = useState(0); // degrees
  const [isArranged, setIsArranged] = useState(false);
  const [isPacking, setIsPacking] = useState(false);
  const [arrangement, setArrangement] = useState<Arrangement | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const [viewZoom, setViewZoom] = useState(1);
  const [viewPan, setViewPan] = useState({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);

  const paper = PAPER_SIZES[paperSize];
  const area = useMemo(() => ({ width: paper.width - margins.left - margins.right, height: paper.height - margins.top - margins.bottom }), [paper, margins]);
  const marginSizes = Object.values(margins);
  const range = [...new Set([Math.min(...marginSizes), Math.max(...marginSizes)])].join('–');

  // Auto-fit preview to container
  useEffect(() => {
    const updateScale = () => {
        if (containerRef.current) {
            const { width: cw, height: ch } = containerRef.current.getBoundingClientRect();
            const availableW = cw - 40; 
            const availableH = ch - 40;
            const scale = Math.min(availableW / paper.width, availableH / paper.height);
            setPreviewScale(scale * 0.95);
        }
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [paper]);

  useEffect(() => {
    setViewZoom(1);
    setViewPan({ x: 0, y: 0 });
  }, [paperSize]);

  useEffect(() => {
    setEdgeLengthInput(edgeLength.toString());
  }, [edgeLength]);

  const facesToPrint = useMemo(() => {
      if (selectedFaceIds.size > 0) {
          return Object.values(net.faces).filter((f: PlacedFace) => selectedFaceIds.has(f.id));
      }
      return Object.values(net.faces) as PlacedFace[];
  }, [net, selectedFaceIds]);

  // Faces that hang together on the paper
  const pieceOf = useMemo(() => {
      const printed = Object.fromEntries(facesToPrint.map(face => [face.id, face]));
      const part = { faces: printed, connections: net.connections.filter(conn => printed[conn.faceAId] && printed[conn.faceBId]) };
      const result = new Map<string, number>();
      getAllComponents(part, getPlanarComponent).forEach((ids, index) => ids.forEach(id => result.set(id, index)));
      return result;
  }, [facesToPrint, net]);

  const tabHeightFor = (length: number) => (tabHeightCm * 60) / length;
  const chosenTabs = useMemo(
      () => (showTabs && !arrangement ? chooseTabs(net, facesToPrint, tabStrategy, tabHeightFor(edgeLength), tabAngle) : []),
      [facesToPrint, net, showTabs, tabAngle, tabHeightCm, tabStrategy, edgeLength, arrangement]
  );

  // Faces and tabs in internal units (60 = edge length), for the given edge length in cm
  const createGeometry = (length: number) => {
      const height = tabHeightFor(length);
      const faces = facesToPrint.map(face => ({
          piece: pieceOf.get(face.id)!,
          color: face.def.color,
          points: face.def.vertices.map(vertex => applyTransform2D(getTransform(face), vertex))
      }));
      const tabs = (arrangement ? arrangement.tabs : chosenTabs).map(({ faceId, edgeIndex }) => ({
          piece: pieceOf.get(faceId)!,
          points: getTabPoints(net.faces[faceId], edgeIndex, height, tabAngle)
      }));
      if (!arrangement) return { faces, tabs };

      // The nets keep their places on the paper when the edge length gets smaller than the arrangement allows.
      const { places, scale } = arrangement;
      const unitsPerMm = 1 / Math.min(scale, length / 6);
      const boxes = places.map(() => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }));
      faces.forEach(({ piece, points }) => points.forEach(({ x, y }) => {
          const box = boxes[piece];
          box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
          box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
      }));
      const move = ({ piece, points, ...rest }: { piece: number; points: Point2D[] }) => {
          const { angle, x, y } = places[piece];
          const [c, s] = [Math.cos(angle), Math.sin(angle)];
          const [cx, cy] = [(boxes[piece].minX + boxes[piece].maxX) / 2, (boxes[piece].minY + boxes[piece].maxY) / 2];
          const [dx, dy] = [((c * cx - s * cy) * scale + x) * unitsPerMm, ((s * cx + c * cy) * scale + y) * unitsPerMm];
          return { ...rest, piece, points: points.map(p => ({ x: c * (p.x - cx) - s * (p.y - cy) + dx, y: s * (p.x - cx) + c * (p.y - cy) + dy })) };
      };
      return { faces: faces.map(face => ({ ...move(face), color: face.color })), tabs: tabs.map(move) };
  };
  const geometry = useMemo(() => createGeometry(edgeLength), [facesToPrint, net, pieceOf, chosenTabs, arrangement, tabAngle, tabHeightCm, edgeLength]);

  // Where a net touches itself, dashes tell a cut from the full line of a hinge.
  const cuts = useMemo(() => {
      const pointsOf = new Map(facesToPrint.map((face, index) => [face.id, geometry.faces[index].points]));
      return getNetCuts(net, facesToPrint.map(face => face.id), ({ faceId, edgeIndex }) => {
          const points = pointsOf.get(faceId)!;
          return [points[edgeIndex], points[(edgeIndex + 1) % points.length]];
      });
  }, [geometry, facesToPrint, net]);

  // The nets are packed again whenever the paper or the tabs change while they are arranged.
  useEffect(() => {
      if (!isArranged || facesToPrint.length === 0) {
          setArrangement(null);
          return;
      }
      const tabs = showTabs ? chooseTabs(net, facesToPrint, tabStrategy, tabHeightFor(edgeLength), tabAngle) : [];
      const pieces = createPieces(net, facesToPrint, pieceOf, tabs);
      const page = {
          width: area.width,
          height: area.height,
          gap: PIECE_GAP + lineWidth,
          tabHeight: tabHeightCm * 10,
          tabAngle
      };
      setIsPacking(true);
      const stop = startPacking(pieces, page, result => {
          setArrangement({ ...result, tabs });
          setRotationOffset(0);
          setEdgeLength(toEdgeLength(result.scale));
      }, error => {
          if (error) console.error(error);
          setIsPacking(false);
      });
      return () => {
          stop();
          setIsPacking(false);
      };
  }, [isArranged, facesToPrint, net, pieceOf, area, showTabs, tabStrategy, tabHeightCm, tabAngle]);

  // Size and centre of the rotated shape, for centering it on the page
  const rotatedMetrics = useMemo(() => getExtent(geometry, rotationOffset), [geometry, rotationOffset]);

  // 1 unit (internal 60) = edgeLength cm.
  // scaleK maps internal unit -> mm
  const scaleK = (edgeLength * 10) / 60;

  // Largest edge length at which everything fits. Tabs keep their height in cm, so it takes a few rounds.
  const fitEdgeLength = (degrees: number) => {
      let length = edgeLength;
      for (let round = 0; round < 12; round += 1) {
          const { w, h } = getExtent(createGeometry(length), degrees);
          length = Math.min(area.width / w, area.height / h) * 6;
      }
      return Math.floor(length * 1000) / 1000;
  };

  const handleFitToPage = () => {
      if (facesToPrint.length === 0) return;
      setEdgeLength(arrangement ? toEdgeLength(arrangement.scale) : fitEdgeLength(rotationOffset));
  };

  const handleAutoRotate = () => {
      if (arrangement || facesToPrint.length === 0) {
          handleFitToPage();
          return;
      }
      let best = { angle: 0, scale: 0 };
      for (let angle = 0; angle < 180; angle += 1) {
          const { w, h } = getExtent(geometry, angle);
          const scale = Math.min(area.width / w, area.height / h);
          if (scale > best.scale) best = { angle, scale };
      }
      setRotationOffset(best.angle);
      setEdgeLength(fitEdgeLength(best.angle));
  };

  // We apply rotation, then recenter (translate by -cx, -cy), then scale, then move to the middle between the margins.
  // In SVG transform order (right-to-left application):
  // translate(pageCenter) scale(k) translate(-cx, -cy) rotate(angle)
  const transformStr = `translate(${margins.left + area.width / 2}, ${margins.top + area.height / 2}) scale(${scaleK}) translate(${-rotatedMetrics.cx}, ${-rotatedMetrics.cy}) rotate(${rotationOffset})`;
  
  const strokeWidth = lineWidth / scaleK; 

  const getSvgString = () => {
      if (!svgRef.current) return '';
      const svg = svgRef.current.cloneNode(true) as SVGSVGElement;
      svg.setAttribute('width', unit === 'cm' ? `${paper.width/10}cm` : `${paper.width/25.4}in`);
      svg.setAttribute('height', unit === 'cm' ? `${paper.height/10}cm` : `${paper.height/25.4}in`);

      // Remove helpers
      const marginRect = svg.getElementById('print-margin-rect');
      if (marginRect) marginRect.remove();

      return new XMLSerializer().serializeToString(svg);
  };

  const handlePrint = () => {
      void window.polylab.printPage({
        html: createPrintPage(getSvgString(), paper.width, paper.height),
        widthMm: paper.width,
        heightMm: paper.height
      });
  };

  const handleExportSVG = () => {
     const svgContent = getSvgString();
     const blob = new Blob([svgContent], { type: 'image/svg+xml' });
     const url = URL.createObjectURL(blob);
     const a = document.createElement('a');
     a.href = url;
     a.download = 'polynet_export.svg';
     a.click();
  };

  const handlePreviewWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const pointerOffsetX = event.clientX - centerX;
    const pointerOffsetY = event.clientY - centerY;
    const nextZoom = Math.max(1, Math.min(6, viewZoom * (event.deltaY > 0 ? 0.9 : 1.1)));
    const currentScale = previewScale * viewZoom;
    const nextScale = previewScale * nextZoom;
    const localX = (pointerOffsetX - viewPan.x) / currentScale;
    const localY = (pointerOffsetY - viewPan.y) / currentScale;

    setViewZoom(nextZoom);
    setViewPan({
      x: pointerOffsetX - localX * nextScale,
      y: pointerOffsetY - localY * nextScale
    });
  };

  const handlePreviewMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    setDragStart({ x: event.clientX - viewPan.x, y: event.clientY - viewPan.y });
  };

  const handlePreviewMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    setViewPan({
      x: event.clientX - dragStart.x,
      y: event.clientY - dragStart.y
    });
  };

  const handlePreviewMouseUp = () => {
    setDragStart(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onMouseDown={onClose}>
       <div className={`menu-panel bg-white shadow-2xl w-screen h-screen flex flex-col overflow-hidden ${uiTheme === 'dark' ? 'ui-theme-dark' : ''}`} onMouseDown={e => e.stopPropagation()}>
          
          {/* Header */}
          <div className="menu-subtle bg-gray-50 px-4 py-2 border-b flex justify-between items-center shrink-0">
             <div className="flex items-center gap-2 font-bold text-gray-800">
               <Printer size={20} className="text-blue-600"/> {t('Print / Export')}
             </div>
             <button onClick={onClose}><X className="text-gray-400 hover:text-gray-700"/></button>
          </div>

          <div className="flex flex-1 overflow-hidden">
             {/* Settings Panel */}
             <div className="menu-subtle w-80 bg-gray-50 border-r border-gray-200 p-5 overflow-y-auto space-y-6 shrink-0 text-sm">
                
                <section>
                   <label className="block font-semibold text-gray-700 mb-2">{t('Layout')}</label>
                   <div className="grid grid-cols-2 gap-3 mb-3">
                      <div>
                         <span className="text-xs text-gray-500 block mb-1">{t('Paper')}</span>
                         <select value={paperSize} onChange={e => setPaperSize(e.target.value as any)} className="w-full border border-gray-300 bg-white text-gray-900 rounded p-1.5">
                            <option value="A4">A4</option>
                            <option value="A3">A3</option>
                            <option value="Letter">Letter</option>
                         </select>
                      </div>
                      <div>
                         <span className="text-xs text-gray-500 block mb-1">{t('Unit')}</span>
                         <select value={unit} onChange={e => setUnit(e.target.value as any)} className="w-full border border-gray-300 bg-white text-gray-900 rounded p-1.5">
                            <option value="cm">cm</option>
                            <option value="in">{t('inch')}</option>
                         </select>
                      </div>
                   </div>
                   
                   <div className="mb-3">
                      <div className="flex justify-between items-center mb-1">
                         <span className="text-xs text-gray-500">{t('Margins ({n}mm)', { n: range })}</span>
                         <button onClick={() => setShowsAllMargins(previous => !previous)} aria-expanded={showsAllMargins} className="text-xs text-blue-600 hover:underline">{t('Each Edge')}</button>
                      </div>
                      <input 
                         type="range" min="0" max={MAX_MARGIN} step="1"
                         value={Math.max(...Object.values(margins))} onChange={e => { const n = parseFloat(e.target.value); setMargins({ top: n, bottom: n, left: n, right: n }); }}
                         className="w-full accent-blue-600"
                      />
                      {showsAllMargins && MARGINS.map(([side, label]) => (
                         <label key={side} className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                            <span className="w-14 shrink-0">{t(label)}</span>
                            <input
                               type="range" min="0" max={MAX_MARGIN} step="1"
                               value={margins[side]} onChange={e => { const n = parseFloat(e.target.value); setMargins(previous => ({ ...previous, [side]: n })); }}
                               className="min-w-0 flex-1 accent-blue-600"
                            />
                            <span className="w-12 shrink-0 whitespace-nowrap text-right tabular-nums">{margins[side]} mm</span>
                         </label>
                      ))}
                   </div>

                   <div className="mb-3">
                      <div className="flex justify-between items-center mb-1">
                         <span className="text-xs text-gray-500">{t('Line Thickness ({n}mm)', { n: lineWidth })}</span>
                      </div>
                      <input 
                         type="range" min="0.05" max="1.0" step="0.05" 
                         value={lineWidth} onChange={e => setLineWidth(parseFloat(e.target.value))} 
                         className="w-full accent-blue-600"
                      />
                   </div>

                   <div>
                      <span className="text-xs text-gray-500 block mb-1">{t('Edge Length ({unit})', { unit })}</span>
                      <div className="flex gap-2 mb-2">
                        <input 
                            type="number" step="0.1" min="0.1"
                            value={edgeLengthInput} 
                            onChange={e => {
                              const nextValue = e.target.value;
                              setEdgeLengthInput(nextValue);
                              const parsedValue = Number.parseFloat(nextValue);
                              if (Number.isFinite(parsedValue) && parsedValue > 0) {
                                setEdgeLength(parsedValue);
                              }
                            }}
                            onBlur={() => {
                              const parsedValue = Number.parseFloat(edgeLengthInput);
                              setEdgeLengthInput(Number.isFinite(parsedValue) && parsedValue > 0 ? parsedValue.toString() : edgeLength.toString());
                            }}
                            className="w-full border border-gray-300 bg-white text-gray-900 rounded p-1.5"
                        />
                      </div>
                      <div className="flex gap-2">
                         <button 
                             onClick={handleFitToPage}
                             className="flex-1 py-1.5 bg-blue-100 text-blue-700 rounded border border-blue-200 hover:bg-blue-200 flex items-center justify-center gap-1 text-xs font-medium"
                             title={t('Maximize scale within margins')}
                         >
                             <Maximize size={14} /> {t('Fit')}
                         </button>
                         <button 
                             onClick={handleAutoRotate}
                             className="flex-1 py-1.5 bg-blue-100 text-blue-700 rounded border border-blue-200 hover:bg-blue-200 flex items-center justify-center gap-1 text-xs font-medium"
                             title={t('Rotate to maximize size')}
                         >
                             <RotateCw size={14} /> {t('Optimize')}
                         </button>
                      </div>
                      <button
                          onClick={() => setIsArranged(previous => !previous)}
                          aria-pressed={isArranged}
                          className={`mt-2 flex w-full items-center justify-center gap-1 rounded border py-1.5 text-xs font-medium ${isArranged ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700' : 'border-blue-200 bg-blue-100 text-blue-700 hover:bg-blue-200'}`}
                          title={t('Move and turn the nets so that they get as large as possible on this paper')}
                      >
                          <LayoutGrid size={14} /> {t('Arrange Nets')}
                      </button>
                      {isPacking && (
                        <div className="progress-running mt-2 h-1.5 overflow-hidden rounded-full bg-gray-200" role="status" aria-label={t('Arranging the nets')}><div className="h-full w-1/3 rounded-full bg-blue-600" /></div>
                      )}
                   </div>
                </section>

                <section>
                   <label className="block font-semibold text-gray-700 mb-2">{t('Appearance')}</label>
                   <div className="flex gap-2 bg-white rounded border p-1 mb-3">
                      <button onClick={() => setStyle('outline')} className={`flex-1 py-1 rounded text-xs ${style==='outline' ? 'bg-blue-100 text-blue-700 font-bold' : 'text-gray-600'}`}>{t('Outline')}</button>
                      <button onClick={() => setStyle('color')} className={`flex-1 py-1 rounded text-xs ${style==='color' ? 'bg-blue-100 text-blue-700 font-bold' : 'text-gray-600'}`}>{t('Color')}</button>
                   </div>
                </section>

                <section>
                   <div className="flex items-center justify-between mb-2">
                      <label className="font-semibold text-gray-700">{t('Glue Tabs')}</label>
                      <input type="checkbox" checked={showTabs} onChange={e => setShowTabs(e.target.checked)} className="accent-blue-600 w-4 h-4" />
                   </div>
                   {showTabs && (
                      <div className="space-y-3 pl-2 border-l-2 border-gray-200 mt-2">
                         <div>
                             <div className="mb-1 text-xs text-gray-500">{t('Tab layout')}</div>
                             <div className="flex gap-2 rounded border border-gray-200 bg-white p-1">
                                <button
                                  onClick={() => setTabStrategy('all')}
                                  className={`flex-1 rounded px-2 py-1 text-xs ${tabStrategy === 'all' ? 'bg-blue-100 text-blue-700 font-semibold' : 'text-gray-600'}`}
                                >
                                  {t('All tabs')}
                                </button>
                                <button
                                  onClick={() => setTabStrategy('shared3d')}
                                  className={`flex-1 rounded px-2 py-1 text-xs ${tabStrategy === 'shared3d' ? 'bg-blue-100 text-blue-700 font-semibold' : 'text-gray-600'}`}
                                >
                                  {t('Shared 3D')}
                                </button>
                             </div>
                             <div className="mt-1 text-[11px] text-gray-400">
                                {t('Shared 3D keeps one tab per coincident folded side and greedily avoids overlaps.')}
                             </div>
                         </div>
                         <div>
                             <div className="flex justify-between text-xs text-gray-500 mb-1">
                                <span>{t('Height')}</span>
                                <span>{tabHeightCm.toFixed(2)} cm</span>
                             </div>
                             <input type="range" min="0" max="1" step="0.05" value={tabHeightCm} onChange={e => setTabHeightCm(parseFloat(e.target.value))} className="w-full accent-blue-600"/>
                         </div>
                         <div>
                             <div className="flex justify-between text-xs text-gray-500 mb-1">
                                <span>{t('Angle')}</span>
                                <span>{tabAngle}°</span>
                             </div>
                             <input type="range" min="10" max="80" step="5" value={tabAngle} onChange={e => setTabAngle(parseFloat(e.target.value))} className="w-full accent-blue-600"/>
                         </div>
                      </div>
                   )}
                </section>

                <div className="pt-6 border-t space-y-3">
                   <button onClick={handlePrint} className="w-full py-2.5 bg-blue-600 text-white rounded font-bold shadow hover:bg-blue-700 flex items-center justify-center gap-2 transition-colors">
                      <Printer size={18}/> {t('Print')}
                   </button>
                   <button onClick={handleExportSVG} className="w-full py-2.5 bg-white border border-gray-300 text-gray-700 rounded font-bold shadow-sm hover:bg-gray-50 flex items-center justify-center gap-2 transition-colors">
                      <FileDown size={18}/> {t('Export SVG')}
                   </button>
                </div>
             </div>

             {/* Preview Panel */}
             <div
                className={`flex-1 bg-gray-200 flex items-center justify-center overflow-hidden relative ${dragStart ? 'cursor-grabbing' : 'cursor-grab'}`}
                style={uiTheme === 'dark' ? { backgroundColor: 'var(--ui-raised)' } : undefined}
                ref={containerRef}
                onWheel={handlePreviewWheel}
                onMouseDown={handlePreviewMouseDown}
                onMouseMove={handlePreviewMouseMove}
                onMouseUp={handlePreviewMouseUp}
                onMouseLeave={handlePreviewMouseUp}
             >
                {/* Paper Sheet Simulation */}
                <div 
                   className={`shadow-[0_0_20px_rgba(0,0,0,0.2)] border relative transition-transform duration-200 origin-center ${paperTheme === 'dark' ? 'border-slate-700' : 'border-gray-400'}`} 
                   style={{ 
                       width: `${paper.width}px`,
                       height: `${paper.height}px`,
                       transform: `translate(${viewPan.x}px, ${viewPan.y}px) scale(${previewScale * viewZoom})`,
                       backgroundColor:
                         paperTheme === 'dark'
                           ? '#0f172a'
                           : paperTheme === 'light'
                             ? '#ffffff'
                             : (customPaperColor || '#ffffff')
                   }}
                >
                    <svg 
                       ref={svgRef}
                       viewBox={`0 0 ${paper.width} ${paper.height}`}
                       className="w-full h-full overflow-hidden"
                    >
                       {/* Margin Indicator */}
                       <rect 
                           id="print-margin-rect"
                           x={margins.left} y={margins.top}
                           width={area.width}
                           height={area.height}
                           fill="none" stroke="#ef4444" strokeWidth="0.5" strokeDasharray="4 2" opacity="0.5"
                       />

                       <g transform={transformStr}>
                          {/* Tabs */}
                          {geometry.tabs.map((t, i) => (
                              <polygon 
                                  key={`tab-${i}`} 
                                  points={t.points.map(p => `${p.x},${p.y}`).join(' ')} 
                                  fill="none" 
                                  stroke="#94a3b8" 
                                  strokeWidth={strokeWidth}
                              />
                          ))}
                          
                          {/* Faces */}
                          {geometry.faces.map((face, i) => {
                              const parts = cuts.parts.get(facesToPrint[i].id);
                              return (
                                  <React.Fragment key={`face-${i}`}>
                                      <polygon
                                         points={face.points.map(p => `${p.x},${p.y}`).join(' ')}
                                         fill={style === 'color' ? face.color : 'white'}
                                         stroke={parts ? 'none' : 'black'}
                                         strokeWidth={strokeWidth}
                                      />
                                      {parts && <path d={getOutlinePath(face.points, parts)} fill="none" stroke="black" strokeWidth={strokeWidth} />}
                                  </React.Fragment>
                              );
                          })}

                          {cuts.lines.map(([p, q], i) => (
                              <line key={`cut-${i}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="black" strokeWidth={strokeWidth} strokeDasharray={`${CUT_DASH / scaleK} ${CUT_DASH / scaleK}`} />
                          ))}
                       </g>
                    </svg>
                </div>
                {/* Indicators */}
                <div className="absolute bottom-4 right-4 flex flex-col gap-1 items-end pointer-events-none">
                    <div className="bg-black/60 text-white px-2 py-1 rounded text-xs">
                         {t('Scale: {n}%', { n: Math.round(previewScale * viewZoom * 100) })}
                    </div>
                </div>
             </div>
          </div>
       </div>
    </div>
  );
};
