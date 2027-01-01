
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Line, TrackballControls } from '@react-three/drei';
import * as THREE from 'three';
import { PolyNet, PlacedFace, MagnetEdge, MarkedVertex, MarkedEdge, MeasureKind, MeasurePick, ToolName } from '../types';
import { compute3DLayout, applyMatrix4, getConnectionForFaceEdge, Mat4, MagnetGuidePreview3D } from '../utils/math';
import { ShortcutDefinition, shortcutFromMouseEvent } from '../utils/shortcuts';
import { getMeasureLines, picksVertices as measuresVertices, placeInBody, Segment } from '../utils/measure';
import { HINGE_COLOR, MEASURE_COLOR } from '../utils/colors';
import { getPaintOrder, MAX_FACES_IN_MOTION } from '../utils/paintOrder';

// Fix for missing Intrinsic elements in JSX (Three.js + HTML)
declare global {
  namespace JSX {
    interface IntrinsicElements {
      group: any;
      mesh: any;
      meshStandardMaterial: any;
      lineSegments: any;
      edgesGeometry: any;
      lineBasicMaterial: any;
      tubeGeometry: any;
      sphereGeometry: any;
      meshBasicMaterial: any;
      color: any;
      ambientLight: any;
      directionalLight: any;
      pointLight: any;
      [elemName: string]: any;
    }
  }
}

interface Viewer3DProps {
  net: PolyNet;
  selectedConnIds: Set<string>;
  selectedFaceIds: Set<string>;
  onSelectConnection: (id: string | null, multi: boolean) => void;
  /** Ctrl and a double click: all hinges of the same kind. */
  onSelectHingesOfKind: (id: string) => void;
  /** A click on an edge counts for its face. */
  picksWholeNets: boolean;
  onSelectFace: (id: string, multi: boolean) => void;
  onClearSelection?: () => void;
  rootId?: string;
  activeTool: ToolName;
  selectedMagnetEdges?: MarkedEdge[];
  selectedMagnetVertices?: MarkedVertex[];
  /** The hinges of the magnet are chosen, and the vertices to glue are picked now. */
  picksMagnetVertices?: boolean;
  /** Edges that the magnet can use for its next pick, in any body. */
  magnetOptions: MagnetEdge[] | null;
  /** All hinges, while they are shown. */
  hingeEdges: MagnetEdge[] | null;
  /** Hinges in rings of faces, while they are shown or folded. */
  blinkingEdges: { edges: MagnetEdge[]; color: string } | null;
  onMagnetSelect?: (faceId: string, edgeIdx: number, isDoubleWithCtrl: boolean) => void;
  /** The edge picked first with a link tool, in this view or in 2D. */
  linkSource?: { faceId: string; edgeIndex: number } | null;
  onCutHinge: (connectionId: string) => void;
  onPickLinkEdge?: (edge: { faceId: string; edgeIndex: number }) => void;
  onMagnetSelectVertex?: (faceId: string, vertexIdx: number) => void;
  measureKind: MeasureKind;
  measurePicks: MeasurePick[];
  /** Faces come through onSelectFace, like for all other tools. */
  onMeasurePick: (pick: MeasurePick) => void;
  onEmptyShortcut?: (shortcut: ShortcutDefinition) => void;
  onRequestPivotFace?: (faceId: string) => void;
  pivotRequest?: { faceId: string; nonce: number } | null;
  magnetGuidePreview?: MagnetGuidePreview3D | null;
  selectedMagnetGuideIndex?: number;
  onSelectMagnetGuideIndex?: (index: number) => void;

  // Shared Hover State
  hoveredFaceId?: string | null;
  setHoveredFaceId?: (id: string | null) => void;
  hoveredEdge?: { faceId: string, edgeIndex: number } | null;
  setHoveredEdge?: (edge: { faceId: string, edgeIndex: number } | null) => void;
  backgroundTheme?: 'light' | 'dark' | 'custom';
  customBackgroundColor?: string;
  /** Colors by face, while the groups of linked nets are shown. */
  faceColors?: Map<string, string> | null;
  /** Moves the camera back until the whole body is visible, once per nonce. */
  fitRequest?: { nonce: number } | null;
  /** Radii of the marks of all tools, where an ordinary edge is 60 long. */
  edgeWidth: number; // px
  edgeMarkRadius: number;
  vertexMarkRadius: number;
  /** Shows the marks also where a face covers them. */
  marksThroughFaces: boolean;
  /** Moves the camera with the centroid of the body whenever its shape changes. */
  pivotInCentroid: boolean;
  isFrozenRef: React.RefObject<boolean>; // true while only the width of the pane changes
}

const FIELD_OF_VIEW = 45;
const EDGE_PICK_RADIUS = 3; // where an ordinary edge is 60 long
const CLOSE_PICK = 300; // from closer than this the place to click an edge keeps its size on the screen, so that tiny faces can be hit
const START_DISTANCE = 500; // of the camera. From here the marks are as large as the settings say, and they keep that size on the screen
const NEAR = 1; // everything closer to the camera is not drawn; less when the pivot is close
const VERTEX_PICK_RADIUS = 5;
const CANDIDATE_PICK_RADIUS = 3.2;
const EDGE_OPTION_THICKNESS = 0.57; // of the edges that a magnet can use, relative to marked ones
const CANDIDATE_SIZE = 0.64; // of the magnet's points, relative to marked vertices
const HOVERED_CANDIDATE_SIZE = 0.96;
const PLAIN_LINE_WIDTH = 1; // px, the only one that the graphics card draws by itself and so the fastest
const GUIDE_WIDTH = 1.6; // px, of the circles that the magnet shows

const MarkStyleContext = React.createContext({ edgeRadius: 1.5, vertexRadius: 5, throughFaces: false });

const MarkMaterial: React.FC<{ color?: string; opacity?: number }> = ({ color, opacity = 1 }) => {
  const { throughFaces } = useContext(MarkStyleContext);
  return throughFaces
    ? <meshBasicMaterial key="through" color={color} transparent opacity={opacity} depthWrite={false} depthTest={false} />
    : <meshBasicMaterial key="covered" color={color} />;
};

function normalizeFaceColor(color: string): { color: string; opacity: number; transparent: boolean; depthWrite: boolean } {
  if (typeof document === 'undefined') {
    return { color, opacity: 1, transparent: false, depthWrite: true };
  }

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    return { color, opacity: 1, transparent: false, depthWrite: true };
  }

  context.fillStyle = '#ffffff';
  context.fillStyle = color;
  const normalized = context.fillStyle;
  const rgbaMatch = normalized.match(/rgba?\(([^)]+)\)/i);
  if (!rgbaMatch) {
    return { color: normalized || color, opacity: 1, transparent: false, depthWrite: true };
  }

  const [r = 255, g = 255, b = 255, a = 1] = rgbaMatch[1].split(',').map(value => Number.parseFloat(value.trim()));
  const opacity = Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1));
  const isActuallyTransparent = opacity < 0.999;
  return {
    color: `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`,
    opacity,
    transparent: isActuallyTransparent,
    depthWrite: !isActuallyTransparent
  };
}

// Without transparent faces all edges are painted after all faces.
const FACE_ORDER = 1;
const EDGE_ORDER = 2;

// Memoized without the handlers, which always go through the latest props. Imported nets can have thousands of faces.
const FaceMesh = React.memo<{ 
    face: PlacedFace, 
    color: string,
    worldMatrix: Mat4, 
    isSelected: boolean,
    isDimmed: boolean,
    isHovered: boolean, 
    edgeWidth: number,
    onHover: (id: string | null) => void,
    onSelect?: (id: string, multi: boolean) => void,
    onMiddleClick?: (id: string) => void
}>(({ face, color, worldMatrix, isSelected, isDimmed, isHovered, edgeWidth, onHover, onSelect, onMiddleClick }) => {
  const pointerStateRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    const v = face.def.vertices;
    if (v.length > 0) {
      shape.moveTo(v[0].x, v[0].y);
      for (let i = 1; i < v.length; i++) shape.lineTo(v[i].x, v[i].y);
      shape.closePath();
    }
    return new THREE.ShapeGeometry(shape);
  }, [face.def.vertices]);

  const matrix = useMemo(() => {
    const tm = new THREE.Matrix4();
    tm.set(
      worldMatrix[0], worldMatrix[1], worldMatrix[2], worldMatrix[3],
      worldMatrix[4], worldMatrix[5], worldMatrix[6], worldMatrix[7],
      worldMatrix[8], worldMatrix[9], worldMatrix[10], worldMatrix[11],
      worldMatrix[12], worldMatrix[13], worldMatrix[14], worldMatrix[15]
    );
    return tm;
  }, [worldMatrix]);

  const materialProps = useMemo(() => normalizeFaceColor(color), [color]);
  const outline = useMemo(() => [...face.def.vertices, face.def.vertices[0]].map(({ x, y }): [number, number, number] => [x, y, 0]), [face.def.vertices]);

  return (
    <group matrixAutoUpdate={false} matrix={matrix} userData={{ faceId: face.id }}>
      <mesh 
        geometry={geometry}
        renderOrder={FACE_ORDER}
        onPointerOver={(e: any) => { e.stopPropagation(); onHover(face.id); }}
        onPointerDown={(e: any) => {
          if (e.nativeEvent.button !== 0 && e.nativeEvent.button !== 1) return;
          pointerStateRef.current = {
            x: e.nativeEvent.clientX,
            y: e.nativeEvent.clientY,
            moved: false
          };
        }}
        onPointerMove={(e: any) => {
          const pointerState = pointerStateRef.current;
          if (!pointerState) return;
          const dx = e.nativeEvent.clientX - pointerState.x;
          const dy = e.nativeEvent.clientY - pointerState.y;
          if (dx * dx + dy * dy > 16) {
            pointerState.moved = true;
          }
        }}
        onPointerUp={(e: any) => {
          // A drag that began elsewhere and ends on this face is no click.
          if (e.nativeEvent.button === 1 && pointerStateRef.current && !pointerStateRef.current.moved) {
            e.stopPropagation();
            onMiddleClick?.(face.id);
          }
          pointerStateRef.current = null;
        }}
        onPointerOut={() => { onHover(null); }}
        onClick={(e: any) => {
          if (e.nativeEvent.button !== 0) return;
          e.stopPropagation();
          if (pointerStateRef.current?.moved) {
            pointerStateRef.current = null;
            return;
          }
          const isMulti = e.nativeEvent.ctrlKey || e.nativeEvent.shiftKey;
          onSelect?.(face.id, isMulti);
          pointerStateRef.current = null;
        }}
      >
        <meshStandardMaterial 
            color={materialProps.color}
            opacity={isDimmed ? Math.max(materialProps.opacity * 0.18, 0.08) : materialProps.opacity}
            transparent={materialProps.transparent || isDimmed}
            depthWrite={isDimmed ? false : materialProps.depthWrite}
            side={THREE.DoubleSide} 
            polygonOffset={!materialProps.transparent}
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
            emissive={isSelected ? "#5b5b5b" : isHovered ? "#3a3a3a" : "#000000"} 
            emissiveIntensity={1}
        />
      </mesh>
      {edgeWidth === PLAIN_LINE_WIDTH ? (
        <lineSegments renderOrder={EDGE_ORDER} raycast={() => null}>
          <edgesGeometry args={[geometry]} />
          <lineBasicMaterial color="black" depthWrite={false} transparent opacity={isDimmed ? 0.18 : 1} />
        </lineSegments>
      ) : (
        <Line points={outline} color="black" lineWidth={edgeWidth} depthWrite={false} transparent opacity={isDimmed ? 0.18 : 1} renderOrder={EDGE_ORDER} raycast={() => null} />
      )}
    </group>
  );
});

const MARK_SIDES = 12;
const MEASURE_THICKNESS = 0.5; // of a measured distance, relative to marked edges
const CONE_LENGTH = 14; // of its ends
const CONE_RADIUS = 4;
const BLINK_TIME = 1; // s

/** How much something has to be scaled here to look as large as from the starting distance. */
const getScreenScale = (camera: THREE.Camera, position: THREE.Vector3) => {
  const depth = -position.clone().applyMatrix4(camera.matrixWorldInverse).z;
  return Math.max(depth, 0) / START_DISTANCE;
};

/** The mark of a selected edge. Its ends grow with their distance from the camera, so it is equally thick on the screen everywhere. */
const EdgeMark: React.FC<{ curve: THREE.LineCurve3; color: string; thickness?: number; inset?: number; children?: React.ReactNode }> = ({ curve, color, thickness = 1, inset = 0, children }) => {
  const edgeRadius = useContext(MarkStyleContext).edgeRadius * thickness;
  const geometry = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, MARK_SIDES, 1, true), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const { side, up, corners } = useMemo(() => {
    const along = curve.v2.clone().sub(curve.v1).normalize();
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along));
    const { position } = new THREE.CylinderGeometry(1, 1, 1, MARK_SIDES, 1, true).attributes;
    return { side, up: side.clone().cross(along), corners: Array.from({ length: position.count }, (_, i) => [position.getX(i), position.getY(i), position.getZ(i)]) };
  }, [curve]);
  useFrame(({ camera }) => {
    // The part behind the camera has no size on the screen.
    const ends = [curve.v1, curve.v2].map(end => end.clone().applyMatrix4(camera.matrixWorldInverse));
    const near = (camera as THREE.PerspectiveCamera).near / 2;
    const places = ends.map((end, k) => {
      const other = ends[1 - k];
      const share = -end.z >= near || -other.z <= near ? 0 : (near + end.z) / (end.z - other.z);
      return curve.getPoint(k === 0 ? share : 1 - share);
    });
    const scales = places.map(place => getScreenScale(camera, place));
    const radii = scales.map(scale => edgeRadius * scale);
    if (inset > 0) {
      const length = curve.getLength();
      const [first, last] = scales.map(scale => getConeScale(scale, length) * inset / length);
      places[0].lerp(curve.v2, first);
      places[1].lerp(curve.v1, last);
    }
    const { position } = geometry.attributes;
    corners.forEach(([x, y, z], i) => {
      const k = y < 0 ? 0 : 1;
      const { x: px, y: py, z: pz } = places[k];
      const [a, b] = [x * radii[k], z * radii[k]];
      position.setXYZ(i, px + a * side.x + b * up.x, py + a * side.y + b * up.y, pz + a * side.z + b * up.z);
    });
    position.needsUpdate = true;
  });
  return (
    <mesh geometry={geometry} renderOrder={4} raycast={() => null} frustumCulled={false}>
      {children ?? <MarkMaterial color={color} opacity={0.8} />}
    </mesh>
  );
};

// The same shape as EdgeMark, drawn by the graphics card for any number of edges at once.
const EDGE_MARKS_VERTEX = `
  attribute vec3 from;
  attribute vec3 to;
  uniform float radius;
  void main() {
    vec3 a = (modelViewMatrix * vec4(from, 1.0)).xyz;
    vec3 b = (modelViewMatrix * vec4(to, 1.0)).xyz;
    vec3 along = normalize(b - a);
    vec3 side = normalize(cross(along, abs(along.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 place = position.y < 0.0 ? a : b;
    place += (side * position.x + cross(side, along) * position.z) * radius * max(-place.z, 0.0);
    gl_Position = projectionMatrix * vec4(place, 1.0);
  }
`;
const EDGE_MARKS_FRAGMENT = `
  uniform vec3 color;
  uniform float opacity;
  void main() {
    gl_FragColor = vec4(color, opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const EdgeMarks: React.FC<{ edges: Segment[]; color: string; thickness?: number; blinks?: boolean }> = ({ edges, color, thickness = 1, blinks = false }) => {
  const { edgeRadius, throughFaces } = useContext(MarkStyleContext);
  const geometry = useMemo(() => {
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, MARK_SIDES, 1, true);
    const instanced = new THREE.InstancedBufferGeometry();
    instanced.setIndex(cylinder.index);
    instanced.setAttribute('position', cylinder.attributes.position);
    const place = (end: 0 | 1) => new THREE.InstancedBufferAttribute(Float32Array.from(edges.flatMap(edge => [edge[end].x, edge[end].y, edge[end].z])), 3);
    instanced.setAttribute('from', place(0));
    instanced.setAttribute('to', place(1));
    instanced.instanceCount = edges.length;
    return instanced;
  }, [edges]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: 1 }, radius: { value: edgeRadius * thickness / START_DISTANCE } },
    vertexShader: EDGE_MARKS_VERTEX,
    fragmentShader: EDGE_MARKS_FRAGMENT,
    side: THREE.DoubleSide,
    transparent: blinks || throughFaces,
    depthTest: !throughFaces,
    depthWrite: !throughFaces
  }), [blinks, color, edgeRadius, thickness, throughFaces]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => { if (blinks) material.uniforms.opacity.value = getBlinkOpacity(clock.elapsedTime); });
  return <mesh geometry={geometry} material={material} renderOrder={blinks ? 4 : 3} raycast={() => null} frustumCulled={false} />;
};

const getBlinkOpacity = (time: number) => 0.55 + 0.45 * Math.cos(time * 2 * Math.PI / BLINK_TIME);

/** Cones keep their size on the screen, but the two of a short distance do not overlap. */
const getConeScale = (screenScale: number, length: number) => Math.min(screenScale, 0.45 * length / CONE_LENGTH);

/** Drawn over everything, because distances often run inside the body. */
const MeasureMaterial: React.FC<{ blinks?: boolean; color?: string }> = ({ blinks = false, color = MEASURE_COLOR }) => {
  const ref = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.opacity = blinks ? getBlinkOpacity(clock.elapsedTime) : 1;
  });
  return <meshBasicMaterial ref={ref} color={color} transparent depthTest={false} depthWrite={false} />;
};

const MeasureCone: React.FC<{ tip: THREE.Vector3; base: THREE.Vector3 }> = ({ tip, base }) => {
  const ref = useRef<THREE.Group>(null);
  const turn = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.clone().sub(base).normalize()), [tip, base]);
  useFrame(({ camera }) => ref.current?.scale.setScalar(Math.max(getConeScale(getScreenScale(camera, tip), tip.distanceTo(base)), 1e-9)));
  return (
    <group ref={ref} position={tip} quaternion={turn}>
      <mesh position={[0, -CONE_LENGTH / 2, 0]} renderOrder={9} raycast={() => null}>
        <coneGeometry args={[CONE_RADIUS, CONE_LENGTH, 16]} />
        <MeasureMaterial />
      </mesh>
    </group>
  );
};

/** A distance with a cone at each end, or one of the two blinking lines of an angle. */
const MeasureLine: React.FC<{ line: Segment; isDistance: boolean; color?: string }> = ({ line, isDistance, color = MEASURE_COLOR }) => {
  const curve = useMemo(() => {
    const [start, end] = line.map(({ x, y, z }) => new THREE.Vector3(x, y, z));
    return new THREE.LineCurve3(start, end);
  }, [line]);
  if (curve.v1.distanceTo(curve.v2) < 1e-6) return null;
  return (
    <>
      <EdgeMark curve={curve} color={color} thickness={isDistance ? MEASURE_THICKNESS : 1} inset={isDistance ? 0.9 * CONE_LENGTH : 0}><MeasureMaterial color={color} blinks={!isDistance} /></EdgeMark>
      {isDistance && <MeasureCone tip={curve.v1} base={curve.v2} />}
      {isDistance && <MeasureCone tip={curve.v2} base={curve.v1} />}
    </>
  );
};

/** Its children keep their size on the screen at any zoom. */
const ScreenSized: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const groupRef = useRef<THREE.Group>(null);
  useFrame(({ camera }) => groupRef.current?.children.forEach(child => child.scale.setScalar(Math.max(getScreenScale(camera, child.position), 1e-9))));
  return <group ref={groupRef}>{children}</group>;
};

const EdgeMesh = React.memo<{ 
  start: {x:number,y:number,z:number}, 
  end: {x:number,y:number,z:number}, 
  isSelected: boolean,
  isHovered: boolean,
  faceId: string,
  edgeIndex: number,
  connId?: string,
  onClick: (faceId: string, edgeIndex: number, connId: string | undefined, e: any) => void,
  onHover: (edge: { faceId: string, edgeIndex: number } | null) => void,
  interactive?: boolean,
  color?: string,
  selectedColor?: string
}>(({ start, end, isSelected, isHovered, faceId, edgeIndex, connId, onClick, onHover, interactive = true, color, selectedColor = "#dc2626" }) => {
  const pointerStateRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const curve = useMemo(() => new THREE.LineCurve3(new THREE.Vector3(start.x, start.y, start.z), new THREE.Vector3(end.x, end.y, end.z)), [start, end]);
  
  // Determine color: Custom override > Selected (Red) > Hovered (Orange) > Default (Black/Invisible)
  let finalColor = color;
  if (!finalColor) {
      if (isSelected) finalColor = selectedColor;
      else if (isHovered) finalColor = "#f59e0b"; // Orange
      else finalColor = "black";
  }
  
  const isVisible = isSelected || isHovered || !!color;

  // The edge is easy to pick, as if it were a thicker tube.
  const pick = useCallback(function (this: THREE.Object3D, raycaster: THREE.Raycaster, hits: THREE.Intersection[]) {
    const point = new THREE.Vector3();
    // Rounding can make the square negative when the ray goes exactly through the edge.
    const offset = Math.sqrt(Math.max(0, raycaster.ray.distanceSqToSegment(curve.v1, curve.v2, point)));
    const depth = point.distanceTo(raycaster.ray.origin);
    const radius = EDGE_PICK_RADIUS * Math.min(1, depth / CLOSE_PICK);
    if (offset <= radius) hits.push({ distance: depth - Math.sqrt(radius ** 2 - offset ** 2), point, object: this });
  }, [curve]);

  return (
    <mesh 
        raycast={pick}
        renderOrder={4}
        onPointerDown={interactive ? ((e: any) => {
            if (e.nativeEvent.button !== 0) return;
            pointerStateRef.current = {
                x: e.nativeEvent.clientX,
                y: e.nativeEvent.clientY,
                moved: false
            };
        }) : undefined}
        onPointerMove={interactive ? ((e: any) => {
            const pointerState = pointerStateRef.current;
            if (!pointerState) return;
            const dx = e.nativeEvent.clientX - pointerState.x;
            const dy = e.nativeEvent.clientY - pointerState.y;
            if (dx * dx + dy * dy > 16) {
                pointerState.moved = true;
            }
        }) : undefined}
        onPointerUp={interactive ? ((e: any) => {
            if (e.nativeEvent.button === 0) {
                pointerStateRef.current = null;
            }
        }) : undefined}
        onClick={interactive ? ((e: any) => {
            if (e.nativeEvent.button !== 0) return;
            if (pointerStateRef.current?.moved) {
                pointerStateRef.current = null;
                return;
            }
            onClick(faceId, edgeIndex, connId, e);
            pointerStateRef.current = null;
        }) : undefined}
        onPointerOver={interactive ? ((e: any) => { 
            e.stopPropagation(); 
            document.body.style.cursor='pointer'; 
            onHover({ faceId, edgeIndex }); 
        }) : undefined}
        onPointerOut={interactive ? ((e: any) => { 
            document.body.style.cursor='auto'; 
            onHover(null); 
        }) : undefined}
    >
       <meshBasicMaterial visible={false} />
       {isVisible && <EdgeMark curve={curve} color={finalColor} />}
    </mesh>
  );
});

const VertexMesh: React.FC<{
  position: { x: number; y: number; z: number };
  isSelected: boolean;
  selectedColor?: string;
  isHovered: boolean;
  renderOrder?: number;
  onHover: (hovering: boolean) => void;
  onClick: () => void;
}> = ({ position, isSelected, selectedColor = '#0ea5e9', isHovered, renderOrder = 5, onHover, onClick }) => {
  const pointerStateRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const { vertexRadius } = useContext(MarkStyleContext);

  return (
    <mesh
      position={[position.x, position.y, position.z]}
      onPointerOver={(e: any) => {
        e.stopPropagation();
        onHover(true);
      }}
      onPointerOut={() => onHover(false)}
      onPointerDown={(e: any) => {
        if (e.nativeEvent.button !== 0) return;
        pointerStateRef.current = {
          x: e.nativeEvent.clientX,
          y: e.nativeEvent.clientY,
          moved: false
        };
      }}
      onPointerMove={(e: any) => {
        const pointerState = pointerStateRef.current;
        if (!pointerState) return;
        const dx = e.nativeEvent.clientX - pointerState.x;
        const dy = e.nativeEvent.clientY - pointerState.y;
        if (dx * dx + dy * dy > 16) {
          pointerState.moved = true;
        }
      }}
      onClick={(e: any) => {
        if (e.nativeEvent.button !== 0) return;
        e.stopPropagation();
        if (pointerStateRef.current?.moved) {
          pointerStateRef.current = null;
          return;
        }
        onClick();
        pointerStateRef.current = null;
      }}
    >
      <sphereGeometry args={[Math.max(VERTEX_PICK_RADIUS, vertexRadius), 14, 14]} />
      <meshBasicMaterial visible={false} />
      <mesh renderOrder={renderOrder} raycast={() => null}>
        <sphereGeometry args={[vertexRadius, 14, 14]} />
        <MarkMaterial color={isSelected ? selectedColor : isHovered ? '#f59e0b' : '#ffffff'} />
      </mesh>
    </mesh>
  );
};

const AxisTube: React.FC<{ start: THREE.Vector3; end: THREE.Vector3; color: string }> = ({ start, end, color }) => {
  const curve = useMemo(() => new THREE.LineCurve3(start.clone(), end.clone()), [end, start]);
  return (
    <mesh renderOrder={6}>
      <tubeGeometry args={[curve, 1, 0.8, 6, false]} />
      <meshBasicMaterial color={color} transparent opacity={0.95} depthWrite={false} />
    </mesh>
  );
};

const CircleGuide: React.FC<{
  center: { x: number; y: number; z: number };
  axisDirection: { x: number; y: number; z: number };
  radius: number;
  color: string;
}> = ({ center, axisDirection, radius, color }) => {
  const points = useMemo(() => {
    const axis = new THREE.Vector3(axisDirection.x, axisDirection.y, axisDirection.z).normalize();
    const fallback = Math.abs(axis.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const basisX = new THREE.Vector3().crossVectors(axis, fallback).normalize();
    const basisY = new THREE.Vector3().crossVectors(axis, basisX).normalize();
    const circleRadius = Math.max(radius, 0.0001);
    return Array.from({ length: 97 }, (_, index) => {
      const angle = (index / 96) * Math.PI * 2;
      return new THREE.Vector3(center.x, center.y, center.z)
        .addScaledVector(basisX, Math.cos(angle) * circleRadius)
        .addScaledVector(basisY, Math.sin(angle) * circleRadius);
    });
  }, [axisDirection.x, axisDirection.y, axisDirection.z, center.x, center.y, center.z, radius]);

  return (
    <Line points={points} color={color} lineWidth={GUIDE_WIDTH} transparent opacity={0.8} depthWrite={false} renderOrder={7} raycast={() => null} />
  );
};

const MagnetCandidatePoint: React.FC<{
  position: { x: number; y: number; z: number };
  color: string;
  isHovered?: boolean;
  onHover?: (hovering: boolean) => void;
  onClick?: () => void;
}> = ({ position, color, isHovered = false, onHover, onClick }) => {
  const radius = useContext(MarkStyleContext).vertexRadius * (isHovered ? HOVERED_CANDIDATE_SIZE : CANDIDATE_SIZE);
  return (
  <mesh
    position={[position.x, position.y, position.z]}
    onPointerOver={(event: any) => {
      event.stopPropagation();
      onHover?.(true);
    }}
    onPointerOut={(event: any) => {
      event.stopPropagation();
      onHover?.(false);
    }}
    onClick={(event: any) => {
      event.stopPropagation();
      onClick?.();
    }}
  >
    <sphereGeometry args={[Math.max(CANDIDATE_PICK_RADIUS, radius), 14, 14]} />
    <meshBasicMaterial visible={false} />
    <mesh renderOrder={8} raycast={() => null}>
      <sphereGeometry args={[radius, 14, 14]} />
      <MarkMaterial color={color} />
    </mesh>
  </mesh>
  );
};

const PivotOverlay: React.FC<{
  controlsRef: React.RefObject<any>;
  active: boolean;
}> = ({ controlsRef, active }) => {
  const groupRef = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    const target = controlsRef.current?.target as THREE.Vector3 | undefined;
    if (!target || !groupRef.current) return;
    groupRef.current.position.copy(target);
    groupRef.current.scale.setScalar(getScreenScale(camera, target));
  });

  if (!active) return null;

  return (
    <group ref={groupRef}>
      {PIVOT_AXES.map(({ start, end, color }) => <AxisTube key={color} start={start} end={end} color={color} />)}
    </group>
  );
};
const PIVOT_MOVED = 1e-3;
const PIVOT_AXIS = 80;
const PIVOT_AXES = [
  { direction: new THREE.Vector3(1, 0, 0), color: '#ef4444' },
  { direction: new THREE.Vector3(0, 1, 0), color: '#22c55e' },
  { direction: new THREE.Vector3(0, 0, 1), color: '#3b82f6' }
].map(({ direction, color }) => ({ start: direction.clone().multiplyScalar(-PIVOT_AXIS), end: direction.clone().multiplyScalar(PIVOT_AXIS), color }));

// Draws every frame. While frozen, once per size is enough: the last picture stays on the canvas.
const SceneRenderer: React.FC<{ isFrozenRef: React.RefObject<boolean>; controlsRef: React.RefObject<any> }> = ({ isFrozenRef, controlsRef }) => {
  const drawnWidthRef = useRef(0);
  useFrame(({ gl, scene, camera, size }) => {
    if (isFrozenRef.current && size.width === drawnWidthRef.current) return;
    const target = controlsRef.current?.target as THREE.Vector3 | undefined;
    const near = target ? Math.min(NEAR, camera.position.distanceTo(target) / 20) : NEAR;
    if ((camera as THREE.PerspectiveCamera).near !== near) {
      (camera as THREE.PerspectiveCamera).near = near;
      (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
    }
    gl.render(scene, camera);
    drawnWidthRef.current = size.width;
  }, 1); // a positive priority replaces the automatic drawing
  return null;
};

// A transparent face covers only what is painted before it, so the faces, each with its edges, are then painted from the farthest to the nearest.
const PaintOrder: React.FC<{
  groupRef: React.RefObject<THREE.Group | null>;
  faces: { id: string; corners: THREE.Vector3[] }[] | null; // null without transparent faces
}> = ({ groupRef, faces }) => {
  const lastRef = useRef<{ faces: typeof faces; view: THREE.Matrix4; orders: Map<string, number>; isQuick: boolean }>({ faces: null, view: new THREE.Matrix4(), orders: new Map(), isQuick: false });
  useFrame(({ camera }) => {
    const last = lastRef.current;
    if (!faces && !last.faces) return;
    camera.updateMatrixWorld();
    const hasMoved = !camera.matrixWorldInverse.equals(last.view);
    if (faces !== last.faces || hasMoved || last.isQuick) {
      last.faces = faces;
      last.isQuick = hasMoved && !!faces && faces.length > MAX_FACES_IN_MOTION;
      last.view.copy(camera.matrixWorldInverse);
      last.orders = new Map();
      if (faces) {
        const order = getPaintOrder(faces.map(({ corners }) => corners.map(corner => corner.clone().applyMatrix4(last.view))), last.isQuick);
        order.forEach((index, position) => last.orders.set(faces[index].id, 1 + position / order.length));
      }
    }
    groupRef.current?.children.forEach(({ userData, children }) => {
      if (!userData.faceId || children.length < 2) return;
      const order = last.orders.get(userData.faceId);
      children[0].renderOrder = order ?? FACE_ORDER;
      children[1].renderOrder = order === undefined ? EDGE_ORDER : order + 0.5 / last.orders.size;
    });
  }, 0.5); // after the camera has moved, before the picture is drawn
  return null;
};

// Until the user orbits, the camera shows the net exactly as the 2D canvas does.
// 2D has y pointing down, so the matching side is seen from -z with -y up; from +z the net would be mirrored.
// The 3D model lives in the root face's frame, so the root's 2D rotation has to be put back by the camera.
const PlanViewCamera: React.FC<{
  controlsRef: React.MutableRefObject<any>;
  hasOrbitedRef: React.MutableRefObject<boolean>;
  rootRotation: number;
}> = ({ controlsRef, hasOrbitedRef, rootRotation }) => {
  useFrame(({ camera }) => {
    const target = controlsRef.current?.target as THREE.Vector3 | undefined;
    if (!target || hasOrbitedRef.current) return;
    const position = new THREE.Vector3(target.x, target.y, target.z - camera.position.distanceTo(target));
    const up = new THREE.Vector3(-Math.sin(rootRotation), -Math.cos(rootRotation), 0);
    if (camera.position.distanceToSquared(position) < 1e-6 && camera.up.distanceToSquared(up) < 1e-9) return;
    camera.position.copy(position);
    camera.up.copy(up);
    camera.lookAt(target);
  });
  return null;
};

// The centroid of all faces together, each weighted by its area.
function getSurfaceCentroid(items: ReturnType<typeof compute3DLayout>['items']): THREE.Vector3 | null {
  const sum = new THREE.Vector3();
  let total = 0;
  items.forEach(({ face, matrix }) => {
    if (!face) return;
    const { vertices } = face.def;
    let [area, x, y] = [0, 0, 0];
    vertices.forEach((a, index) => {
      const b = vertices[(index + 1) % vertices.length];
      const cross = a.x * b.y - b.x * a.y;
      area += cross / 2;
      x += (a.x + b.x) * cross / 6;
      y += (a.y + b.y) * cross / 6;
    });
    if (Math.abs(area) < 1e-9) return;
    const center = applyMatrix4({ x: x / area, y: y / area, z: 0 }, matrix);
    sum.addScaledVector(new THREE.Vector3(center.x, center.y, center.z), Math.abs(area));
    total += Math.abs(area);
  });
  return total > 0 ? sum.divideScalar(total) : null;
}

export const Viewer3D: React.FC<Viewer3DProps> = ({ 
  net, rootId, selectedConnIds, selectedFaceIds, onSelectConnection, onSelectHingesOfKind, picksWholeNets, onSelectFace,
  onClearSelection, measureKind, measurePicks, onMeasurePick,
  activeTool, selectedMagnetEdges, selectedMagnetVertices, picksMagnetVertices: picksForMagnet = false, magnetOptions, hingeEdges, blinkingEdges, linkSource, onPickLinkEdge, onCutHinge, onMagnetSelect, onMagnetSelectVertex, onEmptyShortcut, onRequestPivotFace, pivotRequest,
  magnetGuidePreview, selectedMagnetGuideIndex = 0, onSelectMagnetGuideIndex,
  hoveredFaceId, setHoveredFaceId, hoveredEdge, setHoveredEdge,
  backgroundTheme = 'dark', customBackgroundColor, faceColors, fitRequest,
  edgeWidth, edgeMarkRadius, vertexMarkRadius, marksThroughFaces, pivotInCentroid, isFrozenRef
}) => {
  const isMeasuring = activeTool === 'measure';
  const picksMagnetVertices = picksForMagnet || (isMeasuring && measuresVertices(measureKind));
  const containerRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<any>(null);
  const [controls, setControls] = React.useState<any>(null); // they appear only after the first render
  const hasOrbitedRef = useRef(false);
  const followedPivotRef = useRef<{ nonce: number; center: THREE.Vector3 } | null>(null); // the last face that was clicked with the wheel
  const pivotTargetsByRootRef = useRef<Record<string, THREE.Vector3>>({});
  const lastStoredTargetRef = useRef<THREE.Vector3 | null>(null);
  const lastEmptyClickTimeRef = useRef(0);
  const middlePointerStateRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const wasPannedRef = useRef(false); // whether the wheel moved the view when it was last pressed
  const [isPanning, setIsPanning] = React.useState(false);
  const [hoveredMagnetVertex, setHoveredMagnetVertex] = React.useState<{ faceId: string; vertexIndex: number } | null>(null);
  const [hoveredMagnetGuideIndex, setHoveredMagnetGuideIndex] = React.useState<number | null>(null);
  const layout = useMemo(() => compute3DLayout(net, rootId), [net, rootId]);
  const isLinking = activeTool === 'link' || activeTool === 'linkNets';
  const isEmpty = layout.items.length === 0;
  useEffect(() => {
    if (isEmpty) hasOrbitedRef.current = false; // a new net starts in plan view again
  }, [isEmpty]);
  const faceCenters = useMemo(() => Object.fromEntries(
    layout.items
      .filter(item => !!item.face)
      .map(item => {
        const vertices = item.face!.def.vertices.map(vertex => applyMatrix4({ x: vertex.x, y: vertex.y, z: 0 }, item.matrix));
        const center = vertices.reduce((acc, vertex) => ({
          x: acc.x + vertex.x,
          y: acc.y + vertex.y,
          z: acc.z + vertex.z
        }), { x: 0, y: 0, z: 0 });
        return [
          item.face!.id,
          {
            x: center.x / vertices.length,
            y: center.y / vertices.length,
            z: center.z / vertices.length
          }
        ];
      })
  ) as Record<string, { x: number; y: number; z: number }>, [layout.items]);
  const defaultPivotTarget = useMemo(() => {
    const centers = Object.values(faceCenters);
    if (centers.length === 0) {
      return new THREE.Vector3(0, 0, 0);
    }
    const sum = centers.reduce((acc, center) => ({
      x: acc.x + center.x,
      y: acc.y + center.y,
      z: acc.z + center.z
    }), { x: 0, y: 0, z: 0 });
    return new THREE.Vector3(sum.x / centers.length, sum.y / centers.length, sum.z / centers.length);
  }, [faceCenters]);

  const markStyle = useMemo(() => ({ edgeRadius: edgeMarkRadius, vertexRadius: vertexMarkRadius, throughFaces: marksThroughFaces }), [edgeMarkRadius, marksThroughFaces, vertexMarkRadius]);

  // The middle of the whole surface, null when the pivot does not follow it.
  const centroid = useMemo(() => (pivotInCentroid ? getSurfaceCentroid(layout.items) : null), [layout.items, pivotInCentroid]);

  // The body lies in the frame of its root face. When another face of the same body becomes the root, the camera moves along,
  // so that nothing changes on the screen. A pivot that was not chosen by the user goes to the middle of the body again.
  const previousRootRef = useRef<{ rootId: string; matrices: Record<string, Mat4>; middle: THREE.Vector3 } | null>(null);
  useLayoutEffect(() => {
    const previous = previousRootRef.current;
    previousRootRef.current = rootId ? { rootId, matrices: layout.matrices, middle: defaultPivotTarget } : null;
    const controls = controlsRef.current;
    if (!previous || !rootId || !controls || previous.rootId === rootId || !previous.matrices[rootId] || !layout.matrices[rootId]) return;
    const toMatrix = (rows: Mat4) => new THREE.Matrix4().fromArray(rows).transpose();
    const move = toMatrix(layout.matrices[rootId]).multiply(toMatrix(previous.matrices[rootId]).invert());
    const camera = controls.object as THREE.PerspectiveCamera;
    const isPivotChosen = controls.target.distanceTo(previous.middle) > PIVOT_MOVED;
    camera.position.applyMatrix4(move);
    camera.up.transformDirection(move);
    controls.target.applyMatrix4(move);
    if (!isPivotChosen) {
      camera.position.add(defaultPivotTarget).sub(controls.target);
      controls.target.copy(defaultPivotTarget);
    }
    camera.lookAt(controls.target);
    pivotTargetsByRootRef.current[rootId] = controls.target.clone();
    if (followedPivotRef.current) followedPivotRef.current.center.applyMatrix4(move);
  }, [defaultPivotTarget, layout.matrices, rootId]);

  useEffect(() => {
    if (!controlsRef.current || !rootId) return;
    const savedTarget = centroid || pivotTargetsByRootRef.current[rootId] || defaultPivotTarget;
    // Moving the camera along keeps the direction of view, so the body only shifts to the middle.
    if (centroid) controlsRef.current.object.position.add(centroid.clone().sub(controlsRef.current.target));
    controlsRef.current.target.copy(savedTarget);
    if (controlsRef.current.target0?.copy) {
      controlsRef.current.target0.copy(savedTarget);
    }
    controlsRef.current.update?.();
    lastStoredTargetRef.current = savedTarget.clone();
    pivotTargetsByRootRef.current[rootId] = savedTarget.clone();
  }, [centroid, controls, defaultPivotTarget, rootId]);

  useEffect(() => {
    if (!pivotRequest || pivotRequest.faceId === '' || !controlsRef.current) return;
    const center = faceCenters[pivotRequest.faceId];
    if (!center) return;
    const followed = followedPivotRef.current;
    // While the net is being folded the pivot stays in its face, but not after the user moved it away.
    if (followed?.nonce === pivotRequest.nonce && (pivotInCentroid || followed.center.distanceTo(controlsRef.current.target) > PIVOT_MOVED)) return;
    followedPivotRef.current = { nonce: pivotRequest.nonce, center: new THREE.Vector3(center.x, center.y, center.z) };
    controlsRef.current.target.set(center.x, center.y, center.z);
    if (controlsRef.current.target0?.copy) {
      controlsRef.current.target0.copy(controlsRef.current.target);
    }
    controlsRef.current.update?.();
    if (rootId) {
      pivotTargetsByRootRef.current[rootId] = controlsRef.current.target.clone();
      lastStoredTargetRef.current = controlsRef.current.target.clone();
    }
  }, [faceCenters, pivotInCentroid, pivotRequest, rootId]);

  // The camera distance from which everything around the pivot is visible.
  const getFitDistance = (controls: any) => {
    const target = controls.target as THREE.Vector3;
    let radius = 0;
    layout.items.forEach(item => item.face?.def.vertices.forEach(vertex => {
      const { x, y, z } = applyMatrix4({ x: vertex.x, y: vertex.y, z: 0 }, item.matrix);
      radius = Math.max(radius, Math.hypot(x - target.x, y - target.y, z - target.z));
    }));
    const aspect = Math.min(1, controls.object.aspect || 1);
    return 1.05 * radius / Math.sin(Math.atan(aspect * Math.tan(FIELD_OF_VIEW * Math.PI / 360)));
  };
  const setCameraDistance = (controls: any, distance: number) => {
    const target = controls.target as THREE.Vector3;
    const offset = (controls.object.position as THREE.Vector3).clone().sub(target);
    controls.object.position.copy(target).addScaledVector(offset.normalize(), distance);
    controls.update?.();
  };

  useEffect(() => {
    if (fitRequest && controls) setCameraDistance(controls, getFitDistance(controls));
  }, [fitRequest?.nonce, controls]);

  const patchedControlsRef = useRef<any>(null);
  const restoreControlsRef = useRef<(() => void) | null>(null);

  const patchControls = useCallback((controls: any) => {
    if (!controls || patchedControlsRef.current === controls) return;

    restoreControlsRef.current?.();

    const originalOnMouseDown = controls.onMouseDown.bind(controls);
    controls.onMouseDown = (event: PointerEvent) => {
      if (event.button === 2) {
        event.preventDefault();
        return;
      }

      if (event.button === 1) {
        if (!controls.domElement || controls.enabled === false) return;
        if (controls._state !== controls.STATE.NONE) return;

        controls._state = controls.STATE.PAN;
        controls._panStart.copy(controls.getMouseOnScreen(event.pageX, event.pageY));
        controls._panEnd.copy(controls._panStart);
        controls.domElement.ownerDocument.addEventListener('pointermove', controls.onPointerMove);
        controls.domElement.ownerDocument.addEventListener('pointerup', controls.onPointerUp);
        controls.dispatchEvent(controls.startEvent);
        return;
      }

      originalOnMouseDown(event);
    };

    const markOrbited = () => {
      if (controls._state === controls.STATE.ROTATE || controls._state === controls.STATE.TOUCH_ROTATE) {
        hasOrbitedRef.current = true;
      }
    };
    controls.addEventListener('change', markOrbited);

    restoreControlsRef.current = () => {
      controls.removeEventListener('change', markOrbited);
      controls.onMouseDown = originalOnMouseDown;
      if (patchedControlsRef.current === controls) {
        patchedControlsRef.current = null;
      }
    };
    patchedControlsRef.current = controls;
  }, []);

  const attachControls = useCallback((instance: any) => {
    controlsRef.current = instance;
    if (instance) {
      patchControls(instance);
      setControls(instance);
    } else {
      restoreControlsRef.current?.();
    }
  }, [patchControls]);

  useEffect(() => () => restoreControlsRef.current?.(), []);

  useEffect(() => {
    if (!controls) return; // it is there only after the view has opened

    const handleChange = () => {
      if (!rootId || !controls.target) return;
      const nextTarget = (controls.target as THREE.Vector3).clone();
      if (lastStoredTargetRef.current && lastStoredTargetRef.current.distanceToSquared(nextTarget) < 1e-8) {
        return;
      }
      pivotTargetsByRootRef.current[rootId] = nextTarget;
      lastStoredTargetRef.current = nextTarget;
    };

    controls.addEventListener('change', handleChange);
    return () => {
      controls.removeEventListener('change', handleChange);
    };
  }, [controls, rootId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const preventAuxMouseDefaults = (event: MouseEvent) => {
      if (event.button === 1 || event.button === 2) {
        event.preventDefault();
      }
    };

    const preventContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 1) return;
      middlePointerStateRef.current = {
        x: event.clientX,
        y: event.clientY,
        moved: false
      };
      setIsPanning(false);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const pointerState = middlePointerStateRef.current;
      if (!pointerState) return;
      const dx = event.clientX - pointerState.x;
      const dy = event.clientY - pointerState.y;
      if (dx * dx + dy * dy > 9) {
        pointerState.moved = true;
        setIsPanning(true);
      }
    };

    const handlePointerUp = () => {
      if (middlePointerStateRef.current) wasPannedRef.current = middlePointerStateRef.current.moved;
      middlePointerStateRef.current = null;
      setIsPanning(false);
    };

    container.addEventListener('pointerdown', preventAuxMouseDefaults, true);
    container.addEventListener('pointerup', preventAuxMouseDefaults, true);
    container.addEventListener('pointerdown', handlePointerDown, true);
    container.addEventListener('pointermove', handlePointerMove, true);
    container.addEventListener('pointerup', handlePointerUp, true);
    container.addEventListener('mousedown', preventAuxMouseDefaults, true);
    container.addEventListener('mouseup', preventAuxMouseDefaults, true);
    container.addEventListener('auxclick', preventAuxMouseDefaults, true);
    container.addEventListener('contextmenu', preventContextMenu, true);

    return () => {
      container.removeEventListener('pointerdown', preventAuxMouseDefaults, true);
      container.removeEventListener('pointerup', preventAuxMouseDefaults, true);
      container.removeEventListener('pointerdown', handlePointerDown, true);
      container.removeEventListener('pointermove', handlePointerMove, true);
      container.removeEventListener('pointerup', handlePointerUp, true);
      container.removeEventListener('mousedown', preventAuxMouseDefaults, true);
      container.removeEventListener('mouseup', preventAuxMouseDefaults, true);
      container.removeEventListener('auxclick', preventAuxMouseDefaults, true);
      container.removeEventListener('contextmenu', preventContextMenu, true);
    };
  }, []);

  const interactiveEdges = useMemo(() => {
     const edges: { id: string, faceId: string, edgeIdx: number, start: {x:number,y:number,z:number}, end: {x:number,y:number,z:number}, isConnection: boolean, connId?: string }[] = [];
     const { matrices } = layout;
     const processedConnIds = new Set<string>();

     // Helper to avoid duplicate edges (A->B vs B->A)
     // We only add edge if it hasn't been added via a connection
     

     // Iterate all faces in layout
     layout.items.forEach(item => {
         if (!item.face) return;
         const f = item.face;
         const mat = item.matrix;
         
         f.def.vertices.forEach((v, i) => {
             const nextV = f.def.vertices[(i + 1) % f.def.vertices.length];
             const start = applyMatrix4({x: v.x, y: v.y, z: 0}, mat);
             const end = applyMatrix4({x: nextV.x, y: nextV.y, z: 0}, mat);
             
             const key = `${f.id}:${i}`;
             const connId = getConnectionForFaceEdge(net, f.id, i)?.id;
             
             if (connId) {
                 if (!processedConnIds.has(connId)) {
                     processedConnIds.add(connId);
                     edges.push({
                         id: connId, // Use connection ID for shared edges
                         faceId: f.id,
                         edgeIdx: i,
                         start, end,
                         isConnection: true,
                         connId: connId
                     });
                 }
             } else {
                 // Boundary edge
                 edges.push({
                     id: key,
                     faceId: f.id,
                     edgeIdx: i,
                     start, end,
                     isConnection: false
                 });
             }
         });
     });

     return edges;
  }, [net, layout]);

  const [optionSegments, hingeSegments, blinkingSegments] = useMemo(() => [magnetOptions, hingeEdges, blinkingEdges?.edges].map(edges => edges?.flatMap(({ faceId, edgeIndex }): Segment[] => {
    const matrix = layout.matrices[faceId];
    const vertices = net.faces[faceId]?.def.vertices;
    if (!matrix || !vertices) return [];
    // In 3D the two sides of a hinge are one edge.
    const conn = getConnectionForFaceEdge(net, faceId, edgeIndex);
    if (conn && conn.faceAId !== faceId) return [];
    const [p, q] = [vertices[edgeIndex], vertices[(edgeIndex + 1) % vertices.length]];
    return [[applyMatrix4({ ...p, z: 0 }, matrix), applyMatrix4({ ...q, z: 0 }, matrix)]];
  })), [blinkingEdges, hingeEdges, layout, magnetOptions, net]);

  const magnetMarks = useMemo(() => {
    const marks = new Map<string, string>();
    selectedMagnetEdges?.forEach(({ faceId, edgeIndex, color = '#0ea5e9' }) => {
      // A hinge is drawn once for both of its faces.
      const key = getConnectionForFaceEdge(net, faceId, edgeIndex)?.id ?? `${faceId}:${edgeIndex}`;
      if (!marks.has(key)) marks.set(key, color);
    });
    return marks;
  }, [net, selectedMagnetEdges]);

  const getEdgeMark = (id: string, faceId: string, edgeIdx: number, isConn: boolean): string | undefined => {
      if (isLinking) return linkSource?.faceId === faceId && linkSource.edgeIndex === edgeIdx ? '#9333ea' : undefined;
      if (activeTool === 'magnet') return magnetMarks.get(id);
      if (isMeasuring) return undefined; // the blinking lines mark them
      return isConn && selectedConnIds.has(id) ? '#dc2626' : undefined;
  };

  const isEdgeHovered = (faceId: string, edgeIdx: number, isConn: boolean) => {
      if (picksMagnetVertices || hoveredMagnetVertex || (isMeasuring && measureKind !== 'edgeAngle')) return false;
      // Hover logic matches by faceId/edgeIdx. 
      // If it's a shared edge, hover on *either* side should highlight it.
      if (!hoveredEdge) return false;
      
      if (isConn) {
          const conn = getConnectionForFaceEdge(net, faceId, edgeIdx);
          if (conn) {
              return (hoveredEdge.faceId === conn.faceAId && hoveredEdge.edgeIndex === conn.edgeAIndex) ||
                     (hoveredEdge.faceId === conn.faceBId && hoveredEdge.edgeIndex === conn.edgeBIndex);
          }
      }
      return hoveredEdge.faceId === faceId && hoveredEdge.edgeIndex === edgeIdx;
  };

  const magnetVertexEntries = useMemo(() => {
    if (!picksMagnetVertices) return [];
    return layout.items.flatMap(item => {
      if (!item.face) return [];
      return item.face.def.vertices.map((_, vertexIndex) => {
        const selected = selectedMagnetVertices?.find(vertex => vertex.faceId === item.face!.id && vertex.vertexIndex === vertexIndex);
        const isSelected = !!selected;
        const isHovered = hoveredMagnetVertex?.faceId === item.face!.id && hoveredMagnetVertex.vertexIndex === vertexIndex;
        return {
          key: `${item.face!.id}:vertex:${vertexIndex}`,
          faceId: item.face!.id,
          vertexIndex,
          position: applyMatrix4({ x: item.face!.def.vertices[vertexIndex].x, y: item.face!.def.vertices[vertexIndex].y, z: 0 }, item.matrix),
          isSelected,
          selectedColor: selected?.color,
          isHovered
        };
      });
    }).sort((firstVertex, secondVertex) => {
      const firstPriority = firstVertex.isSelected ? 2 : firstVertex.isHovered ? 1 : 0;
      const secondPriority = secondVertex.isSelected ? 2 : secondVertex.isHovered ? 1 : 0;
      return firstPriority - secondPriority;
    });
  }, [hoveredMagnetVertex, layout.items, selectedMagnetVertices, picksMagnetVertices]);
  const measureLines = useMemo(() => (isMeasuring ? getMeasureLines(net, measureKind, measurePicks, faceId => {
    const matrix = layout.matrices[faceId];
    return matrix ? placeInBody(matrix) : null;
  }, getSurfaceCentroid(layout.items) ?? undefined) : null), [isMeasuring, layout, measureKind, measurePicks, net]);
  const backgroundColor = backgroundTheme === 'custom'
    ? (customBackgroundColor || '#000000')
    : backgroundTheme === 'dark'
      ? '#000000'
      : '#e5e7eb';

  useEffect(() => {
    if (!picksMagnetVertices) {
      setHoveredMagnetVertex(null);
    }
  }, [picksMagnetVertices]);

  useEffect(() => {
    if (activeTool !== 'magnet') {
      setHoveredMagnetGuideIndex(null);
    }
  }, [activeTool]);

  const latestHandlers = {
    hoverFace: (faceId: string | null) => setHoveredFaceId?.(faceId),
    selectFace: onSelectFace,
    pivotFace: (faceId: string) => {
      // A face does not notice every drag: the mouse may have left it before the first move.
      if (!wasPannedRef.current) onRequestPivotFace?.(faceId);
    },
    hoverEdge: (edge: { faceId: string; edgeIndex: number } | null) => {
      if (edge && activeTool === 'scissors' && !getConnectionForFaceEdge(net, edge.faceId, edge.edgeIndex)) return;
      if (!picksMagnetVertices && !picksWholeNets && !(isMeasuring && measureKind === 'faceAngle')) setHoveredEdge?.(edge);
    },
    clickEdge: (faceId: string, edgeIndex: number, connId: string | undefined, event: any) => {
      if (picksMagnetVertices || picksWholeNets || (isMeasuring && measureKind === 'faceAngle')) return; // the face behind the edge gets the click
      event.stopPropagation();
      const isDoubleWithCtrl = event.nativeEvent.detail === 2 && (event.nativeEvent.ctrlKey || event.nativeEvent.metaKey);
      if (activeTool === 'magnet' && onMagnetSelect) {
        onMagnetSelect(faceId, edgeIndex, isDoubleWithCtrl);
      } else if (activeTool === 'scissors') {
        if (connId) onCutHinge(connId);
      } else if (isLinking) {
        onPickLinkEdge?.({ faceId, edgeIndex });
      } else if (isMeasuring) {
        onMeasurePick({ faceId, edgeIndex });
      } else if (activeTool === 'select' && connId) {
        if (isDoubleWithCtrl) onSelectHingesOfKind(connId);
        else onSelectConnection(connId, event.nativeEvent.ctrlKey || event.nativeEvent.shiftKey);
      }
    }
  };
  const latestHandlersRef = useRef(latestHandlers);
  latestHandlersRef.current = latestHandlers;
  // The meshes keep these for good, so new handlers alone do not redraw them.
  const handlers = useMemo<typeof latestHandlers>(() => ({
    hoverFace: faceId => latestHandlersRef.current.hoverFace(faceId),
    selectFace: (faceId, multi) => latestHandlersRef.current.selectFace(faceId, multi),
    pivotFace: faceId => latestHandlersRef.current.pivotFace(faceId),
    hoverEdge: edge => latestHandlersRef.current.hoverEdge(edge),
    clickEdge: (faceId, edgeIndex, connId, event) => latestHandlersRef.current.clickEdge(faceId, edgeIndex, connId, event)
  }), []);

  const facesGroupRef = useRef<THREE.Group>(null);
  const sortedFaces = useMemo(() => {
    const items = layout.items.flatMap(({ face, matrix }) => (face ? [{ face, matrix }] : []));
    const colors = new Set(items.map(({ face }) => faceColors?.get(face.id) ?? face.def.color));
    if (![...colors].some(color => normalizeFaceColor(color).transparent)) return null;
    return items.map(({ face, matrix }) => ({
      id: face.id,
      corners: face.def.vertices.map(vertex => {
        const { x, y, z } = applyMatrix4({ ...vertex, z: 0 }, matrix);
        return new THREE.Vector3(x, y, z);
      })
    }));
  }, [faceColors, layout.items]);

  const handleEmptyPointerMissed = (event: any) => {
    if (event?.button !== 0) return;
    const now = performance.now();
    if (now - lastEmptyClickTimeRef.current <= 320) {
      lastEmptyClickTimeRef.current = 0;
      const shortcut = shortcutFromMouseEvent(event.nativeEvent || event, 2);
      if (shortcut) {
        onEmptyShortcut?.(shortcut);
      }
      return;
    }
    lastEmptyClickTimeRef.current = now;
    const shortcut = shortcutFromMouseEvent(event.nativeEvent || event, 1);
    if (shortcut) {
      onEmptyShortcut?.(shortcut);
    }
    onClearSelection?.();
  };

  return (
    <div ref={containerRef} className="relative flex h-full flex-1 justify-center overflow-hidden" style={{ backgroundColor }} onContextMenu={e => e.preventDefault()}>
      {/* A new size is slow for the canvas. While the line between 2D and 3D is dragged, --view3d-width keeps it as wide as it can get
          and the pane shows its middle. The height sets the scale, so the picture is the same. */}
      <Canvas
        shadows
        resize={{ debounce: 0 }}
        className="shrink-0 [&>div]:flex [&>div]:justify-center [&_canvas]:shrink-0"
        style={{ width: 'var(--view3d-width, 100%)' }}
        camera={{ position: [0, 0, -START_DISTANCE], up: [0, -1, 0], fov: FIELD_OF_VIEW, near: NEAR, far: 200000 }}
        onPointerMissed={handleEmptyPointerMissed}
      >
        <color attach="background" args={[backgroundColor]} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[100, -200, -100]} intensity={0.8} />
        <directionalLight position={[-100, 200, 100]} intensity={0.5} />
        <pointLight position={[200, -200, -200]} intensity={1} />
        <pointLight position={[-200, 200, -100]} intensity={0.5} />
        <TrackballControls
          ref={attachControls}
          makeDefault
          staticMoving
          rotateSpeed={4}
          zoomSpeed={1.3}
          panSpeed={1.1}
        />
        <SceneRenderer controlsRef={controlsRef} isFrozenRef={isFrozenRef} />
        <PlanViewCamera
          controlsRef={controlsRef}
          hasOrbitedRef={hasOrbitedRef}
          rootRotation={(rootId && net.faces[rootId]?.transform.rotation) || 0}
        />
        <PaintOrder groupRef={facesGroupRef} faces={sortedFaces} />
        <PivotOverlay controlsRef={controlsRef} active={isPanning} />
        <MarkStyleContext.Provider value={markStyle}>
        <group ref={facesGroupRef}>
            {layout.items.map(item => {
               if (!item.face) return null;
               return (
                 <FaceMesh 
                   key={item.face.id} 
                   face={item.face} 
                    color={faceColors?.get(item.face.id) ?? item.face.def.color}
                    worldMatrix={item.matrix} 
                    isSelected={selectedFaceIds.has(item.face.id)}
                   isDimmed={isPanning}
                   isHovered={hoveredFaceId === item.face.id}
                   edgeWidth={edgeWidth}
                   onHover={handlers.hoverFace}
                   onSelect={handlers.selectFace}
                   onMiddleClick={handlers.pivotFace}
                 />
               );
            })}
            {interactiveEdges.map(e => {
              const mark = getEdgeMark(e.id, e.faceId, e.edgeIdx, e.isConnection);
              return (
              <EdgeMesh 
                key={e.id} 
                start={e.start} 
                end={e.end} 
                faceId={e.faceId}
                edgeIndex={e.edgeIdx}
                connId={e.connId}
                isSelected={mark !== undefined}
                isHovered={isEdgeHovered(e.faceId, e.edgeIdx, e.isConnection)}
                interactive={!picksMagnetVertices && !(isMeasuring && measureKind === 'faceAngle')}
                onHover={handlers.hoverEdge}
                onClick={handlers.clickEdge}
                selectedColor={mark}
              />
              );
            })}
            {!!optionSegments?.length && <EdgeMarks edges={optionSegments} color="#ffffff" thickness={EDGE_OPTION_THICKNESS} />}
            {!!hingeSegments?.length && <EdgeMarks edges={hingeSegments} color={HINGE_COLOR} />}
            {!!blinkingSegments?.length && <EdgeMarks edges={blinkingSegments} color={blinkingEdges!.color} blinks />}
            <ScreenSized>
            {picksMagnetVertices && magnetVertexEntries.map(vertex => (
              <VertexMesh
                key={vertex.key}
                position={vertex.position}
                isSelected={vertex.isSelected}
                selectedColor={vertex.selectedColor}
                isHovered={vertex.isHovered}
                renderOrder={vertex.isSelected ? 7 : vertex.isHovered ? 6 : 5}
                onHover={hovering => {
                  setHoveredMagnetVertex(hovering ? { faceId: vertex.faceId, vertexIndex: vertex.vertexIndex } : null);
                  if (hovering) {
                    setHoveredEdge?.(null);
                  }
                }}
                onClick={() => onMagnetSelectVertex?.(vertex.faceId, vertex.vertexIndex)}
              />
            ))}
            </ScreenSized>
            {measureLines?.map((line, index) => <MeasureLine key={index} line={line} isDistance={measureKind === 'distance'} color={measureKind === 'edgeAngle' ? measurePicks[index]?.color : undefined} />)}
            {activeTool === 'magnet' && magnetGuidePreview?.circles.map((circle, index) => (
              <CircleGuide
                key={`magnet-circle-${index}`}
                center={circle.center}
                axisDirection={circle.axisDirection}
                radius={circle.radius}
                color={circle.isValid ? '#22c55e' : '#ef4444'}
              />
            ))}
            {activeTool === 'magnet' && magnetGuidePreview?.candidates.map((candidate, candidateIndex) => (
              <ScreenSized key={`magnet-candidate-${candidateIndex}`}>
                {candidate.points.map((point, pointIndex) => (
                  <MagnetCandidatePoint
                    key={`magnet-point-${candidateIndex}-${pointIndex}`}
                    position={point}
                    color={
                      candidateIndex === selectedMagnetGuideIndex
                        ? (hoveredMagnetGuideIndex === candidateIndex ? '#16a34a' : '#22c55e')
                        : (hoveredMagnetGuideIndex === candidateIndex ? '#f59e0b' : '#ef4444')
                    }
                    isHovered={hoveredMagnetGuideIndex === candidateIndex}
                    onHover={hovering => setHoveredMagnetGuideIndex(hovering ? candidateIndex : null)}
                    onClick={candidateIndex === selectedMagnetGuideIndex ? undefined : () => onSelectMagnetGuideIndex?.(candidateIndex)}
                  />
                ))}
              </ScreenSized>
            ))}
        </group>
        </MarkStyleContext.Provider>
      </Canvas>
    </div>
  );
};
