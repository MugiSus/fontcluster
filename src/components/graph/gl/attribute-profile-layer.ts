import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from 'three';
import {
  PROFILE_AXIS_STEP,
  type AttributeProfileLayout,
} from '@/components/graph/layouts/attribute-profile-layout';
import {
  getClusterColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import {
  profileFragmentShader,
  profileVertexShader,
} from './shaders/attribute-profile';
import type { GraphPointData } from '@/components/graph/types';

const STRIP_CELLS = 4;

function createCurveStrip() {
  const geometry = new InstancedBufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= STRIP_CELLS; i++) {
    const t = i / STRIP_CELLS;
    positions.push(t, -1, 0, t, 1, 0);
    if (i < STRIP_CELLS) {
      const j = i * 2;
      indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function createAttributeProfileLayer(props: {
  layout: Accessor<AttributeProfileLayout | null>;
  filteredKeys: Accessor<Set<string>>;
  getPointByKey: (key: string) => GraphPointData | undefined;
  colorSpace: GraphOutputColorSpace;
  unitsPerPixel: Accessor<number>;
  requestRender: () => void;
}) {
  const group = new Group();
  const material = new ShaderMaterial({
    defines: { STRIP_CELLS: STRIP_CELLS.toFixed(1) },
    uniforms: {
      spanWidth: { value: PROFILE_AXIS_STEP },
      unitsPerPixel: { value: 1 },
    },
    vertexShader: profileVertexShader,
    fragmentShader: profileFragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  createEffect(() => {
    const layout = props.layout();
    if (!layout) return;
    const keys = props.filteredKeys();
    const rows = Array.from(layout.profiles).filter(([key]) => keys.has(key));
    if (rows.length) {
      const spanCount = layout.width / PROFILE_AXIS_STEP;
      const spans = new Float32Array(rows.length * spanCount * 3);
      const colors = new Float32Array(rows.length * 3);
      rows.forEach(([key, heights], row) => {
        getClusterColor({
          angle: props.getPointByKey(key)?.colorAngle,
          colorSpace: props.colorSpace,
        }).toArray(colors, row * 3);
        for (let i = 0; i < spanCount; i++) {
          const offset = (row * spanCount + i) * 3;
          spans[offset] = i * PROFILE_AXIS_STEP;
          spans[offset + 1] = heights[i]!;
          spans[offset + 2] = heights[i + 1]! - heights[i]!;
        }
      });
      const geometry = createCurveStrip();
      geometry.setAttribute('span', new InstancedBufferAttribute(spans, 3));
      geometry.setAttribute(
        'curveColor',
        new InstancedBufferAttribute(colors, 3, false, spanCount),
      );
      geometry.instanceCount = rows.length * spanCount;
      const curves = new Mesh(geometry, material);
      curves.frustumCulled = false;
      curves.renderOrder = -0.5;
      group.add(curves);
      onCleanup(() => {
        group.remove(curves);
        geometry.dispose();
      });
    }
    props.requestRender();
  });
  createEffect(() => {
    material.uniforms['unitsPerPixel']!.value = props.unitsPerPixel();
  });
  onCleanup(() => material.dispose());
  return group;
}
