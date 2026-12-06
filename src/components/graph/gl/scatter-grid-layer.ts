import { type Accessor, createEffect, onCleanup } from 'solid-js';
import {
  Color,
  Group,
  type Object3D,
  type OrthographicCamera,
  ShaderMaterial,
  SRGBColorSpace,
} from 'three';
import { DisplayP3ColorSpace } from 'three/addons/math/ColorSpaces.js';
// Type-only: driven by our own `ShaderMaterial` (see `createFatLineMaterial`).
import { type LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { BatchedText, Text } from 'troika-three-text';
import { GRAPH_PADDING, GRAPH_SIZE } from '@/components/graph/constants';
import { type ScatterAxisLabels } from '@/components/graph/layouts/scatter-plot-layout';
import {
  type GraphCoordinate,
  type ScatterGridLine,
} from '@/components/graph/types';
import {
  getBackgroundColor,
  getScatterGridColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import { createFatLineMaterial } from './fat-line-material';
import {
  pointLabelFragmentShader,
  pointLabelVertexShader,
} from './shaders/point-label';
import { GEIST_FONT_URL } from './text-font';

/** Stroke width in CSS px — a hairline, like the dendrogram edges. */
const GRID_WIDTH_PX = 1;
const GRID_OPACITY = 1;
/** Minor (σ≠0) lines recede: their color sits this fraction of the way from
 *  the background towards the grid gray; the σ=0 mean cross draws at full
 *  grid gray. */
const MINOR_LINE_STRENGTH = 0.5;
const EDGE_INSET_PX = 16;
const LABEL_GAP_PX = 6;
const LABEL_FONT_SIZE_PX = 12;

export interface ScatterGridLayerProps {
  /** The σ gridlines to draw; empty outside scatter-plot mode. */
  lines: Accessor<ScatterGridLine[]>;
  /** Direct attribute axis labels when scatter-plot uses 1 or 2 attributes. */
  axisLabels: Accessor<ScatterAxisLabels | undefined>;
  /** Projected (0σ, 0σ) origin in graph space. */
  origin: Accessor<GraphCoordinate | null>;
  /** Encoded RGB space of the renderer's drawing buffer. */
  colorSpace: GraphOutputColorSpace;
  /** Whether the active theme is dark (picks the grid/background grays). */
  isDark: Accessor<boolean>;
  /** Viewport resolution the fat-line shader needs for its pixel-space width. */
  resolution: Accessor<{ width: number; height: number }>;
  /** Schedules a repaint of the (on-demand) render loop. */
  requestRender: () => void;
}

export interface ScatterGridLayerHandle {
  group: Object3D;
  positionLabels: (camera: OrthographicCamera, zoom: number) => void;
}

/**
 * The scatter layout's σ grid: one hairline per integer σ level of each axis,
 * projected through the same per-axis symlog scales as the points — so the
 * line spacing tightens towards the edges exactly where the layout compresses
 * its tails, making the nonlinearity readable instead of implicit. The σ=0
 * pair crosses at the collection mean and draws one step stronger.
 *
 * When clustering directly on 1 or 2 analyzed attributes (no PCA), also renders
 * the signed attribute end labels (`attr+` / `attr-`) pinned inside the viewport
 * along the σ=0 axes.
 */
export function createScatterGridLayer(
  props: ScatterGridLayerProps,
): ScatterGridLayerHandle {
  const outputColorSpace =
    // eslint-disable-next-line solid/reactivity -- intentionally non-reactive renderer configuration
    props.colorSpace === 'display-p3' ? DisplayP3ColorSpace : SRGBColorSpace;
  const material = createFatLineMaterial({
    color: 0xffffff,
    linewidth: GRID_WIDTH_PX,
    opacity: GRID_OPACITY,
    hasVertexColors: true,
  });

  const group = new Group();
  let lines: LineSegments2 | null = null;
  let positionLabels:
    ((camera: OrthographicCamera, zoom: number) => void) | undefined;

  createEffect(() => {
    const gridLines = props.lines();
    const isDark = props.isDark();
    if (lines) {
      group.remove(lines);
      lines.geometry.dispose();
      lines = null;
    }
    if (gridLines.length > 0) {
      const background = new Color(getBackgroundColor({ isDark }));
      const meanColor = new Color(getScatterGridColor({ isDark }));
      const minorColor = new Color().lerpColors(
        background,
        meanColor,
        MINOR_LINE_STRENGTH,
      );

      // World Y is the negated graph Y (graph space is y-down).
      const positions = gridLines.flatMap((line) =>
        line.axis === 'x'
          ? [
              line.position,
              GRAPH_PADDING,
              0,
              line.position,
              -(GRAPH_SIZE + GRAPH_PADDING),
              0,
            ]
          : [
              -GRAPH_PADDING,
              -line.position,
              0,
              GRAPH_SIZE + GRAPH_PADDING,
              -line.position,
              0,
            ],
      );
      const colors = gridLines.flatMap((line) => {
        const { r, g, b } = line.sigma === 0 ? meanColor : minorColor;
        return [r, g, b, r, g, b];
      });

      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      geometry.setColors(colors);
      lines = new LineSegments2(geometry, material as unknown as LineMaterial);
      lines.frustumCulled = false;
      lines.renderOrder = -0.6;
      group.add(lines);
    }
    props.requestRender();
  });

  createEffect(() => {
    const axisLabels = props.axisLabels();
    const origin = props.origin();
    if (!axisLabels || !origin) {
      positionLabels = undefined;
      return;
    }

    const batched = new BatchedText();
    const labelMaterial = new ShaderMaterial({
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
    batched.material = labelMaterial;
    batched.frustumCulled = false;
    batched.renderOrder = 0.5;

    const makeLabel = (text: string, anchorX: 'left' | 'right') => {
      const member = new Text();
      member.text = text;
      member.font = GEIST_FONT_URL;
      member.fontSize = LABEL_FONT_SIZE_PX;
      member.anchorX = anchorX;
      member.anchorY = 'middle';
      member.rotation.z = Math.PI / 4;
      batched.addText(member);
      return member;
    };

    const leftLabel = makeLabel(`${axisLabels.x}-`, 'right');
    const rightLabel = makeLabel(`${axisLabels.x}+`, 'left');
    const topLabel =
      axisLabels.y !== undefined ? makeLabel(`${axisLabels.y}+`, 'left') : null;
    const bottomLabel =
      axisLabels.y !== undefined
        ? makeLabel(`${axisLabels.y}-`, 'right')
        : null;
    const allMembers = [leftLabel, rightLabel, topLabel, bottomLabel].filter(
      (member): member is Text => member !== null,
    );

    createEffect(() => {
      const hex = new Color(props.isDark() ? 0xa1a1aa : 0x64748b).getHex(
        outputColorSpace,
      );
      for (const member of allMembers) {
        member.color = hex;
      }
      props.requestRender();
    });

    positionLabels = (camera, zoom) => {
      for (const member of allMembers) {
        member.scale.setScalar(zoom);
      }

      const leftBounds = leftLabel.textRenderInfo?.blockBounds;
      const rightBounds = rightLabel.textRenderInfo?.blockBounds;
      const topBounds = topLabel?.textRenderInfo?.blockBounds;
      const bottomBounds = bottomLabel?.textRenderInfo?.blockBounds;

      const leftPad = leftBounds
        ? (-leftBounds[0] + leftBounds[3]) * Math.SQRT1_2
        : 0;
      const rightPad = rightBounds
        ? (rightBounds[2] - rightBounds[1]) * Math.SQRT1_2
        : 0;
      const topPad = topBounds
        ? (topBounds[2] + topBounds[3]) * Math.SQRT1_2
        : 0;
      const bottomPad = bottomBounds
        ? (-bottomBounds[0] - bottomBounds[1]) * Math.SQRT1_2
        : 0;

      leftLabel.position.set(
        Math.min(
          GRAPH_SIZE,
          Math.max(
            -GRAPH_PADDING,
            camera.left + (EDGE_INSET_PX + leftPad) * zoom,
          ),
        ),
        -origin.y - LABEL_GAP_PX * zoom,
        0,
      );
      rightLabel.position.set(
        Math.max(
          0,
          Math.min(
            GRAPH_SIZE + GRAPH_PADDING,
            camera.right - (EDGE_INSET_PX + rightPad) * zoom,
          ),
        ),
        -origin.y + LABEL_GAP_PX * zoom,
        0,
      );
      topLabel?.position.set(
        origin.x + LABEL_GAP_PX * zoom,
        Math.max(
          -GRAPH_SIZE,
          Math.min(GRAPH_PADDING, camera.top - (EDGE_INSET_PX + topPad) * zoom),
        ),
        0,
      );
      bottomLabel?.position.set(
        origin.x - LABEL_GAP_PX * zoom,
        Math.min(
          0,
          Math.max(
            -(GRAPH_SIZE + GRAPH_PADDING),
            camera.bottom + (EDGE_INSET_PX + bottomPad) * zoom,
          ),
        ),
        0,
      );
    };

    group.add(batched);
    batched.sync(props.requestRender);

    onCleanup(() => {
      positionLabels = undefined;
      group.remove(batched);
      for (const member of allMembers) {
        batched.removeText(member);
        member.dispose();
      }
      batched.dispose();
      labelMaterial.dispose();
      props.requestRender();
    });
  });

  createEffect(() => {
    const { width, height } = props.resolution();
    if (width > 0 && height > 0) {
      material.uniforms['resolution']!.value.set(width, height);
    }
    props.requestRender();
  });

  onCleanup(() => {
    lines?.geometry.dispose();
    material.dispose();
  });

  return {
    group,
    positionLabels: (camera, zoom) => positionLabels?.(camera, zoom),
  };
}
