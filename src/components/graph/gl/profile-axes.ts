import { greatest, least } from 'd3-array';
import { animate, type AnimationPlaybackControls } from 'motion';
import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Color,
  Group,
  type InterleavedBufferAttribute,
  ShaderMaterial,
  SRGBColorSpace,
  type OrthographicCamera,
} from 'three';
import { DisplayP3ColorSpace } from 'three/addons/math/ColorSpaces.js';
import { BatchedText, Text } from 'troika-three-text';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import {
  profileAxisX,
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
const HIGHLIGHT_TRANSITION_S = 0.05;

export function createProfileAxes(props: {
  layout: Accessor<AttributeProfileLayout | null>;
  selectedKey: Accessor<string | null>;
  selectedPoint: Accessor<{ x: number; y: number } | null>;
  isDark: Accessor<boolean>;
  colorSpace: GraphOutputColorSpace;
  resolution: Accessor<{ width: number; height: number }>;
  requestRender: () => void;
}) {
  const outputColorSpace =
    // eslint-disable-next-line solid/reactivity -- intentionally non-reactive renderer configuration
    props.colorSpace === 'display-p3' ? DisplayP3ColorSpace : SRGBColorSpace;
  const group = new Group();
  let positionLabels:
    ((camera: OrthographicCamera, zoom: number) => void) | undefined;
  createEffect(() => {
    const layout = props.layout();
    if (!layout || layout.attributes.length === 0) return;
    const axisCount = layout.attributes.length;
    const first = profileAxisX(layout, 0);
    const last = profileAxisX(layout, axisCount - 1);
    const grid = new Group();
    const lineMaterial = createFatLineMaterial({
      color: 0xffffff,
      linewidth: 1,
      opacity: 1,
      hasVertexColors: true,
      hasRoundCaps: false,
      hasInstanceOpacity: false,
    });
    function lines(positions: number[]) {
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      geometry.setColors(new Float32Array(positions.length));
      const colorBuffer = (
        geometry.getAttribute(
          'instanceColorStart',
        ) as InterleavedBufferAttribute
      ).data;
      const segments = new LineSegments2(
        geometry,
        lineMaterial as unknown as LineMaterial,
      );
      segments.renderOrder = -0.6;
      grid.add(segments);
      onCleanup(() => geometry.dispose());
      return { segments, colorBuffer };
    }
    const positions: number[] = [];
    for (const { y } of layout.ticks) {
      positions.push(first, -y, 0, last, -y, 0);
    }
    const axisSegmentOffset = layout.ticks.length;
    for (let axis = 0; axis < axisCount; axis++) {
      const x = profileAxisX(layout, axis);
      positions.push(x, 0, 0, x, -layout.height, 0);
    }
    const { colorBuffer: gridColorBuffer } = lines(positions);
    const { segments: scaleLine, colorBuffer: scaleColorBuffer } = lines([
      0,
      0,
      0,
      0,
      -layout.height,
      0,
    ]);
    function writeSegmentColor(
      array: Float32Array,
      segmentIndex: number,
      color: Color,
    ) {
      const offset = segmentIndex * 6;
      array[offset] = color.r;
      array[offset + 1] = color.g;
      array[offset + 2] = color.b;
      array[offset + 3] = color.r;
      array[offset + 4] = color.g;
      array[offset + 5] = color.b;
    }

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
    const attributes = layout.attributes.map((name, axis) => ({
      axis,
      x: profileAxisX(layout, axis),
      upper: label(name + '+', Math.PI / 4),
      lower: label(name + '-', -Math.PI / 4),
    }));
    const ticks = layout.ticks.map(({ value, y }) => ({
      y,
      text: label(
        value === 0 && layout.enableZScoring
          ? '±0'
          : value > 0
            ? '+' + value
            : String(value),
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
    const memberColors = new Map(
      members.map((member) => [member, new Color()]),
    );
    let colorAnimation: AnimationPlaybackControls | undefined;
    let isPreviousDark: boolean | undefined;
    createEffect(() => {
      const isDark = props.isDark();
      // Hex equivalents of --muted, --border, --muted-foreground, and --foreground in index.css.
      const muted = new Color(isDark ? 0x18181b : 0xe1e7ef);
      const border = new Color(getScatterGridColor({ isDark }));
      const mutedForeground = new Color(isDark ? 0xa1a1aa : 0x65758b);
      const foreground = new Color(isDark ? 0xf4f4f5 : 0x0f172a);
      labels.color = mutedForeground.getHex(outputColorSpace);

      const gridColors = gridColorBuffer.array as Float32Array;
      const scaleColors = scaleColorBuffer.array as Float32Array;
      writeSegmentColor(scaleColors, 0, border);
      scaleColorBuffer.needsUpdate = true;
      for (let i = 0; i < layout.ticks.length; i++) {
        writeSegmentColor(
          gridColors,
          i,
          layout.ticks[i]!.value === 0 ? border : muted,
        );
      }

      const targets = new Map<Text, Color>();
      const key = props.selectedKey();
      const heights = key ? layout.profiles.get(key) : undefined;
      // A single match or a constant population has no extremes to highlight.
      if (
        heights === undefined ||
        (layout.enableZScoring && heights.every((y) => y === layout.height / 2))
      ) {
        for (const { upper, lower } of attributes) {
          targets.set(upper, mutedForeground);
          targets.set(lower, mutedForeground);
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
          targets.set(
            attribute.upper,
            height <= layout.positiveThresholdY || attribute === fallbackUpper
              ? foreground
              : border,
          );
          targets.set(
            attribute.lower,
            height >= layout.negativeThresholdY || attribute === fallbackLower
              ? foreground
              : border,
          );
        }
      }
      const selectedPoint =
        heights === undefined ? null : props.selectedPoint();
      const selectedAxis =
        selectedPoint === null
          ? -1
          : layout.axisStep > 0
            ? Math.round(selectedPoint.x / layout.axisStep)
            : 0;
      const nearestTick =
        selectedPoint === null
          ? undefined
          : least(ticks, (tick) => Math.abs(tick.y - selectedPoint.y));
      for (const tick of ticks) {
        targets.set(
          tick.text,
          nearestTick === undefined
            ? mutedForeground
            : tick === nearestTick
              ? foreground
              : border,
        );
      }

      for (let axis = 0; axis < axisCount; axis++) {
        writeSegmentColor(
          gridColors,
          axisSegmentOffset + axis,
          axis === selectedAxis ? mutedForeground : border,
        );
      }
      gridColorBuffer.needsUpdate = true;

      colorAnimation?.stop();
      colorAnimation = undefined;
      const shouldAnimate =
        isPreviousDark !== undefined && isPreviousDark === isDark;
      isPreviousDark = isDark;

      if (!shouldAnimate) {
        for (const [member, target] of targets) {
          const current = memberColors.get(member)!;
          current.copy(target);
          member.color = current.getHex(outputColorSpace);
        }
        props.requestRender();
        return;
      }

      const transitions: {
        member: Text;
        current: Color;
        from: Color;
        to: Color;
      }[] = [];
      for (const [member, to] of targets) {
        const current = memberColors.get(member)!;
        if (!current.equals(to)) {
          transitions.push({ member, current, from: current.clone(), to });
        }
      }
      props.requestRender();
      if (!transitions.length) return;

      colorAnimation = animate(0, 1, {
        duration: HIGHLIGHT_TRANSITION_S,
        ease: 'easeOut',
        onUpdate: (progress) => {
          for (const { member, current, from, to } of transitions) {
            current.lerpColors(from, to, progress);
            member.color = current.getHex(outputColorSpace);
          }
          props.requestRender();
        },
      });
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
      colorAnimation?.stop();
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
