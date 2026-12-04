import { greatest, least } from 'd3-array';
import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Color,
  Group,
  InstancedBufferAttribute,
  ShaderMaterial,
  SRGBColorSpace,
  type OrthographicCamera,
} from 'three';
import { DisplayP3ColorSpace } from 'three/addons/math/ColorSpaces.js';
import { BatchedText, Text } from 'troika-three-text';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { PROFILE_ATTRIBUTES } from '@/lib/attribute-profiles';
import {
  profileX,
  type AttributeProfileLayout,
} from '@/components/graph/layouts/attribute-profile-layout';
import {
  getScatterGridColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import { createFatLineMaterial } from './fat-line-material';
import {
  pointLabelFragmentShader,
  pointLabelVertexShader,
} from './shaders/point-label';
import { GEIST_FONT_URL } from './text-font';

const EDGE_INSET_PX = 16;
const LABEL_GAP_PX = 6;

export function createProfileAxes(props: {
  layout: Accessor<AttributeProfileLayout | null>;
  selectedKey: Accessor<string | null>;
  selectedPointY: Accessor<number | null>;
  isDark: Accessor<boolean>;
  colorSpace: GraphOutputColorSpace;
  resolution: Accessor<{ width: number; height: number }>;
  requestRender: () => void;
}) {
  const outputColorSpace =
    // eslint-disable-next-line solid/reactivity -- intentionally non-reactive renderer configuration
    props.colorSpace === 'display-p3' ? DisplayP3ColorSpace : SRGBColorSpace;
  const encodeBatchColor = (srgbHex: number) =>
    new Color(srgbHex).getHex(outputColorSpace);
  const group = new Group();
  let positionLabels:
    | ((camera: OrthographicCamera, zoom: number) => void)
    | undefined;
  createEffect(() => {
    const layout = props.layout();
    if (!layout) return;
    const first = profileX(0);
    const last = profileX(PROFILE_ATTRIBUTES.length - 1);
    const grid = new Group();
    const lineMaterial = createFatLineMaterial({
      color: 0x999999,
      linewidth: 1,
      opacity: 1,
      hasVertexColors: false,
      hasRoundCaps: false,
      hasInstanceOpacity: true,
    });
    function lines(positions: number[], opacities: number[]) {
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      geometry.setAttribute(
        'instanceOpacity',
        new InstancedBufferAttribute(new Float32Array(opacities), 1),
      );
      const segments = new LineSegments2(
        geometry,
        lineMaterial as unknown as LineMaterial,
      );
      segments.renderOrder = -0.6;
      grid.add(segments);
      onCleanup(() => geometry.dispose());
      return segments;
    }
    const positions: number[] = [];
    const opacities: number[] = [];
    for (let axis = 0; axis < PROFILE_ATTRIBUTES.length; axis++) {
      const x = profileX(axis);
      positions.push(x, 0, 0, x, -layout.height, 0);
      opacities.push(0.25);
    }
    for (const { value, y } of layout.ticks) {
      positions.push(first, -y, 0, last, -y, 0);
      opacities.push(value === 0 ? 0.65 : 0.18);
    }
    lines(positions, opacities);
    const scaleLine = lines([0, 0, 0, 0, -layout.height, 0], [0.5]);

    const labels = new BatchedText();
    // Decode Troika's sRGB per-member RGB bytes into Three's linear working
    // space before output encoding, matching point-label-layer.
    const material = new ShaderMaterial({
      uniforms: {
        diffuse: { value: new Color(0xffffff) },
        opacity: { value: 1 },
      },
      vertexShader: pointLabelVertexShader,
      fragmentShader: pointLabelFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    labels.material = material;
    labels.frustumCulled = false;
    labels.renderOrder = 0.5;
    function label(
      text: string,
      angle = 0,
      anchorX: 'left' | 'right' = 'left',
    ) {
      const member = new Text();
      member.text = text;
      member.font = GEIST_FONT_URL;
      member.fontSize = 12;
      member.anchorX = anchorX;
      member.anchorY = 'middle';
      member.rotation.z = angle;
      labels.addText(member);
      return member;
    }
    const attributes = PROFILE_ATTRIBUTES.map((name, axis) => ({
      axis,
      x: profileX(axis),
      upper: label(name + '+', Math.PI / 4),
      lower: label(name + '-', -Math.PI / 4),
    }));
    const ticks = layout.ticks.map(({ value, y }) => ({
      y,
      text: label(
        value === 0 ? '±0' : value > 0 ? '+' + value : String(value),
        0,
        'right',
      ),
    }));
    const members = [
      ...attributes.flatMap(({ upper, lower }) => [upper, lower]),
      ...ticks.map((tick) => tick.text),
    ];
    labels.addEventListener('synccomplete', props.requestRender);
    labels.sync();
    group.add(grid, labels);
    createEffect(() => {
      const { width, height } = props.resolution();
      lineMaterial.uniforms['resolution']!.value.set(width, height);
    });
    createEffect(() => {
      const isDark = props.isDark();
      // Hex equivalents of --muted-foreground, --border, and --foreground in index.css.
      const mutedForegroundSrgb = isDark ? 0xa1a1aa : 0x65758b;
      const mutedForeground = encodeBatchColor(mutedForegroundSrgb);
      const dimmed = encodeBatchColor(getScatterGridColor({ isDark }));
      const foreground = encodeBatchColor(isDark ? 0xf4f4f5 : 0x0f172a);
      labels.color = mutedForeground;
      lineMaterial.uniforms['diffuse']!.value.setHex(mutedForegroundSrgb);
      const key = props.selectedKey();
      const heights = key ? layout.profiles.get(key) : undefined;
      if (heights === undefined) {
        for (const { upper, lower } of attributes) {
          upper.color = mutedForeground;
          lower.color = mutedForeground;
        }
      } else {
        const hasUpperAboveThreshold = attributes.some(
          ({ axis }) => heights[axis]! <= layout.positiveThresholdY,
        );
        const hasLowerBelowThreshold = attributes.some(
          ({ axis }) => heights[axis]! >= layout.negativeThresholdY,
        );
        const fallbackUpper = hasUpperAboveThreshold
          ? undefined
          : least(attributes, ({ axis }) => heights[axis]!);
        const fallbackLower = hasLowerBelowThreshold
          ? undefined
          : greatest(attributes, ({ axis }) => heights[axis]!);
        for (const attribute of attributes) {
          const height = heights[attribute.axis]!;
          attribute.upper.color =
            height <= layout.positiveThresholdY || attribute === fallbackUpper
              ? foreground
              : dimmed;
          attribute.lower.color =
            height >= layout.negativeThresholdY || attribute === fallbackLower
              ? foreground
              : dimmed;
        }
      }
      const selectedY = heights === undefined ? null : props.selectedPointY();
      const nearestTick =
        selectedY === null
          ? undefined
          : least(ticks, (tick) => Math.abs(tick.y - selectedY));
      for (const tick of ticks) {
        tick.text.color =
          nearestTick === undefined
            ? mutedForeground
            : tick === nearestTick
              ? foreground
              : dimmed;
      }
      props.requestRender();
    });
    positionLabels = (camera, zoom) => {
      let tickWidth = 0;
      for (const { text } of ticks) {
        const bounds = text.textRenderInfo?.blockBounds;
        if (bounds) tickWidth = Math.max(tickWidth, bounds[2] - bounds[0]);
      }
      const scaleX = Math.min(
        last,
        Math.max(
          first,
          camera.left + (EDGE_INSET_PX + tickWidth + LABEL_GAP_PX) * zoom,
        ),
      );
      scaleLine.visible = scaleX > first;
      scaleLine.position.x = scaleX;
      for (const { x, upper, lower } of attributes) {
        // Project the SDF block's outer corner after its 45-degree rotation.
        const top = upper.textRenderInfo?.blockBounds;
        const bottom = lower.textRenderInfo?.blockBounds;
        const upExtent = top ? (top[2] + top[3]) * Math.SQRT1_2 : 0;
        const downExtent = bottom ? (bottom[2] - bottom[1]) * Math.SQRT1_2 : 0;
        const topY = Math.max(
          -layout.height,
          Math.min(
            LABEL_GAP_PX * zoom,
            camera.top - (EDGE_INSET_PX + upExtent) * zoom,
          ),
        );
        const bottomY = Math.min(
          0,
          Math.max(
            -layout.height - LABEL_GAP_PX * zoom,
            camera.bottom + (EDGE_INSET_PX + downExtent) * zoom,
          ),
        );
        upper.position.set(x, topY, 0);
        lower.position.set(x, bottomY, 0);
        upper.scale.setScalar(zoom);
        lower.scale.setScalar(zoom);
      }
      for (const tick of ticks) {
        tick.text.position.set(scaleX - LABEL_GAP_PX * zoom, -tick.y, 0);
        tick.text.scale.setScalar(zoom);
      }
    };
    props.requestRender();
    onCleanup(() => {
      positionLabels = undefined;
      labels.removeEventListener('synccomplete', props.requestRender);
      group.remove(grid, labels);
      for (const member of members) member.dispose();
      labels.dispose();
      material.dispose();
      lineMaterial.dispose();
    });
  });
  return {
    group,
    positionLabels: (camera: OrthographicCamera, zoom: number) =>
      positionLabels?.(camera, zoom),
  };
}
