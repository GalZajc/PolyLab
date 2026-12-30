import React, { useMemo } from 'react';
import { Point3D } from '../types';
import { cross3, dot3, getShapeDefinition, normalize3, sub3 } from '../utils/math';
import { getSolid, SolidName } from '../utils/tutorialSolids';

// ---- Parameters ----
const TURN = 0.42; // radians around the vertical axis
const TILT = 0.38; // and towards the viewer
const LIGHT = normalize3({ x: -0.5, y: 0.8, z: 1 });
const MARGIN = 0.05;

const turn = ({ x, y, z }: Point3D): Point3D => {
  const [side, depth] = [x * Math.cos(TURN) - y * Math.sin(TURN), x * Math.sin(TURN) + y * Math.cos(TURN)];
  return { x: side, y: z * Math.cos(TILT) - depth * Math.sin(TILT), z: z * Math.sin(TILT) + depth * Math.cos(TILT) };
};

const getColor = (sides: number) => getShapeDefinition(sides === 3 ? 'triangle' : sides === 4 ? 'square' : `ngon-${sides}`).color;

/** A convex solid seen from slightly above. Edges at the back are dashed. */
export const SolidPicture: React.FC<{ solid: SolidName; className?: string }> = ({ solid, className }) => {
  const { faces, box } = useMemo(() => {
    const { vertices, faces } = getSolid(solid);
    const turned = vertices.map(turn);
    const reach = MARGIN + Math.max(...turned.flatMap(p => [Math.abs(p.x), Math.abs(p.y)]));
    return {
      box: [-reach, -reach, 2 * reach, 2 * reach].join(' '),
      faces: faces.map(face => {
        const corners = face.map(index => turned[index]);
        const normal = normalize3(cross3(sub3(corners[1], corners[0]), sub3(corners[2], corners[1])));
        return {
          points: corners.map(p => `${p.x},${-p.y}`).join(' '),
          color: getColor(face.length),
          isFront: normal.z > 1e-6,
          shade: 0.35 * (1 - Math.max(0, dot3(normal, LIGHT)))
        };
      })
    };
  }, [solid]);

  return (
    <svg viewBox={box} className={className} strokeLinejoin="round" aria-hidden>
      {faces.filter(face => face.isFront).map(face => (
        <g key={face.points}>
          <polygon points={face.points} fill={face.color} />
          <polygon points={face.points} fill="black" fillOpacity={face.shade} stroke="#1e293b" strokeWidth={0.02} />
        </g>
      ))}
      {faces.filter(face => !face.isFront).map(face => (
        <polygon key={face.points} points={face.points} fill="none" stroke="#1e293b" strokeOpacity={0.35} strokeWidth={0.012} strokeDasharray="0.05 0.04" />
      ))}
    </svg>
  );
};
