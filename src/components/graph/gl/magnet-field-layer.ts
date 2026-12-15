import { pairs } from 'd3-array';
import { animate, scopeMotion } from 'motion';
import {
  type Accessor,
  createEffect,
  createMemo,
  indexArray,
  onCleanup,
} from 'solid-js';
import { EllipseCurve, Group, InstancedBufferAttribute, Uniform } from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { AttributeMagnetsLayout } from '@/components/graph/layouts/attribute-magnets-layout';
import {
  getClusterColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import { createFatLineMaterial } from './fat-line-material';

const FIELD_OPACITY = 0.32;

// A dipole line has polar radius sin²(θ). One turn traces both lobes.
const dipole = pairs(
  new EllipseCurve().getPoints(192).map((p) => p.multiplyScalar(p.y ** 2)),
);

function fieldGeometry(count: number) {
  const positions: number[] = [];
  const opacity: number[] = [];
  for (let i = 1; i <= count; i++) {
    const scale = i / count;
    for (const [a, b] of dipole) {
      positions.push(a.x * scale, a.y * scale, 0, b.x * scale, b.y * scale, 0);
      opacity.push(1 - (scale * (a.length() + b.length())) / 2);
    }
  }
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions(positions);
  geometry.setAttribute(
    'instanceOpacity',
    new InstancedBufferAttribute(new Float32Array(opacity), 1),
  );
  return geometry;
}

export function createMagnetFieldLayer(props: {
  layout: Accessor<AttributeMagnetsLayout | null>;
  colorSpace: GraphOutputColorSpace;
  requestRender: () => void;
}) {
  const group = new Group();
  const opacity = new Uniform(FIELD_OPACITY);
  const magnets = createMemo(() => props.layout()?.activeMagnets ?? []);
  const fields = indexArray(magnets, (magnet) => {
    const colorAngle = createMemo(() => magnet().colorAngle);
    const count = createMemo(
      () => 1 + Math.ceil(Math.abs(magnet().multiplier) * 4),
    );
    const material = createFatLineMaterial({
      color: 0xffffff,
      linewidth: 1,
      opacity: FIELD_OPACITY,
      hasVertexColors: false,
      hasInstanceOpacity: true,
      hasRoundCaps: false,
    });
    material.uniforms['opacity'] = opacity;
    const field = new LineSegments2(
      undefined,
      material as unknown as LineMaterial,
    );
    field.renderOrder = -0.5;
    group.add(field);
    createEffect(() => {
      material.uniforms['diffuse']!.value = getClusterColor({
        angle: colorAngle(),
        colorSpace: props.colorSpace,
      });
    });
    // Only density changes rebuild the curves. Dragging moves the whole field.
    createEffect(() => {
      field.geometry.dispose();
      field.geometry = fieldGeometry(count());
    });
    createEffect(() => {
      const layout = props.layout();
      if (!layout) return;
      const { x, y } = magnet();
      field.position.set(x, -y, 0);
      // The lobes follow local Y. Retain the last angle at the exact centre.
      const dx = layout.origin.x - x;
      const dy = layout.origin.y - y;
      if (dx || dy) field.rotation.z = Math.atan2(dx, dy);
      field.scale.setScalar(layout.width);
    });
    onCleanup(() => {
      group.remove(field);
      field.geometry.dispose();
      material.dispose();
    });
  });
  createEffect(() => {
    fields();
    props.requestRender();
  });

  // Share one pulse across all magnets without restarting it on drag or scroll.
  const hasFields = createMemo(() => magnets().length > 0);
  createEffect(() => {
    if (!hasFields()) return;
    const pulse = scopeMotion(
      ({ media }) => {
        if (media['reduced']) {
          opacity.value = FIELD_OPACITY;
          props.requestRender();
          return;
        }
        animate(FIELD_OPACITY, 0.5, {
          duration: 1.2,
          ease: 'easeInOut',
          repeat: Infinity,
          repeatType: 'reverse',
          onUpdate(value) {
            opacity.value = value;
            props.requestRender();
          },
        });
      },
      { matchMedia: { motion: 'motion', reduced: 'reducedMotion' } },
    );
    onCleanup(pulse.stop);
  });
  return group;
}
