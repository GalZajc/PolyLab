
import React, { useRef, useState, useEffect, useMemo } from 'react';
import { PolyNet, FaceDefinition, Point2D, ShapeType, PlacedFace, Connection, MagnetEdge, MagnetVertex, MarkedEdge, MarkedVertex, MeasureKind, MeasurePick, ToolName } from '../types';
import { 
  EPSILON, getShapeDefinition, createTransform2D, applyTransform2D,
  getEdgeWorldPoints, calculateSnap, vecLen, vecSub, getFaceCentroid, isPointInRect, isPointInPolygon,
  vecAdd, distPointToSegment, matMul3, invert3, edgesHaveMatchingLength, applyFaceColorOverride, getConnectionForFaceEdge
} from '../utils/math';
import { ShortcutDefinition, shortcutFromMouseEvent } from '../utils/shortcuts';
import { getMeasureLines, picksVertices as measuresVertices, placeInNet } from '../utils/measure';
import { HINGE_COLOR, MEASURE_COLOR } from '../utils/colors';
import { CutQuestion, getEdge, getNetCuts, getOutlinePath } from '../utils/cuts';

interface Canvas2DProps {
  net: PolyNet;
  onAddFaces: (faces: PlacedFace[], connections: Connection[], joint: Connection | null) => void;
  onSelectConnection: (connId: string | null, multi: boolean) => void;
  /** Ctrl and a double click: all hinges of the same kind. */
  onSelectHingesOfKind: (connId: string) => void;
  /** The automatic magnet: a click on any face takes its whole net. */
  onPickNet: ((faceId: string) => void) | null;
  selectedConnectionIds: Set<string>;
  activeShape: ShapeType | null;
  activeTemplate: { faces: PlacedFace[], connections: Connection[] } | null;
  faceColorOverrides?: Record<string, string>;
  selectedFaceIds: Set<string>;
  onSelectionChange: (ids: Set<string>) => void;
  onMoveFaces: (ids: string[], delta: Point2D) => void;
  onRotateFaces: (ids: string[], angle: number, commit?: boolean) => void;
  
  activeTool: ToolName;
  /** The edge picked first with a link tool, in this view or in 3D. */
  linkSource: { faceId: string; edgeIndex: number } | null;
  onPickLinkEdge: (edge: { faceId: string; edgeIndex: number } | null) => void;
  onFlipSelection: (ids: Set<string>) => void;
  onBucketPickFace?: (faceId: string) => void;
  onMagnetSelect?: (faceId: string, edgeIdx: number, isDoubleWithCtrl: boolean) => void;
  onMagnetSelectVertex?: (faceId: string, vertexIdx: number) => void;
  onRequestSelectTool?: () => void;
  onRequestPivotFace?: (faceId: string) => void;
  /** Shows the net of the face in the 3D view. */
  onShowFaceIn3D?: (faceId: string) => void;
  selectedMagnetEdges?: MarkedEdge[];
  selectedMagnetVertices?: MarkedVertex[];
  /** The hinges of the magnet are chosen, and the vertices to glue are picked now. */
  picksMagnetVertices?: boolean;
  /** Edges that the magnet can use for its next pick. */
  magnetOptions: MagnetEdge[] | null;
  /** All hinges, while they are shown. */
  hingeEdges: MagnetEdge[] | null;
  /** Hinges in rings of faces, while they are shown or folded. */
  blinkingEdges: { edges: MagnetEdge[]; color: string } | null;
  /** While it is being chosen which edges are cut, clicks do nothing else. */
  cutQuestion: CutQuestion | null;
  onChangeCut: (index: number) => void;
  onCutHinge: (connectionId: string) => void;
  measureKind: MeasureKind;
  measurePicks: MeasurePick[];
  onMeasurePick: (pick: MeasurePick) => void;
  backgroundClickExitsTool?: boolean;
  onEmptyShortcut?: (shortcut: ShortcutDefinition) => void;

  // Shared Hover State
  hoveredFaceId?: string | null;
  setHoveredFaceId?: (id: string | null) => void;
  hoveredEdge?: { faceId: string, edgeIndex: number } | null;
  setHoveredEdge?: (edge: { faceId: string, edgeIndex: number } | null) => void;
  theme?: 'light' | 'dark' | 'custom';
  customBackgroundColor?: string;
  /** Replaces the real face colors while the groups of linked nets are shown. */
  groupColors?: Map<string, string> | null;
  /** Pans and zooms to these faces once per nonce. */
  fitRequest?: { faceIds: string[]; nonce: number } | null;
  edgeWidth: number; // px
  edgeMarkWidth: number;
  vertexMarkRadius: number; // of a selected vertex
}

const SNAP_THRESHOLD = 20;
const EDGE_HOVER_DISTANCE = 10; // px
const VERTEX_CLICK_DISTANCE = 14; // px
const EDGE_SHARE_OF_FACE = 0.35; // inside a face the link tools take only this part of the way to its middle as the edge
const SAME_PLACE = 1e-3; // between edges that lie on each other
const EDGE_COLOR = '#334155';
const CUT_WIDTH = 1.5; // of cuts, relative to ordinary edges
const CUT_COLOR = '#0f172a';
const CUT_CHOICE_COLOR = '#facc15'; // of edges that are asked about: full for a hinge, dashed for a cut
const CUT_DASHES = '6 4'; // px
const OPTION_WIDTH = 0.57; // of the edges that a magnet can use, relative to marked ones
const OPTION_OUTLINE = 1.4; // px
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 5000; // the browser draws inaccurately beyond this
const FIT_MARGIN = 40; // px
const ARROW_LENGTH = 14; // px, of the ends of a measured distance
const ARROW_WIDTH = 9; // px
const generateId = () => Math.random().toString(36).substring(2, 9);

const playPlaceSound = () => {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(50, ctx.currentTime + 0.1);
    
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);
    
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch (e) {
    console.error("Audio context failed", e);
  }
};

interface Snap {
  transform: { x: number, y: number, rotation: number };
  parentId: string;
  parentEdgeIdx: number;
  childEdgeIdx: number;
  templateFaceIdx: number; // Which face in the template is being snapped
}

interface EdgeMark {
  edgeIndex: number;
  color: string;
  width: number;
}

// Memoized, so that hovering or selecting redraws only the faces it changes. Imported nets can have thousands.
const CanvasFace = React.memo<{ face: PlacedFace; fill: string; overlayOpacity: number; isSelected: boolean; edgeWidth: number; outline?: string }>(
  ({ face, fill, overlayOpacity, isSelected, edgeWidth, outline }) => {
    const pts = face.def.vertices.map(v => `${v.x},${v.y}`).join(' ');
    return (
      <g
        transform={`translate(${face.transform.x}, ${face.transform.y}) rotate(${face.transform.rotation * 180 / Math.PI})`}
        className="transition-transform duration-75"
      >
        <polygon points={pts} fill={fill} stroke={outline === undefined ? EDGE_COLOR : 'none'} strokeWidth={edgeWidth * (isSelected ? 1.5 : 1)} vectorEffect="non-scaling-stroke" />
        {outline && <path d={outline} fill="none" stroke={EDGE_COLOR} strokeWidth={edgeWidth * (isSelected ? 1.5 : 1)} vectorEffect="non-scaling-stroke" />}
        {overlayOpacity > 0 && <polygon points={pts} fill="white" fillOpacity={overlayOpacity} pointerEvents="none" />}
      </g>
    );
  }
);

/** Nothing is drawn between corners while one of them has several possible places. An edge is drawn as soon as its place is known. */
const getSettledLines = (net: PolyNet, kind: MeasureKind, picks: MeasurePick[], getPlace: Parameters<typeof getMeasureLines>[3]) => {
  const settled = picks.filter(pick => !pick.options);
  return measuresVertices(kind) && settled.length < picks.length ? null : getMeasureLines(net, kind, settled, getPlace);
};

/** Radius of the inscribed circle of a face that has one, otherwise a similar measure of its width. */
const getInnerRadius = (vertices: Point2D[]) => {
  let area = 0, perimeter = 0;
  vertices.forEach((a, i) => {
    const b = vertices[(i + 1) % vertices.length];
    area += (a.x * b.y - b.x * a.y) / 2;
    perimeter += Math.hypot(b.x - a.x, b.y - a.y);
  });
  return 2 * Math.abs(area) / perimeter;
};

export const Canvas2D: React.FC<Canvas2DProps> = ({ 
  net, onAddFaces, onSelectConnection, onSelectHingesOfKind, onPickNet, selectedConnectionIds, 
  activeShape, activeTemplate, faceColorOverrides, selectedFaceIds, onSelectionChange, onMoveFaces, onRotateFaces,
  activeTool, linkSource, onPickLinkEdge, onFlipSelection, onBucketPickFace, onMagnetSelect, onMagnetSelectVertex, onRequestSelectTool, onRequestPivotFace, onShowFaceIn3D, selectedMagnetEdges, selectedMagnetVertices,
  picksMagnetVertices = false, magnetOptions, hingeEdges, blinkingEdges, cutQuestion, onChangeCut, onCutHinge, measureKind, measurePicks, onMeasurePick, backgroundClickExitsTool = false, onEmptyShortcut,
  hoveredEdge, setHoveredEdge, hoveredFaceId, setHoveredFaceId,
  theme = 'light', customBackgroundColor, groupColors, fitRequest, edgeWidth, edgeMarkWidth, vertexMarkRadius
}) => {
  const isMeasuring = activeTool === 'measure';
  const picksVertices = picksMagnetVertices || (isMeasuring && measuresVertices(measureKind));
  const picksEdges = !onPickNet && (!isMeasuring || measureKind === 'edgeAngle');
  const svgRef = useRef<SVGSVGElement>(null);
  const [pan, setPan] = useState({ x: 400, y: 300 });
  const [zoom, setZoom] = useState(1);
  const [mousePos, setMousePos] = useState<Point2D>({ x: 0, y: 0 });
  
  const [preview, setPreview] = useState<Snap | null>(null);

  const [interactionMode, setInteractionMode] = useState<'none' | 'panning' | 'selecting' | 'moving' | 'lasso'>('none');
  const dragStartRef = useRef<{x:number, y:number} | null>(null);
  const [hoveredMagnetVertex, setHoveredMagnetVertex] = useState<{ faceId: string; vertexIndex: number } | null>(null);
  
  // Lasso State
  const [lassoPath, setLassoPath] = useState<Point2D[]>([]);
  
  useEffect(() => {
    if (!fitRequest || !svgRef.current) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    fitRequest.faceIds.forEach(id => {
      const face = net.faces[id];
      if (!face) return;
      const tx = createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);
      face.def.vertices.forEach(vertex => {
        const { x, y } = applyTransform2D(tx, vertex);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      });
    });
    if (minX === Infinity) return;
    const { width, height } = svgRef.current.getBoundingClientRect();
    const fit = Math.min((width - 2 * FIT_MARGIN) / (maxX - minX), (height - 2 * FIT_MARGIN) / (maxY - minY));
    const nextZoom = Math.max(MIN_ZOOM, Math.min(1, fit));
    setZoom(nextZoom);
    setPan({ x: width / 2 - nextZoom * (minX + maxX) / 2, y: height / 2 - nextZoom * (minY + maxY) / 2 });
  }, [fitRequest?.nonce]);

  useEffect(() => {
    if (!picksVertices) setHoveredMagnetVertex(null);
  }, [picksVertices]);
  
  // Derived active faces from template or shape
  const activeFaces = activeTemplate
    ? activeTemplate.faces.map(face => ({ ...face, def: applyFaceColorOverride(face.def, faceColorOverrides) }))
    : (activeShape ? [{
        id: 'ghost',
        def: applyFaceColorOverride(getShapeDefinition(activeShape), faceColorOverrides),
        transform: { x: 0, y: 0, rotation: 0 },
        parentId: null, parentEdgeIndex: null, myEdgeIndex: null
      } as PlacedFace] : []);
  
  const isPlacing = activeFaces.length > 0 && !cutQuestion;

  const toWorld = (clientX: number, clientY: number) => {
    if (!svgRef.current) return {x:0, y:0};
    const rect = svgRef.current.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom
    };
  };

  const isPointInFace = (pt: Point2D, face: PlacedFace) => {
    if (!face || !face.transform) return false;
    const tx = createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);
    const worldVerts = face.def.vertices.map(v => applyTransform2D(tx, v));
    return isPointInPolygon(pt, worldVerts);
  };

  const getClickedFaceId = (worldPos: Point2D) => {
    const faces = Object.values(net.faces) as PlacedFace[];
    for (let i = faces.length - 1; i >= 0; i--) {
      if (isPointInFace(worldPos, faces[i])) {
        return faces[i].id;
      }
    }
    return null;
  };

  const getClickedConnectionId = (worldPos: Point2D) => {
    const clickTolerance = 5 / zoom;
    for (const conn of net.connections) {
      // A link between separate nets lies at two places on the canvas.
      const sides: [string, number][] = [[conn.faceAId, conn.edgeAIndex]];
      if (conn.separate) sides.push([conn.faceBId, conn.edgeBIndex]);
      for (const [faceId, edgeIndex] of sides) {
        const face = net.faces[faceId];
        if (!face) continue;
        const [p1, p2] = getEdgeWorldPoints(
          face.def.vertices,
          createTransform2D(face.transform.x, face.transform.y, face.transform.rotation),
          edgeIndex
        );
        if (distPointToSegment(worldPos, p1, p2) < clickTolerance) {
          return conn.id;
        }
      }
    }
    return null;
  };

  const getClickedVertex = (worldPos: Point2D) => {
    // The nearest one, because vertices that have to meet often lie close together.
    let nearest: MagnetVertex | null = null;
    let nearestDistance = VERTEX_CLICK_DISTANCE / zoom;
    const faces = Object.values(net.faces) as PlacedFace[];
    for (let faceIndex = faces.length - 1; faceIndex >= 0; faceIndex -= 1) {
      const face = faces[faceIndex];
      const tx = createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);
      for (let vertexIndex = 0; vertexIndex < face.def.vertices.length; vertexIndex += 1) {
        const worldVertex = applyTransform2D(tx, face.def.vertices[vertexIndex]);
        const distance = Math.hypot(worldVertex.x - worldPos.x, worldVertex.y - worldPos.y);
        if (distance < nearestDistance - EPSILON) {
          nearest = { faceId: face.id, vertexIndex };
          nearestDistance = distance;
        }
      }
    }
    return nearest;
  };

  /** The shape or the copied faces as they are added at the snapped edge, or at the pointer. */
  const buildPlacement = (snap: Snap | null, position: Point2D) => {
    let joint: Connection | null = null;
    const facesToAdd: PlacedFace[] = [];
    const connsToAdd: Connection[] = [];
    const idMap = new Map<string, string>();
    
    // 1. Generate new IDs
    activeFaces.forEach((f: PlacedFace) => idMap.set(f.id, generateId()));

    // 2. Determine Transformation for the Group
    let anchorIdx = 0;
    let targetTransform = { x: position.x, y: position.y, rotation: activeFaces[0].transform.rotation };
    
    if (snap) {
      anchorIdx = snap.templateFaceIdx;
      targetTransform = snap.transform;
    } else {
      targetTransform = {
         x: position.x,
         y: position.y,
         rotation: activeFaces[0].transform.rotation
      };
    }

    const anchorFace = activeFaces[anchorIdx];
    const tAnchorOriginal = createTransform2D(anchorFace.transform.x, anchorFace.transform.y, anchorFace.transform.rotation);
    const tTarget = createTransform2D(targetTransform.x, targetTransform.y, targetTransform.rotation);
    const tAnchorInv = invert3(tAnchorOriginal);
    const groupMatrix = matMul3(tTarget, tAnchorInv);

    // 3. Create new faces with updated transforms and IDs
    activeFaces.forEach((f: PlacedFace, idx: number) => {
       const oldTx = createTransform2D(f.transform.x, f.transform.y, f.transform.rotation);
       const newTx = matMul3(groupMatrix, oldTx);
       
       const x = newTx[2];
       const y = newTx[5];
       const rot = Math.atan2(newTx[3], newTx[0]);

       const newId = idMap.get(f.id)!;
       
       let newParentId = null;
       let newParentEdgeIndex = null;
       let newMyEdgeIndex = null;

       if (f.parentId && idMap.has(f.parentId)) {
          newParentId = idMap.get(f.parentId)!;
          newParentEdgeIndex = f.parentEdgeIndex;
          newMyEdgeIndex = f.myEdgeIndex;
       }

       if (snap && idx === anchorIdx) {
          newParentId = snap.parentId;
          newParentEdgeIndex = snap.parentEdgeIdx;
          newMyEdgeIndex = snap.childEdgeIdx;
          
          joint = {
             id: generateId(),
             faceAId: snap.parentId,
             edgeAIndex: snap.parentEdgeIdx,
             faceBId: newId,
             edgeBIndex: snap.childEdgeIdx,
             foldAngle: 0
          };
       }

       facesToAdd.push({
          ...f,
          id: newId,
          parentId: newParentId,
          parentEdgeIndex: newParentEdgeIndex,
          myEdgeIndex: newMyEdgeIndex,
          transform: { x, y, rotation: rot }
       });
    });

    // 4. Restore Internal Connections
    if (activeTemplate && activeTemplate.connections) {
       activeTemplate.connections.forEach(c => {
           if (idMap.has(c.faceAId) && idMap.has(c.faceBId)) {
               connsToAdd.push({
                  id: generateId(),
                  faceAId: idMap.get(c.faceAId)!,
                  edgeAIndex: c.edgeAIndex,
                  faceBId: idMap.get(c.faceBId)!,
                  edgeBIndex: c.edgeBIndex,
                  foldAngle: c.foldAngle,
                  exactAngle: c.exactAngle,
                  ...(c.separate ? { separate: true } : {})
               });
           }
       });
    }

    return { faces: facesToAdd, connections: connsToAdd, joint: joint as Connection | null };
  };

  /** The edge near the pointer that the placed shape goes to. */
  const findSnap = (position: Point2D): Snap | null => {
    const snaps: { distance: number; snap: Snap }[] = [];
    const hingedInTemplate = new Set(activeTemplate?.connections.flatMap(conn => [`${conn.faceAId}:${conn.edgeAIndex}`, `${conn.faceBId}:${conn.edgeBIndex}`]));
    
    activeFaces.forEach((tmplFace: PlacedFace, tmplIdx: number) => {
       const offset = vecSub(position, activeFaces[0].transform);
       const approxFacePos = vecAdd(tmplFace.transform, offset);
       
       const tmplTx = createTransform2D(approxFacePos.x, approxFacePos.y, tmplFace.transform.rotation);
       
       Object.values(net.faces).forEach((boardFace: PlacedFace) => {
          const boardTx = createTransform2D(boardFace.transform.x, boardFace.transform.y, boardFace.transform.rotation);
          
          boardFace.def.vertices.forEach((_, bEdgeIdx) => {
             if (getConnectionForFaceEdge(net, boardFace.id, bEdgeIdx)) return; // a hinge has no room for a third face
             const [bp1, bp2] = getEdgeWorldPoints(boardFace.def.vertices, boardTx, bEdgeIdx);
             const boardMid = { x: (bp1.x+bp2.x)/2, y: (bp1.y+bp2.y)/2 };

             tmplFace.def.vertices.forEach((_, tEdgeIdx) => {
                if (hingedInTemplate.has(`${tmplFace.id}:${tEdgeIdx}`)) return;
                if (!edgesHaveMatchingLength(boardFace.def.vertices, bEdgeIdx, tmplFace.def.vertices, tEdgeIdx)) {
                   return;
                }
                const [tp1, tp2] = getEdgeWorldPoints(tmplFace.def.vertices, tmplTx, tEdgeIdx);
                const tmplMid = { x: (tp1.x+tp2.x)/2, y: (tp1.y+tp2.y)/2 };
                
                const d = vecLen(vecSub(boardMid, tmplMid));
                if (d < SNAP_THRESHOLD / zoom) {
                   const snap = calculateSnap(
                      boardFace.def.vertices, boardTx, bEdgeIdx,
                      tmplFace.def.vertices, tEdgeIdx
                   );
                   snaps.push({ distance: d, snap: {
                      transform: snap,
                      parentId: boardFace.id,
                      parentEdgeIdx: bEdgeIdx,
                      childEdgeIdx: tEdgeIdx,
                      templateFaceIdx: tmplIdx
                   } });
                }
             });
          });
       });
    });
    
    snaps.sort((a, b) => a.distance - b.distance);
    return snaps[0]?.snap ?? null;
  };

  const getCutIndex = (faceId: string, edgeIndex: number) => cutQuestion?.pairs.findIndex(({ a, b }) => [a, b].some(edge => edge.faceId === faceId && edge.edgeIndex === edgeIndex)) ?? -1;

  const handleSelectMouseDown = (worldPos: Point2D, isMulti: boolean, isDoubleWithCtrl = false) => {
    const clickedEdgeConnId = getClickedConnectionId(worldPos);
    if (clickedEdgeConnId) {
      if (isDoubleWithCtrl) onSelectHingesOfKind(clickedEdgeConnId);
      else onSelectConnection(clickedEdgeConnId, isMulti);
      return;
    }

    const clickedFaceId = getClickedFaceId(worldPos);

    if (clickedFaceId) {
      if (isMulti) {
        const newSet = new Set(selectedFaceIds);
        if (newSet.has(clickedFaceId)) newSet.delete(clickedFaceId);
        else newSet.add(clickedFaceId);
        onSelectionChange(newSet);
      } else if (!selectedFaceIds.has(clickedFaceId)) {
        onSelectionChange(new Set([clickedFaceId]));
      }
      setInteractionMode('moving');
      dragStartRef.current = { x: worldPos.x, y: worldPos.y };
      return;
    }

    onSelectionChange(new Set());
    setInteractionMode('selecting');
    dragStartRef.current = { x: worldPos.x, y: worldPos.y };
    setLassoPath([worldPos]);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const worldPos = toWorld(e.clientX, e.clientY);
    const isMulti = e.ctrlKey || e.shiftKey;
    const isDoubleWithCtrl = e.button === 0 && e.detail === 2 && (e.ctrlKey || e.metaKey);
    
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      setInteractionMode('panning');
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    if (cutQuestion) {
      const index = hoveredEdge ? getCutIndex(hoveredEdge.faceId, hoveredEdge.edgeIndex) : -1;
      if (e.button === 0 && index >= 0) onChangeCut(index);
      return;
    }

    // --- Placement Logic (Paste / Add Shape) ---
    if (isPlacing && e.button === 0) {
      const { faces, connections, joint } = buildPlacement(findSnap(worldPos), worldPos); // the net may have changed since the preview
      onAddFaces(faces, connections, joint);
      playPlaceSound();
      return;
    }

    // --- Lasso Tool ---
    if (activeTool === 'lasso') {
       if (e.button === 0) {
          const clickedFaceId = getClickedFaceId(worldPos);
          if (clickedFaceId && backgroundClickExitsTool) {
            onRequestSelectTool?.();
            handleSelectMouseDown(worldPos, isMulti);
            return;
          }
          setInteractionMode('lasso');
          setLassoPath([worldPos]);
          onSelectionChange(new Set());
       }
       return;
    }

    // --- Link Tool ---
    if (activeTool === 'link' || activeTool === 'linkNets') {
       if (e.button === 0 && hoveredEdge) {
          onPickLinkEdge(hoveredEdge);
       } else if (e.button === 2) {
          onPickLinkEdge(null);
       } else if (e.button === 0) {
          const clickedFaceId = getClickedFaceId(worldPos);
          if (clickedFaceId && backgroundClickExitsTool && !linkSource) {
            onRequestSelectTool?.();
            handleSelectMouseDown(worldPos, isMulti);
          } else if (clickedFaceId) {
            onShowFaceIn3D?.(clickedFaceId); // so that an edge of this net can be picked in 3D too
          }
       }
       return;
    }

    if (onPickNet) {
      const clickedFaceId = e.button === 0 && getClickedFaceId(worldPos);
      if (clickedFaceId) {
        onPickNet(clickedFaceId);
      } else if (e.button === 0 && backgroundClickExitsTool) {
        onRequestSelectTool?.();
        handleSelectMouseDown(worldPos, isMulti);
      }
      return;
    }

    if (activeTool === 'magnet') {
      if (e.button === 0 && picksMagnetVertices) {
        const clickedVertex = getClickedVertex(worldPos);
        if (clickedVertex) {
          onMagnetSelectVertex?.(clickedVertex.faceId, clickedVertex.vertexIndex);
        }
        return;
      }
      if (e.button === 0 && hoveredEdge) {
        onMagnetSelect?.(hoveredEdge.faceId, hoveredEdge.edgeIndex, isDoubleWithCtrl);
        return;
      }
      if (e.button === 0) {
        if (backgroundClickExitsTool) {
          onRequestSelectTool?.();
          handleSelectMouseDown(worldPos, isMulti);
        }
      }
      return;
    }

    if (activeTool === 'scissors') {
      if (e.button !== 0) return;
      const conn = hoveredEdge && getConnectionForFaceEdge(net, hoveredEdge.faceId, hoveredEdge.edgeIndex);
      if (conn) {
        onCutHinge(conn.id);
      } else if (backgroundClickExitsTool) {
        onRequestSelectTool?.();
        handleSelectMouseDown(worldPos, isMulti);
      }
      return;
    }

    if (isMeasuring) {
      if (e.button !== 0) return;
      const clickedFaceId = getClickedFaceId(worldPos);
      const pick = picksVertices ? getClickedVertex(worldPos)
        : measureKind === 'edgeAngle' ? hoveredEdge
        : clickedFaceId && { faceId: clickedFaceId };
      if (pick) {
        onMeasurePick(pick);
      } else if (backgroundClickExitsTool) {
        onRequestSelectTool?.();
        handleSelectMouseDown(worldPos, isMulti);
      }
      return;
    }

    // --- Rotate Tool ---
    if (activeTool === 'rotate') {
      if (e.button === 0) {
         let clickedFaceId: string | null = null;
         const faces = Object.values(net.faces) as PlacedFace[];
         for (let i = faces.length - 1; i >= 0; i--) {
            if (isPointInFace(worldPos, faces[i])) {
               clickedFaceId = faces[i].id;
               break;
            }
         }
         onSelectionChange(clickedFaceId ? new Set([clickedFaceId]) : new Set());
      }
      return;
    }
    
    // --- Flip Tool ---
    if (activeTool === 'flip') {
       if (e.button === 0) {
         if (selectedFaceIds.size > 0) {
             onFlipSelection(selectedFaceIds);
         } else {
            let clickedFaceId: string | null = null;
            const faces = Object.values(net.faces) as PlacedFace[];
            for (let i = faces.length - 1; i >= 0; i--) {
               if (isPointInFace(worldPos, faces[i])) {
                  clickedFaceId = faces[i].id;
                  break;
               }
            }
            if (clickedFaceId) onFlipSelection(new Set([clickedFaceId]));
         }
       }
       return;
    }

    // --- Bucket Tool ---
    if (activeTool === 'bucket' || activeTool === 'bucketFace') {
      if (e.button === 0) {
        const faces = Object.values(net.faces) as PlacedFace[];
        for (let i = faces.length - 1; i >= 0; i -= 1) {
          if (isPointInFace(worldPos, faces[i])) {
            onBucketPickFace?.(faces[i].id);
            return;
          }
        }
      }
      return;
    }

    // --- Default Select/Move ---
    if (activeTool === 'select') {
       if (!getClickedConnectionId(worldPos) && !getClickedFaceId(worldPos)) {
         const shortcut = shortcutFromMouseEvent(e.nativeEvent, 1);
         if (shortcut) {
           onEmptyShortcut?.(shortcut);
         }
       }
       handleSelectMouseDown(worldPos, isMulti, isDoubleWithCtrl);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const worldPos = toWorld(e.clientX, e.clientY);
    setMousePos(worldPos);

    // Hover Logic
    if (setHoveredEdge && setHoveredFaceId) {
        const hoveredVertex = picksVertices ? getClickedVertex(worldPos) : null;
        setHoveredMagnetVertex(hoveredVertex);

        // Edge Detection
        // A small face lies completely within reach of its edges, so the link tools leave its middle for showing it in 3D.
        const isLinking = activeTool === 'link' || activeTool === 'linkNets';
        const linkedFaceId = isLinking ? getClickedFaceId(worldPos) : null;
        const sourceConnection = linkSource ? getConnectionForFaceEdge(net, linkSource.faceId, linkSource.edgeIndex) : null;
        let closestEdge: { faceId: string; edgeIndex: number } | null = null;
        let minD = EDGE_HOVER_DISTANCE / zoom;
        if (linkedFaceId) minD = Math.min(minD, EDGE_SHARE_OF_FACE * getInnerRadius(net.faces[linkedFaceId].def.vertices));

        if (!hoveredVertex && picksEdges) {
          Object.values(net.faces).forEach((f: PlacedFace) => {
              if (!f || !f.transform) return;
              const tx = createTransform2D(f.transform.x, f.transform.y, f.transform.rotation);
              f.def.vertices.forEach((_, idx) => {
                  if (cutQuestion ? getCutIndex(f.id, idx) < 0 : activeTool === 'scissors' && !getConnectionForFaceEdge(net, f.id, idx)) return;
                  const [p1, p2] = getEdgeWorldPoints(f.def.vertices, tx, idx);
                  const d = distPointToSegment(worldPos, p1, p2);
                  // Of edges that lie on each other the link tools take the one of the face under the pointer.
                  if (d < minD || (f.id === linkedFaceId && d < minD + SAME_PLACE)) {
                      // A hinge has no room for a second face.
                      const connection = linkedFaceId && linkSource ? getConnectionForFaceEdge(net, f.id, idx) : null;
                      if (connection && connection !== sourceConnection) return;
                      minD = d;
                      closestEdge = { faceId: f.id, edgeIndex: idx };
                  }
              });
          });
        }
        if (closestEdge?.faceId !== hoveredEdge?.faceId || closestEdge?.edgeIndex !== hoveredEdge?.edgeIndex) setHoveredEdge(closestEdge);

        // Face Detection
        let foundFaceId: string | null = null;
        // Reverse iterate to find top-most face
        const faces = Object.values(net.faces) as PlacedFace[];
        for (let i = faces.length - 1; i >= 0; i--) {
            if (isPointInFace(worldPos, faces[i])) {
                foundFaceId = faces[i].id;
                break;
            }
        }
        setHoveredFaceId(foundFaceId);
    }

    if (interactionMode === 'panning' && dragStartRef.current) {
       const dx = e.clientX - dragStartRef.current.x;
       const dy = e.clientY - dragStartRef.current.y;
       
       setPan(prev => ({
         x: prev.x + dx,
         y: prev.y + dy
       }));
       dragStartRef.current = { x: e.clientX, y: e.clientY };
       return;
    }

    if (interactionMode === 'moving' && dragStartRef.current && selectedFaceIds.size > 0) {
       const delta = vecSub(worldPos, dragStartRef.current);
       onMoveFaces(Array.from(selectedFaceIds), delta);
       dragStartRef.current = worldPos;
       return;
    }
    
    if (interactionMode === 'lasso' || interactionMode === 'selecting') {
       setLassoPath(prev => [...prev, worldPos]);
       return;
    }

    if (isPlacing) {
       setPreview(findSnap(worldPos));
       return;
    }
  };

  const handleMouseUp = () => {
    if (interactionMode === 'lasso') {
       const ids = new Set<string>();
       Object.values(net.faces).forEach((f: PlacedFace) => {
          const c = getFaceCentroid(f);
          if (isPointInPolygon(c, lassoPath)) {
             ids.add(f.id);
          }
       });
       onSelectionChange(ids);
    } else if (interactionMode === 'selecting') {
       if (lassoPath.length > 0) {
         const start = lassoPath[0];
         const end = lassoPath[lassoPath.length-1];
         const ids = new Set<string>();
         Object.values(net.faces).forEach((f: PlacedFace) => {
            const c = getFaceCentroid(f);
            if (isPointInRect(c, start, end)) {
               ids.add(f.id);
            }
         });
         onSelectionChange(ids);
       }
    }
    
    setInteractionMode('none');
    setLassoPath([]);
    dragStartRef.current = null;
  };
  
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!svgRef.current) return;

    const rect = svgRef.current.getBoundingClientRect();
    const worldBefore = {
      x: (e.clientX - rect.left - pan.x) / zoom,
      y: (e.clientY - rect.top - pan.y) / zoom
    };
    const scaleFactor = e.deltaY > 0 ? 0.9 : 1.1;

    setZoom(prevZoom => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * scaleFactor));
      setPan({
        x: e.clientX - rect.left - worldBefore.x * nextZoom,
        y: e.clientY - rect.top - worldBefore.y * nextZoom
      });
      return nextZoom;
    });
  };

  const getGhostTransform = (face: PlacedFace, index: number) => {
      if (preview && preview.templateFaceIdx < activeFaces.length) {
         const anchorFace = activeFaces[preview.templateFaceIdx];
         if (!anchorFace) return `translate(0,0)`;
         const tAnchorOld = createTransform2D(anchorFace.transform.x, anchorFace.transform.y, anchorFace.transform.rotation);
         const tTarget = createTransform2D(preview.transform.x, preview.transform.y, preview.transform.rotation);
         const tAnchorInv = invert3(tAnchorOld);
         const mGroup = matMul3(tTarget, tAnchorInv);
         
         const tFaceOld = createTransform2D(face.transform.x, face.transform.y, face.transform.rotation);
         const tFaceNew = matMul3(mGroup, tFaceOld);
         
         const rot = Math.atan2(tFaceNew[3], tFaceNew[0]);
         return `translate(${tFaceNew[2]}, ${tFaceNew[5]}) rotate(${rot * 180 / Math.PI})`;
      } else {
         const anchorFace = activeFaces[0];
         if (!anchorFace) return `translate(0,0)`;
         const dx = mousePos.x - anchorFace.transform.x;
         const dy = mousePos.y - anchorFace.transform.y;
         return `translate(${face.transform.x + dx}, ${face.transform.y + dy}) rotate(${face.transform.rotation * 180 / Math.PI})`;
      }
  };

  // Highlighted edges by face. Where several apply, the first one wins.
  const marksByFace = useMemo(() => {
    const marks = new Map<string, EdgeMark[]>();
    const add = (faceId: string, edgeIndex: number, color: string, width = edgeMarkWidth) => {
      const list = marks.get(faceId) || [];
      if (list.some(mark => mark.edgeIndex === edgeIndex)) return;
      marks.set(faceId, [...list, { edgeIndex, color, width }]);
    };
    // Both sides of a link between separate nets light up together.
    const addWithLinked = (edge: { faceId: string; edgeIndex: number }, color: string, width = edgeMarkWidth) => {
      add(edge.faceId, edge.edgeIndex, color, width);
      const link = getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex);
      if (!link?.separate) return;
      add(link.faceAId, link.edgeAIndex, color, width);
      add(link.faceBId, link.edgeBIndex, color, width);
    };
    net.connections.forEach(conn => {
      if (!selectedConnectionIds.has(conn.id)) return;
      add(conn.faceAId, conn.edgeAIndex, '#dc2626'); // Red
      add(conn.faceBId, conn.edgeBIndex, '#dc2626');
    });
    selectedMagnetEdges?.forEach(edge => addWithLinked(edge, edge.color || '#0ea5e9')); // Cyan
    if (hoveredEdge) addWithLinked(hoveredEdge, '#f59e0b', 0.75 * edgeMarkWidth); // Orange
    if (linkSource) add(linkSource.faceId, linkSource.edgeIndex, '#9333ea'); // Purple
    return marks;
  }, [net, selectedConnectionIds, selectedMagnetEdges, hoveredEdge, linkSource, edgeMarkWidth]);

  const getEdgesPath = (edges: MagnetEdge[] | null) => edges?.map(({ faceId, edgeIndex }) => {
    const face = net.faces[faceId];
    if (!face) return '';
    const [p, q] = getEdgeWorldPoints(face.def.vertices, createTransform2D(face.transform.x, face.transform.y, face.transform.rotation), edgeIndex);
    return `M${p.x} ${p.y}L${q.x} ${q.y}`;
  }).join('');
  const optionsPath = useMemo(() => getEdgesPath(magnetOptions), [magnetOptions, net]);
  const cuts = useMemo(() => getNetCuts(net), [net]);
  const cutsPath = useMemo(() => cuts.lines.filter(([p, q]) => !cutQuestion?.pairs.some(({ a }) => {
    // The edges in question are drawn on their own.
    const [start, end] = getEdge(net, a);
    const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return Math.hypot(middle.x - start.x, middle.y - start.y) + Math.hypot(middle.x - end.x, middle.y - end.y) < Math.hypot(end.x - start.x, end.y - start.y) + 1e-3;
  })).map(([p, q]) => `M${p.x} ${p.y}L${q.x} ${q.y}`).join(''), [cuts, cutQuestion, net]);
  const [chosenHinges, chosenCuts] = useMemo(() => [true, false].map(isHinge => (
    getEdgesPath(cutQuestion?.pairs.filter((_, index) => !!cutQuestion.joints[index] === isHinge).map(({ a }) => a) ?? null)
  )), [cutQuestion, net]);
  const hingesPath = useMemo(() => getEdgesPath(hingeEdges), [hingeEdges, net]);
  const blinkingPath = useMemo(() => getEdgesPath(blinkingEdges?.edges ?? null), [blinkingEdges, net]);

  const measureLines = useMemo(
    () => (isMeasuring ? getSettledLines(net, measureKind, measurePicks, faceId => placeInNet(net.faces[faceId])) : null),
    [isMeasuring, measureKind, measurePicks, net]
  );

  const faceLayer = useMemo(() => (Object.values(net.faces) as PlacedFace[]).filter(Boolean).map(face => {
    const isSelected = selectedFaceIds.has(face.id);
    const cutParts = cuts.parts.get(face.id);
    return (
      <CanvasFace
        key={face.id}
        face={face}
        fill={groupColors?.get(face.id) ?? face.def.color}
        overlayOpacity={isSelected ? 0.28 : hoveredFaceId === face.id ? 0.16 : 0}
        isSelected={isSelected}
        edgeWidth={edgeWidth}
        outline={cutParts && getOutlinePath(face.def.vertices, cutParts)}
      />
    );
  }), [net, cuts, selectedFaceIds, hoveredFaceId, groupColors, edgeWidth]);

  return (
    <div
      className={`w-full h-full overflow-hidden select-none relative ${isPlacing ? 'cursor-default' : 'cursor-outlined-cross'}`}
      style={{
        backgroundColor:
          theme === 'dark'
            ? '#000000'
            : theme === 'light'
              ? '#ffffff'
              : (customBackgroundColor || '#ffffff')
      }}
    >
      <svg 
        ref={svgRef}
        className="w-full h-full block touch-none"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        onAuxClick={e => {
          if (e.button !== 1) return;
          e.preventDefault();
          const worldPos = toWorld(e.clientX, e.clientY);
          const clickedFaceId = getClickedFaceId(worldPos);
          if (clickedFaceId) {
            onRequestPivotFace?.(clickedFaceId);
          }
        }}
        onDoubleClick={e => {
          const worldPos = toWorld(e.clientX, e.clientY);
          if (getClickedFaceId(worldPos) || getClickedConnectionId(worldPos) || getClickedVertex(worldPos)) return;
          const shortcut = shortcutFromMouseEvent(e.nativeEvent, 2);
          if (shortcut) {
            onEmptyShortcut?.(shortcut);
          }
        }}
        onContextMenu={e => e.preventDefault()}
      >
        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          
          {faceLayer}

          {cutsPath && <path d={cutsPath} fill="none" stroke={CUT_COLOR} strokeWidth={CUT_WIDTH * edgeWidth} strokeDasharray={CUT_DASHES} vectorEffect="non-scaling-stroke" className="pointer-events-none" />}
          {cutQuestion && <>
            <path d={chosenCuts} fill="none" stroke={CUT_CHOICE_COLOR} strokeWidth={edgeMarkWidth} strokeDasharray={CUT_DASHES} vectorEffect="non-scaling-stroke" className="pointer-events-none" />
            <path d={chosenHinges} fill="none" stroke={CUT_CHOICE_COLOR} strokeWidth={edgeMarkWidth} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="pointer-events-none" />
          </>}

          {optionsPath && [['#0f172a', OPTION_OUTLINE], ['#ffffff', 0]].map(([color, extra]) => (
            <path key={color} d={optionsPath} fill="none" stroke={color as string} strokeWidth={OPTION_WIDTH * edgeMarkWidth + (extra as number)} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="pointer-events-none" />
          ))}

          {/* Above all faces, so that a neighbor does not cover half of a mark. */}
          {Array.from(marksByFace, ([faceId, marks]) => {
            const face = net.faces[faceId];
            if (!face) return null;
            const { vertices } = face.def;
            return (
              <g
                key={`marks-${faceId}`}
                transform={`translate(${face.transform.x}, ${face.transform.y}) rotate(${face.transform.rotation * 180 / Math.PI})`}
                className="pointer-events-none transition-transform duration-75"
              >
                {marks.map(({ edgeIndex, color, width }) => {
                  const v = vertices[edgeIndex];
                  const nextV = vertices[(edgeIndex + 1) % vertices.length];
                  return <line key={edgeIndex} x1={v.x} y1={v.y} x2={nextV.x} y2={nextV.y} stroke={color} strokeWidth={width} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
                })}
              </g>
            );
          })}

          {hingesPath && <path d={hingesPath} fill="none" stroke={HINGE_COLOR} strokeWidth={edgeMarkWidth} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="pointer-events-none" />}
          {blinkingPath && <path d={blinkingPath} fill="none" stroke={blinkingEdges!.color} strokeWidth={edgeMarkWidth} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="measure-blink pointer-events-none" />}

          {picksVertices && (Object.values(net.faces) as PlacedFace[]).map(face => (
            <g key={`vertices-${face.id}`} transform={`translate(${face.transform.x}, ${face.transform.y}) rotate(${face.transform.rotation * 180 / Math.PI})`}>
              {face.def.vertices.map((vertex, idx) => {
                const selectedVertex = selectedMagnetVertices?.find(selected => selected.faceId === face.id && selected.vertexIndex === idx);
                const isSelectedVertex = !!selectedVertex;
                const isHoveredVertex = hoveredMagnetVertex?.faceId === face.id && hoveredMagnetVertex.vertexIndex === idx;
                return (
                  <circle
                    key={idx}
                    cx={vertex.x}
                    cy={vertex.y}
                    r={vertexMarkRadius / zoom * (isSelectedVertex ? 1 : isHoveredVertex ? 0.9 : 0.57)}
                    fill={selectedVertex ? selectedVertex.color ?? '#0ea5e9' : isHoveredVertex ? '#f59e0b' : '#ffffff'}
                    stroke={isHoveredVertex ? '#7c2d12' : '#0f172a'}
                    strokeWidth={vertexMarkRadius / zoom * (isHoveredVertex ? 0.2 : 0.14)}
                  />
                );
              })}
            </g>
          ))}
          
          {/* Above the corners of other faces at the same place */}
          {picksVertices && selectedMagnetVertices?.map(({ faceId, vertexIndex, color }) => {
            const face = net.faces[faceId];
            if (!face) return null;
            const { x, y } = applyTransform2D(createTransform2D(face.transform.x, face.transform.y, face.transform.rotation), face.def.vertices[vertexIndex]);
            return <circle key={`${faceId}:${vertexIndex}`} cx={x} cy={y} r={vertexMarkRadius / zoom} fill={color ?? '#0ea5e9'} stroke="#0f172a" strokeWidth={0.14 * vertexMarkRadius / zoom} className="pointer-events-none" />;
          })}

          {measureLines?.map(([start, end], index) => {
            const length = Math.hypot(end.x - start.x, end.y - start.y);
            if (measureKind === 'faceAngle') {
              // Seen from above, a normal is a point.
              return <circle key={index} cx={start.x} cy={start.y} r={vertexMarkRadius / zoom} fill={MEASURE_COLOR} className="measure-blink pointer-events-none" />;
            }
            const isDistance = measureKind === 'distance';
            const line = { stroke: MEASURE_COLOR, strokeWidth: edgeMarkWidth * (isDistance ? 0.5 : 0.8), vectorEffect: 'non-scaling-stroke' as const };
            if (!isDistance) {
              return <line key={index} x1={start.x} y1={start.y} x2={end.x} y2={end.y} {...line} strokeLinecap="round" className="measure-blink pointer-events-none" />;
            }
            if (length === 0) return null;
            const arrow = Math.min(ARROW_LENGTH / zoom, 0.45 * length);
            const half = arrow * ARROW_WIDTH / ARROW_LENGTH / 2;
            const angle = Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
            return (
              <g key={index} transform={`translate(${start.x}, ${start.y}) rotate(${angle})`} className="pointer-events-none">
                <line x1={arrow * 0.9} y1={0} x2={length - arrow * 0.9} y2={0} {...line} />
                <polygon points={`0,0 ${arrow},${-half} ${arrow},${half}`} fill={MEASURE_COLOR} />
                <polygon points={`${length},0 ${length - arrow},${-half} ${length - arrow},${half}`} fill={MEASURE_COLOR} />
              </g>
            );
          })}

          {isPlacing && activeFaces.map((face: PlacedFace, idx: number) => {
             const pts = face.def.vertices.map(v => `${v.x},${v.y}`).join(' ');
             const transformStr = getGhostTransform(face, idx);
             
             return (
                <g key={`ghost-${idx}`} transform={transformStr} className="pointer-events-none opacity-60">
                   <polygon 
                      points={pts} 
                      fill={face.def.color} 
                      stroke="#2563eb" 
                      strokeDasharray="4 2"
                vectorEffect="non-scaling-stroke"
                   />
                </g>
             );
          })}

          {interactionMode === 'lasso' && lassoPath.length > 0 && (
             <polygon 
                points={lassoPath.map(p => `${p.x},${p.y}`).join(' ')} 
                fill="rgba(37, 99, 235, 0.1)" 
                stroke="#2563eb" 
                strokeWidth="1" 
                strokeDasharray="4 2"
                vectorEffect="non-scaling-stroke"
             />
          )}
          
          {interactionMode === 'selecting' && lassoPath.length > 0 && (
             <rect
                x={Math.min(lassoPath[0].x, lassoPath[lassoPath.length-1].x)}
                y={Math.min(lassoPath[0].y, lassoPath[lassoPath.length-1].y)}
                width={Math.abs(lassoPath[0].x - lassoPath[lassoPath.length-1].x)}
                height={Math.abs(lassoPath[0].y - lassoPath[lassoPath.length-1].y)}
                fill="rgba(37, 99, 235, 0.1)" 
                stroke="#2563eb" 
                strokeWidth="1" 
                strokeDasharray="4 2"
                vectorEffect="non-scaling-stroke"
             />
          )}

        </g>
      </svg>
    </div>
  );
};
