'use client';

import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

export interface TwinPothole {
  x: number; y: number; along: number; reports: number; report_ids: number[]; confirmations: number; title: string; category: string;
  status: string; priority: number; depth_cm: number; width_m: number; measured: boolean; snapped_m: number;
  nearest_landmark: { name: string; kind: string; distance_m: number } | null;
}
export interface TwinData {
  road: { id: number; name: string; road_code: string; width_m: number; length_m: number; lane_count: number | null; surface_type: string | null; status: string; authority: string | null };
  geometry_source: string;
  window: { start_m: number; end_m: number; length_m: number };
  centre_line: [number, number][];
  potholes: TwinPothole[];
  bumps: { x: number; y: number; hits: number; rides: number; confirmed: boolean }[];
  buildings: { id: string; name: string | null; kind: string; height: number; height_known: boolean; footprint: [number, number][] }[];
  landmarks: { id: string; name: string; kind: string; x: number; y: number; along: number }[];
  duplicate_radius_m: number;
  resurface_stretches: { start_m: number; end_m: number; potholes: number; reports: number; road_start_m: number; road_end_m: number }[];
  resurface_rule: { window_m: number; min_potholes: number };
  reports_in_window: number;
  unplaced_report_ids: number[];
  landmarks_available: boolean;
  missing_tiles: number[];
  attribution: string;
}

// Local metres (x east, y north) → three.js (x, up, -north).
const v3 = (x: number, y: number, up = 0) => new THREE.Vector3(x, up, -y);

/** Road surface as a ribbon either side of the centre line. */
function RoadSurface({ line, width }: { line: [number, number][]; width: number }) {
  const { geometry, edges } = useMemo(() => {
    const half = width / 2;
    const left: THREE.Vector3[] = [];
    const right: THREE.Vector3[] = [];
    line.forEach(([x, y], i) => {
      const [px, py] = line[Math.max(0, i - 1)];
      const [nx, ny] = line[Math.min(line.length - 1, i + 1)];
      const dx = nx - px, dy = ny - py;
      const len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * half, oy = (dx / len) * half;
      left.push(v3(x + ox, y + oy, 0.02));
      right.push(v3(x - ox, y - oy, 0.02));
    });
    const positions: number[] = [];
    for (let i = 0; i < line.length - 1; i++) {
      const a = left[i], b = right[i], c = left[i + 1], d = right[i + 1];
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, b.x, b.y, b.z, d.x, d.y, d.z, c.x, c.y, c.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    return { geometry: g, edges: [left, right] };
  }, [line, width]);

  return (
    <group>
      <mesh geometry={geometry} receiveShadow>
        <meshStandardMaterial color="#2b2f36" roughness={0.95} side={THREE.DoubleSide} />
      </mesh>
      {edges.map((edge, i) => <Line key={i} points={edge.map(p => [p.x, 0.05, p.z] as [number, number, number])} color="#e5e7eb" lineWidth={1.5} />)}
      <Line points={line.map(([x, y]) => [x, 0.05, -y] as [number, number, number])} color="#facc15" lineWidth={1.5} dashed dashSize={3} gapSize={3} />
    </group>
  );
}

/** Part of a polyline between two distances along it (metres). */
function slicePolyline(line: [number, number][], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const seg = Math.hypot(bx - ax, by - ay) || 1e-6;
    const lerp = (d: number): [number, number] => { const t = (d - walked) / seg; return [ax + t * (bx - ax), ay + t * (by - ay)]; };
    if (walked + seg >= from && walked <= to) {
      if (out.length === 0) out.push(lerp(Math.max(from, walked)));
      out.push(lerp(Math.min(to, walked + seg)));
    }
    walked += seg;
  }
  return out;
}

/** An orange band over a stretch flagged for full resurfacing. */
function ResurfaceBand({ line, width, from, to, potholes }: { line: [number, number][]; width: number; from: number; to: number; potholes: number }) {
  const { geometry, mid } = useMemo(() => {
    const part = slicePolyline(line, from, to);
    const half = width * 0.62;
    const positions: number[] = [];
    for (let i = 0; i < part.length - 1; i++) {
      const [ax, ay] = part[i], [bx, by] = part[i + 1];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const ox = (-(by - ay) / len) * half, oy = ((bx - ax) / len) * half;
      const a = v3(ax + ox, ay + oy, 0.035), b = v3(ax - ox, ay - oy, 0.035), c = v3(bx + ox, by + oy, 0.035), d = v3(bx - ox, by - oy, 0.035);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, b.x, b.y, b.z, d.x, d.y, d.z, c.x, c.y, c.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return { geometry: g, mid: part[Math.floor(part.length / 2)] ?? line[0] };
  }, [line, width, from, to]);
  return (
    <group>
      <mesh geometry={geometry}>
        <meshBasicMaterial color="#f97316" transparent opacity={0.38} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <Html position={v3(mid[0], mid[1], 14)} center distanceFactor={90} zIndexRange={[15, 0]}>
        <span className="whitespace-nowrap rounded-md border border-orange-300/70 bg-orange-950/90 px-2 py-0.5 text-[11px] font-semibold text-orange-100">
          Resurface {Math.round(to - from)} m · {potholes} potholes
        </span>
      </Html>
    </group>
  );
}

function Building({ footprint, height, named, onHover }: { footprint: [number, number][]; height: number; named: boolean; onHover: () => void }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(footprint.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [footprint, height]);
  return (
    <mesh geometry={geometry} castShadow onPointerOver={e => { e.stopPropagation(); onHover(); }}>
      <meshStandardMaterial color={named ? '#64748b' : '#475569'} roughness={0.8} transparent opacity={0.92} />
    </mesh>
  );
}

function Pothole({ p, selected, onSelect }: { p: TwinPothole; selected: boolean; onSelect: () => void }) {
  const radius = Math.max(0.6, p.width_m / 2);
  const ring = p.status === 'open' ? '#f43f5e' : '#34d399';
  return (
    <group position={v3(p.x, p.y)} onClick={e => { e.stopPropagation(); onSelect(); }}>
      <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[radius, 32]} />
        <meshStandardMaterial color="#0b0b0c" />
      </mesh>
      <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[radius * 1.6, radius * 1.6 + (selected ? 0.8 : 0.45), 40]} />
        <meshBasicMaterial color={ring} />
      </mesh>
      {/* A pin so a pothole is findable from far away. */}
      <mesh position={[0, 3, 0]}>
        <cylinderGeometry args={[0.12, 0.12, 6, 8]} />
        <meshBasicMaterial color={ring} />
      </mesh>
      <Html position={[0, 6.8, 0]} center distanceFactor={selected ? 70 : 90} zIndexRange={[20, 0]}>
        <button
          onClick={onSelect}
          className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${selected ? 'border-white bg-rose-600 text-white' : 'border-rose-300/60 bg-slate-950/90 text-rose-100'}`}
        >
          {p.reports > 1 ? `${p.reports} reports · 1 pothole` : `#${p.report_ids[0]}`}{p.confirmations > 0 ? ` · +${p.confirmations}` : ''}
        </button>
      </Html>
    </group>
  );
}

function BumpSpot({ x, y, confirmed }: { x: number; y: number; confirmed: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.scale.setScalar(1 + 0.25 * Math.sin(clock.elapsedTime * 3));
  });
  return (
    <mesh ref={ref} position={v3(x, y, 0.1)} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[2.2, 2.8, 32]} />
      <meshBasicMaterial color={confirmed ? '#f59e0b' : '#fde68a'} transparent opacity={0.85} />
    </mesh>
  );
}

export default function RoadTwinScene({ data, selected, onSelect, layers, onHoverBuilding }: {
  data: TwinData; selected: number | null; onSelect: (i: number | null) => void;
  layers: { buildings: boolean; landmarks: boolean; potholes: boolean; bumps: boolean };
  onHoverBuilding: (label: string | null) => void;
}) {
  const span = Math.max(80, data.window.length_m);
  const chainage = useMemo(() => {
    const marks: { x: number; y: number; m: number }[] = [];
    const line = data.centre_line;
    let walked = 0, next = Math.ceil(data.window.start_m / 50) * 50 - data.window.start_m;
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, ay] = line[i], [bx, by] = line[i + 1];
      const seg = Math.hypot(bx - ax, by - ay);
      while (next <= walked + seg) {
        const t = (next - walked) / (seg || 1);
        marks.push({ x: ax + t * (bx - ax), y: ay + t * (by - ay), m: Math.round(data.window.start_m + next) });
        next += 50;
      }
      walked += seg;
    }
    return marks;
  }, [data]);

  return (
    <Canvas shadows camera={{ position: [span * 0.35, span * 0.45, span * 0.55], fov: 45, near: 1, far: span * 10 }} onPointerMissed={() => onSelect(null)}>
      <color attach="background" args={['#0b1220']} />
      <hemisphereLight args={['#dbeafe', '#1e293b', 0.7]} />
      <directionalLight position={[span * 0.4, span * 0.8, span * 0.3]} intensity={1.2} castShadow />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[span * 2.2, span * 2.2]} />
        <meshStandardMaterial color="#1f2a1f" roughness={1} />
      </mesh>
      <gridHelper args={[span * 2.2, Math.round(span / 10), '#334155', '#243042']} position={[0, 0.01, 0]} />

      <RoadSurface line={data.centre_line} width={data.road.width_m} />
      {layers.potholes && data.resurface_stretches.map(s => (
        <ResurfaceBand key={s.road_start_m} line={data.centre_line} width={data.road.width_m} from={s.start_m} to={Math.max(s.end_m, s.start_m + 4)} potholes={s.potholes} />
      ))}

      {layers.buildings && data.buildings.map(b => (
        <Building key={b.id} footprint={b.footprint} height={b.height} named={!!b.name}
          onHover={() => onHoverBuilding(`${b.name ?? 'Building'} · ${b.height_known ? `${b.height.toFixed(0)} m tall` : 'height not in OpenStreetMap (shown 3 floors)'}`)} />
      ))}

      {layers.landmarks && data.landmarks.slice(0, 18).map(m => (
        <group key={m.id} position={v3(m.x, m.y)}>
          <mesh position={[0, 1.2, 0]}><sphereGeometry args={[0.7, 12, 12]} /><meshBasicMaterial color="#22d3ee" /></mesh>
          <Html position={[0, 3.4, 0]} center distanceFactor={110} zIndexRange={[10, 0]}>
            <span className="whitespace-nowrap rounded bg-slate-900/85 px-1.5 py-0.5 text-[10px] text-cyan-100">{m.name}</span>
          </Html>
        </group>
      ))}

      {chainage.map(c => (
        <Html key={c.m} position={v3(c.x, c.y, 0.2)} center distanceFactor={120} zIndexRange={[5, 0]}>
          <span className="rounded bg-black/70 px-1 font-mono text-[9px] text-slate-300">{c.m} m</span>
        </Html>
      ))}

      {layers.bumps && data.bumps.map((b, i) => <BumpSpot key={i} x={b.x} y={b.y} confirmed={b.confirmed} />)}
      {layers.potholes && data.potholes.map((p, i) => <Pothole key={i} p={p} selected={selected === i} onSelect={() => onSelect(i)} />)}

      <OrbitControls makeDefault maxPolarAngle={Math.PI / 2.1} minDistance={15} maxDistance={span * 3} />
    </Canvas>
  );
}
