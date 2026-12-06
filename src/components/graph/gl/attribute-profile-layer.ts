import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  type OrthographicCamera,
  ShaderMaterial,
  type WebGLRenderer,
} from 'three';
import { type AttributeProfileLayout } from '@/components/graph/layouts/attribute-profile-layout';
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
const SPANS_PER_BATCH = 4;
const UNSELECTED_OPACITY = 0.4;
const DIMMED_OPACITY = 0.15;

function createCurveStrip() {
  const geometry = new InstancedBufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  // Outer cap columns (-1 and 2) expand only on the first/last spans during the
  // glow pass and collapse to zero-area quads everywhere else.
  const columns = [-1];
  for (let i = 0; i <= STRIP_CELLS; i++) {
    columns.push(i / STRIP_CELLS);
  }
  columns.push(2);
  for (let i = 0; i < columns.length; i++) {
    const t = columns[i]!;
    positions.push(t, -1, 0, t, 1, 0);
    if (i < columns.length - 1) {
      const j = i * 2;
      indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function createAttributeProfileLayer(props: {
  camera: OrthographicCamera;
  selectedKey: Accessor<string | null>;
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
      spanWidth: { value: 1 },
      lineWidth: { value: 1 },
      glowRadius: { value: 0 },
      opacity: { value: UNSELECTED_OPACITY },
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
    const spanCount = Math.max(0, layout.attributes.length - 1);
    const axisStep = layout.axisStep;
    material.uniforms['spanWidth']!.value = axisStep || 1;
    const keys = props.filteredKeys();
    const rows = Array.from(layout.profiles).filter(([key]) => keys.has(key));
    if (rows.length && spanCount > 0) {
      const colors = new Float32Array(rows.length * 3);
      rows.forEach(([key], row) => {
        getClusterColor({
          angle: props.getPointByKey(key)?.colorAngle,
          colorSpace: props.colorSpace,
        }).toArray(colors, row * 3);
      });
      // Group adjacent intervals so zooming into a few axes doesn't submit
      // every font's entire profile. The GPU buffers stay static during pan.
      for (let first = 0; first < spanCount; first += SPANS_PER_BATCH) {
        const count = Math.min(SPANS_PER_BATCH, spanCount - first);
        const instances = rows.length * count;
        const spans = new Float32Array(instances * 3);
        const endCaps = new Float32Array(instances * 2);
        rows.forEach(([, heights], row) => {
          for (let i = 0; i < count; i++) {
            const axis = first + i;
            const instance = row * count + i;
            const offset = instance * 3;
            spans[offset] = axis * axisStep;
            spans[offset + 1] = heights[axis]!;
            spans[offset + 2] = heights[axis + 1]! - heights[axis]!;
            endCaps[instance * 2] = axis === 0 ? 1 : 0;
            endCaps[instance * 2 + 1] = axis === spanCount - 1 ? 1 : 0;
          }
        });
        const geometry = createCurveStrip();
        geometry.setAttribute('span', new InstancedBufferAttribute(spans, 3));
        geometry.setAttribute(
          'endCaps',
          new InstancedBufferAttribute(endCaps, 2),
        );
        geometry.setAttribute(
          'curveColor',
          new InstancedBufferAttribute(colors, 3, false, count),
        );
        const curves = new Mesh(geometry, material);
        const left = first * axisStep;
        const right = (first + count) * axisStep;
        curves.frustumCulled = false;
        curves.renderOrder = -0.5;
        const camera = props.camera;
        curves.onBeforeRender = () => {
          const glowRadius = material.uniforms['glowRadius']!.value as number;
          const margin =
            glowRadius > 0
              ? (1 +
                  (material.uniforms['lineWidth']!.value as number) * 0.5 +
                  glowRadius) *
                (material.uniforms['unitsPerPixel']!.value as number)
              : 0;
          geometry.instanceCount =
            right + margin > camera.left && left - margin < camera.right
              ? instances
              : 0;
        };
        group.add(curves);
        onCleanup(() => {
          group.remove(curves);
          geometry.dispose();
        });
      }
    }
    props.requestRender();
  });
  const highlightMaterial = material.clone();
  highlightMaterial.uniforms['opacity']!.value = 1;
  highlightMaterial.uniforms['lineWidth']!.value = 2;
  createEffect(() => {
    const layout = props.layout();
    if (!layout) return;
    const count = Math.max(0, layout.attributes.length - 1);
    const axisStep = layout.axisStep;
    highlightMaterial.uniforms['spanWidth']!.value = axisStep || 1;
    if (count === 0) return;
    const geometry = createCurveStrip();
    const spans = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const endCapsData = new Float32Array(count * 2);
    endCapsData[0] = 1;
    endCapsData[(count - 1) * 2 + 1] = 1;
    const endCaps = new InstancedBufferAttribute(endCapsData, 2);
    const color = new InstancedBufferAttribute(
      new Float32Array(3),
      3,
      false,
      count,
    );
    geometry.setAttribute('span', spans);
    geometry.setAttribute('endCaps', endCaps);
    geometry.setAttribute('curveColor', color);
    geometry.instanceCount = count;
    const highlight = new Mesh(geometry, highlightMaterial);
    highlight.frustumCulled = false;
    highlight.renderOrder = -0.1;
    group.add(highlight);
    createEffect(() => {
      const key = props.selectedKey();
      const heights =
        key && props.filteredKeys().has(key) && layout.profiles.get(key);
      highlight.visible = !!heights;
      material.uniforms['opacity']!.value = heights
        ? DIMMED_OPACITY
        : UNSELECTED_OPACITY;
      if (heights) {
        for (let i = 0; i < count; i++) {
          spans.setXYZ(
            i,
            i * axisStep,
            heights[i]!,
            heights[i + 1]! - heights[i]!,
          );
        }
        const { r, g, b } = getClusterColor({
          angle: props.getPointByKey(key!)?.colorAngle,
          colorSpace: props.colorSpace,
        });
        color.setXYZ(0, r, g, b);
        spans.needsUpdate = true;
        color.needsUpdate = true;
      }
      props.requestRender();
    });
    onCleanup(() => {
      group.remove(highlight);
      geometry.dispose();
    });
  });
  createEffect(() => {
    const zoom = props.unitsPerPixel();
    material.uniforms['unitsPerPixel']!.value = zoom;
    highlightMaterial.uniforms['unitsPerPixel']!.value = zoom;
  });
  onCleanup(() => {
    material.dispose();
    highlightMaterial.dispose();
  });
  return {
    group,
    renderGlow(renderer: WebGLRenderer) {
      material.uniforms['glowRadius']!.value = 48;
      highlightMaterial.uniforms['glowRadius']!.value = 48;
      renderer.render(group, props.camera);
      material.uniforms['glowRadius']!.value = 0;
      highlightMaterial.uniforms['glowRadius']!.value = 0;
    },
  };
}
