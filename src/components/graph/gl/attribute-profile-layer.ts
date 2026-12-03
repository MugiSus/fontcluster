import { createEffect, onCleanup, type Accessor } from 'solid-js';
import { Group } from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import {
  profileVertexX,
  type AttributeProfileLayout,
} from '@/components/graph/layouts/attribute-profile-layout';
import {
  getClusterColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import { createFatLineMaterial } from './fat-line-material';
import type { GraphPointData } from '@/components/graph/types';

export function createAttributeProfileLayer(props: {
  layout: Accessor<AttributeProfileLayout | null>;
  filteredKeys: Accessor<Set<string>>;
  getPointByKey: (key: string) => GraphPointData | undefined;
  colorSpace: GraphOutputColorSpace;
  resolution: Accessor<{ width: number; height: number }>;
  requestRender: () => void;
}) {
  const group = new Group();
  const material = createFatLineMaterial({
    color: 0xffffff,
    linewidth: 1,
    opacity: 0.21,
    hasVertexColors: true,
    hasRoundCaps: false,
  });
  createEffect(() => {
    const layout = props.layout();
    if (!layout) return;
    const keys = props.filteredKeys();
    const positions: number[] = [];
    const colors: number[] = [];
    // All background curves share one draw call. Selection and camera motion
    // only update the overlay or camera, never these buffers.
    for (const [key, heights] of layout.profiles) {
      if (!keys.has(key)) continue;
      const { r, g, b } = getClusterColor({
        angle: props.getPointByKey(key)?.colorAngle,
        colorSpace: props.colorSpace,
      });
      for (let i = 1; i < heights.length; i++) {
        positions.push(
          profileVertexX(i - 1),
          -heights[i - 1]!,
          0,
          profileVertexX(i),
          -heights[i]!,
          0,
        );
        colors.push(r, g, b, r, g, b);
      }
    }
    if (positions.length) {
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      geometry.setColors(colors);
      const lines = new LineSegments2(
        geometry,
        material as unknown as LineMaterial,
      );
      lines.frustumCulled = false;
      lines.renderOrder = -0.5;
      group.add(lines);
      onCleanup(() => {
        group.remove(lines);
        geometry.dispose();
      });
    }
    props.requestRender();
  });
  createEffect(() => {
    const { width, height } = props.resolution();
    material.uniforms['resolution']!.value.set(width, height);
  });
  onCleanup(() => material.dispose());
  return group;
}
