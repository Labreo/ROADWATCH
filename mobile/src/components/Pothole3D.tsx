import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { useEffect, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import * as THREE from 'three';

import { buildScene, type PotholeSize } from '@/lib/pothole3d';

interface Props { field: number[][]; size: PotholeSize; waterPct: number; stage?: string | null; height?: number }

/** Camera and gesture state, mutated by touch handlers and read by the render loop. */
function makeOrbit() {
  const o = {
    azimuth: 0.7, elevation: 0.75, zoom: 1,
    start: { azimuth: 0, elevation: 0, zoom: 1 },
    pinch: null as number | null,
    frame: null as number | null,
    setWater: null as ((pct: number) => void) | null,
    setStage: null as ((stage: string | null) => void) | null,
    pan: null as unknown as ReturnType<typeof PanResponder.create>,
    attach: null as unknown as (gl: ExpoWebGLRenderingContext, field: number[][], size: PotholeSize, waterPct: number, stage: string | null) => void,
  };
  o.pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      o.start = { azimuth: o.azimuth, elevation: o.elevation, zoom: o.zoom };
      o.pinch = null;
    },
    onPanResponderMove: (e, g) => {
      const t = e.nativeEvent.touches;
      if (t.length === 2) {
        const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
        if (o.pinch == null) {
          o.pinch = d;
          o.start.zoom = o.zoom;
        }
        o.zoom = Math.min(2.5, Math.max(0.5, o.start.zoom * (o.pinch / d)));
        return;
      }
      o.azimuth = o.start.azimuth - g.dx * 0.01;
      o.elevation = Math.min(1.45, Math.max(0.12, o.start.elevation + g.dy * 0.008));
    },
  });
  o.attach = (gl: ExpoWebGLRenderingContext, field: number[][], size: PotholeSize, waterPct: number, stage: string | null) => {
    const { drawingBufferWidth: width, drawingBufferHeight: h } = gl;
    // three expects a canvas; expo-gl gives a bare WebGL context, so hand it a stand-in.
    const canvas = {
      width, height: h, clientWidth: width, clientHeight: h, style: {},
      addEventListener: () => undefined, removeEventListener: () => undefined, getContext: () => gl,
    } as unknown as HTMLCanvasElement;
    const renderer = new THREE.WebGLRenderer({ canvas, context: gl as unknown as WebGL2RenderingContext, antialias: true });
    renderer.setPixelRatio(1);
    renderer.setSize(width, h, false);
    renderer.setClearColor(0x151923, 1);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2a1a, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, 1.5);
    scene.add(sun);

    const built = buildScene(field, size);
    scene.add(built.group);
    o.setWater = built.setWater;
    o.setStage = built.setStage;
    built.setWater(waterPct);
    built.setStage(stage);

    const camera = new THREE.PerspectiveCamera(40, width / h, 0.01, 100);
    const render = () => {
      const { azimuth, elevation, zoom } = o;
      const r = built.span * 1.35 * zoom;
      camera.position.set(
        r * Math.cos(elevation) * Math.sin(azimuth),
        r * Math.sin(elevation),
        r * Math.cos(elevation) * Math.cos(azimuth),
      );
      camera.lookAt(0, -size.depthCm / 250, 0);
      renderer.render(scene, camera);
      gl.endFrameEXP();
      o.frame = requestAnimationFrame(render);
    };
    render();
  };
  return o;
}

/** The crater in 3D. Drag to turn it, pinch to zoom. */
export function Pothole3D({ field, size, waterPct, stage = null, height = 260 }: Props) {
  const [orbit] = useState(makeOrbit);

  const stageRef = useRef(stage);

  useEffect(() => {
    stageRef.current = stage;
    orbit.setStage?.(stage);
    if (!stage || stage === 'inspected' || stage === 'work_started') orbit.setWater?.(waterPct);
  }, [orbit, stage, waterPct]);

  useEffect(() => () => {
    if (orbit.frame != null) cancelAnimationFrame(orbit.frame);
  }, [orbit]);

  return (
    <View style={{ height }} className="overflow-hidden rounded-2xl" {...orbit.pan.panHandlers}>
      <GLView style={{ flex: 1 }} onContextCreate={gl => orbit.attach(gl, field, size, waterPct, stageRef.current)} />
    </View>
  );
}
