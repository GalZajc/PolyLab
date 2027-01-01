import React, { useEffect, useRef, useState } from 'react';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Point3D, PolyNet } from '../types';
import { cross3, dot3, getShapeDefinition, normalize3, sub3 } from '../utils/math';
import { getSolid, SolidName } from '../utils/tutorialSolids';

// ---- Parameters ----
const START_VIEW = { turn: 0.42, tilt: 0.38 }; // radians around the vertical axis and towards the viewer
const OWN_VIEWS: Partial<Record<SolidName, typeof START_VIEW>> = {
  starPyramid: { turn: 0.42, tilt: 1.05 },
  corner: { turn: 0.42, tilt: 0.9 },
  pentagonAndHeptagon: { turn: -0.6, tilt: 0.38 },
  pacman: { turn: -0.6, tilt: 0.12 },
  twoHexagons: { turn: -0.6, tilt: 0.38 }
};
const DRAG_SPEED = 0.012; // radians per pixel
const LIGHT = normalize3({ x: -0.5, y: 0.8, z: 1 });
const SHADOW = 0.4;
const MARGIN = 1.05;
const SHARPNESS = 3; // drawn pixels per pixel on the screen
const LINE_COLOR = [30, 41, 59];
const LINE_WIDTH = 3; // in drawn pixels

const getColor = (sides: number, own?: string) => {
  const color = own ?? getShapeDefinition(`ngon-${sides}`).color;
  return [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));
};

/** To the right, up and towards the viewer. */
const createView = ({ turn, tilt }: typeof START_VIEW) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(
  new Vector3(Math.cos(turn), -Math.sin(turn) * Math.sin(tilt), Math.sin(turn) * Math.cos(tilt)),
  new Vector3(Math.sin(turn), Math.cos(turn) * Math.sin(tilt), -Math.cos(turn) * Math.cos(tilt)),
  new Vector3(0, Math.cos(tilt), Math.sin(tilt))
));
const rotate = ({ x, y, z }: Point3D, view: Quaternion): Point3D => new Vector3(x, y, z).applyQuaternion(view);

/** Every pixel shows the nearest face, and a line runs where the nearest face changes. So it also suits open and self-crossing bodies. */
function drawSolid(canvas: HTMLCanvasElement, solid: SolidName, view: Quaternion) {
  const context = canvas.getContext('2d')!;
  const size = canvas.width;
  const { vertices, faces, colors: ownColors } = getSolid(solid);
  const reach = MARGIN * Math.max(...vertices.map(p => Math.hypot(p.x, p.y, p.z)));
  const points = vertices.map(p => {
    const { x, y, z } = rotate(p, view);
    return { x: (x / reach + 1) * size / 2, y: (1 - y / reach) * size / 2, z };
  });
  const depth = new Float32Array(size * size).fill(-Infinity);
  const owner = new Int16Array(size * size).fill(-1);
  const colors = faces.map((face, index) => {
    const corners = face.map(corner => points[corner]);
    for (let k = 2; k < corners.length; k += 1) {
      const [a, b, c] = [corners[0], corners[k - 1], corners[k]];
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(area) < 1e-6) continue;
      for (let y = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))); y <= Math.min(size - 1, Math.max(a.y, b.y, c.y)); y += 1) {
        for (let x = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))); x <= Math.min(size - 1, Math.max(a.x, b.x, c.x)); x += 1) {
          const v = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / area;
          const w = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
          if (v < 0 || w < 0 || v + w > 1) continue;
          const z = a.z + v * (b.z - a.z) + w * (c.z - a.z);
          if (z <= depth[y * size + x]) continue;
          depth[y * size + x] = z;
          owner[y * size + x] = index;
        }
      }
    }
    const [p, q, r] = face.map(corner => rotate(vertices[corner], view));
    const normal = normalize3(cross3(sub3(q, p), sub3(r, q)));
    const light = 1 - SHADOW * (1 - Math.max(0, dot3(normal, LIGHT) * Math.sign(normal.z || 1)));
    return getColor(face.length, ownColors?.[index]).map(value => value * light);
  });
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const at = y * size + x;
      let isLine = false;
      for (let step = 1; step < LINE_WIDTH && !isLine; step += 1) {
        isLine = (x + step < size && owner[at + step] !== owner[at]) || (y + step < size && owner[at + step * size] !== owner[at]);
      }
      if (owner[at] < 0 && !isLine) continue;
      const color = isLine ? LINE_COLOR : colors[owner[at]];
      image.data.set([color[0], color[1], color[2], 255], 4 * at);
    }
  }
  context.putImageData(image, 0, 0);
}

/** A solid that is turned by dragging, like the 3D view: always around the axis across the movement of the mouse. */
export const SolidPicture: React.FC<{ solid: SolidName; size: number; title: string }> = ({ solid, size, title }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState(() => createView(OWN_VIEWS[solid] ?? START_VIEW));
  useEffect(() => setView(createView(OWN_VIEWS[solid] ?? START_VIEW)), [solid]);
  useEffect(() => drawSolid(canvasRef.current!, solid, view), [solid, size, view]);
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={title}
      title={title}
      width={size * SHARPNESS}
      height={size * SHARPNESS}
      className="cursor-grab touch-none active:cursor-grabbing"
      style={{ width: size, height: size }}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { movementX, movementY } = event;
        const length = Math.hypot(movementX, movementY);
        if (length === 0) return;
        const step = new Quaternion().setFromAxisAngle(new Vector3(movementY / length, movementX / length, 0), DRAG_SPEED * length);
        setView(before => step.multiply(before).normalize());
      }}
    />
  );
};

/** A flat net as it lies on the canvas. */
export const NetPicture: React.FC<{ net: PolyNet; size: number }> = ({ net, size }) => {
  const outlines = Object.values(net.faces).map(({ id, def, transform: { x, y, rotation } }) => ({
    id,
    color: def.color,
    points: def.vertices.map(p => [x + Math.cos(rotation) * p.x - Math.sin(rotation) * p.y, y + Math.sin(rotation) * p.x + Math.cos(rotation) * p.y])
  }));
  const range = (axis: 0 | 1) => {
    const values = outlines.flatMap(({ points }) => points.map(p => p[axis]));
    return [Math.min(...values), Math.max(...values)];
  };
  const [[left, right], [top, bottom]] = [range(0), range(1)];
  const width = Math.max(right - left, bottom - top) / size; // of one pixel
  return (
    <svg width={size} height={size} viewBox={[left - width, top - width, right - left + 2 * width, bottom - top + 2 * width].join(' ')} strokeLinejoin="round" aria-hidden>
      {outlines.map(({ id, color, points }) => <polygon key={id} points={points.map(p => p.join()).join(' ')} fill={color} stroke="#1e293b" strokeWidth={width} />)}
    </svg>
  );
};
