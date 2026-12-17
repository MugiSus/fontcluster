import { type Accessor, createEffect, onCleanup, untrack } from 'solid-js';
import {
  Color,
  DoubleSide,
  type Object3D,
  ShaderMaterial,
  SRGBColorSpace,
} from 'three';
import { DisplayP3ColorSpace } from 'three/addons/math/ColorSpaces.js';
import { BatchedText, Text } from 'troika-three-text';
import { GEIST_FONT_URL } from './text-font';
import {
  FILTERED_OPACITY,
  SAMPLE_IMAGE_BOX_HEIGHT_PX,
} from '@/components/graph/constants';
import { type GraphPointPresentation } from '@/components/graph/graph-point-presentation';
import { type GraphPointLabel } from '@/components/graph/types';
import {
  getClusterLabelColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import {
  pointLabelFragmentShader,
  pointLabelVertexShader,
} from './shaders/point-label';

/** Label glyph em-height in CSS px, held constant on zoom. */
const FONT_SIZE_PX = 10;
/** Screen px between a label's near edge and the leaf point / image box. */
const MARGIN_PX = 6;
/** Fixed extra screen-px gap while sample images are shown. */
const SAMPLE_IMAGE_EXTRA_GAP_PX = 12;
/** Screen px between a sample image's right edge and a rightward label. */
const SAMPLE_IMAGE_RIGHTWARD_GAP_PX = 8;
/** Screen px between a sample image's right edge and an angled label anchor. */
const SAMPLE_IMAGE_ANGLED_GAP_PX = 12;

export interface PointLabelLayerProps {
  /** The point labels to draw (see {@link GraphPointLabel}). */
  labels: Accessor<GraphPointLabel[]>;
  /** Primitive visibility/emphasis state derived once for every font point. */
  presentations: Accessor<ReadonlyMap<string, GraphPointPresentation>>;
  /** Encoded RGB space of the renderer's drawing buffer. */
  colorSpace: GraphOutputColorSpace;
  /** Whether the active theme is dark (selects label OKLCH lightness). */
  isDark: Accessor<boolean>;
  /** World-units-per-CSS-pixel factor so labels keep their px size on zoom. */
  zoom: Accessor<number>;
  /** Schedules a repaint of the (on-demand) render loop. */
  requestRender: () => void;
}

/**
 * The graph's font-name labels. Radial labels (the dendrogram layout) lay out
 * along their leaf's spoke, so the tree reads as a labelled circular
 * dendrogram; labels on the left semicircle are flipped 180° and end-anchored
 * (the classic radial label rule) so no name renders upside down. Horizontal
 * tree labels extend rightward; scatter labels hang below their points.
 *
 * Rendering uses troika's SDF text — glyph layout and SDF atlas generation
 * run asynchronously in a worker, and the (experimental) `BatchedText` draws
 * all labels in a single call, so the layer scales to thousands of points.
 *
 * Labels keep a constant screen size: the glyph em-height is authored in CSS
 * px and each member scales by the world-per-px zoom factor — a matrix-only
 * update, so zooming never re-runs the worker layout. Every point keeps a
 * laid-out member, while its primitive presentation controls visibility,
 * sample clearance, and active/dimmed opacity without this layer consulting
 * selection, filtering, thinning, or toolbar state. The render loop owns the
 * layer's visibility across the glow passes.
 */
export interface PointLabelLayer {
  readonly group: Object3D;
  /** Updates the rendered CSS-pixel width of a sample image for rightward label clearance. */
  setSampleWidth: (key: string, widthPx: number, ready: boolean) => void;
}

export function createPointLabelLayer(
  props: PointLabelLayerProps,
): PointLabelLayer {
  // Troika derives its SDF/batching shader from this material. Its member-color
  // transport stores encoded RGB bytes, so decode them into Three's matching
  // linear working space before the standard renderer output transform.
  const labelBaseMaterial = new ShaderMaterial({
    uniforms: {
      diffuse: { value: new Color(0xffffff) },
      opacity: { value: 1 },
    },
    vertexShader: pointLabelVertexShader,
    fragmentShader: pointLabelFragmentShader,
    side: DoubleSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const batched = new BatchedText();
  batched.material = labelBaseMaterial;
  batched.frustumCulled = false;
  // Above the points, below the highlight rings and sample images.
  batched.renderOrder = 0.5;
  // Renderer capability is selected once before this layer is constructed.
  // eslint-disable-next-line solid/reactivity -- intentionally non-reactive renderer configuration
  const colorSpace = props.colorSpace;
  const outputColorSpace =
    colorSpace === 'display-p3' ? DisplayP3ColorSpace : SRGBColorSpace;

  /** Member pool keyed by the font key, so changing layout-specific label
   *  order never assigns another font's text geometry to an existing member. */
  const members = new Map<string, Text>();
  const labelsByKey = new Map<string, GraphPointLabel>();
  /** Fitted CSS-pixel widths reported by the sample image layer once textures load. */
  const sampleWidthsPx = new Map<string, number>();

  const positionMember = (
    label: GraphPointLabel,
    member: Text,
    zoom: number,
    presentations: ReadonlyMap<string, GraphPointPresentation>,
  ) => {
    const blockBounds = member.textRenderInfo?.blockBounds;
    const presentation = presentations.get(label.key);
    const hasImageBox = presentation?.showSample ?? false;
    const position = label;

    if (label.orientation === 'radial') {
      const gap =
        (MARGIN_PX +
          (hasImageBox ? SAMPLE_IMAGE_EXTRA_GAP_PX : 0) +
          (blockBounds ? (blockBounds[2] - blockBounds[0]) / 2 : 0)) *
        zoom;
      const isFlipped = Math.cos(label.angle) < 0;
      member.position.set(
        position.x + Math.cos(label.angle) * gap,
        -(position.y + Math.sin(label.angle) * gap),
        0,
      );
      member.rotation.z = isFlipped ? Math.PI - label.angle : -label.angle;
    } else if (label.orientation === 'angled') {
      const sampleWidthPx = hasImageBox
        ? (sampleWidthsPx.get(label.key) ?? SAMPLE_IMAGE_BOX_HEIGHT_PX)
        : 0;
      const clearancePx = hasImageBox
        ? sampleWidthPx / 2 + SAMPLE_IMAGE_ANGLED_GAP_PX
        : MARGIN_PX;
      const halfTextWidth =
        (blockBounds ? (blockBounds[2] - blockBounds[0]) / 2 : 0) * zoom;
      const anchorX = position.x + clearancePx * zoom;
      const isFlipped = Math.cos(label.angle) < 0;
      member.position.set(
        anchorX + Math.cos(label.angle) * halfTextWidth,
        -(position.y + Math.sin(label.angle) * halfTextWidth),
        0,
      );
      member.rotation.z = isFlipped ? Math.PI - label.angle : -label.angle;
    } else if (label.orientation === 'rightward') {
      const sampleWidthPx = hasImageBox
        ? (sampleWidthsPx.get(label.key) ?? SAMPLE_IMAGE_BOX_HEIGHT_PX)
        : 0;
      const clearancePx = hasImageBox
        ? sampleWidthPx / 2 + SAMPLE_IMAGE_RIGHTWARD_GAP_PX
        : MARGIN_PX;
      const gap =
        (clearancePx +
          (blockBounds ? (blockBounds[2] - blockBounds[0]) / 2 : 0)) *
        zoom;
      member.position.set(position.x + gap, -position.y, 0);
      member.rotation.z = 0;
    } else {
      const gap =
        (MARGIN_PX +
          (hasImageBox ? SAMPLE_IMAGE_BOX_HEIGHT_PX / 2 : 0) +
          (blockBounds ? (blockBounds[3] - blockBounds[1]) / 2 : 0)) *
        zoom;
      member.position.set(position.x, -(position.y + gap), 0);
      member.rotation.z = 0;
    }
    const width = blockBounds ? blockBounds[2] - blockBounds[0] : 0;
    const scale =
      presentation && width > 0
        ? zoom * Math.min(1, presentation.maxDetailSizePx / width)
        : zoom;
    member.scale.set(scale, scale, 1);
  };

  /**
   * Applies layout-specific alignment as member transforms. Every glyph block
   * stays center/middle anchored in Troika; its already-computed block width or
   * height moves that center so radial/rightward text begins after its outward
   * gap and horizontal text begins below its point. Consequently a layout-mode
   * change touches only transforms, never worker-owned text layout.
   */
  const updateMemberTransforms = () => {
    const zoom = props.zoom();
    const presentations = props.presentations();

    for (const label of props.labels()) {
      const member = members.get(label.key);
      if (!member) continue;
      positionMember(label, member, zoom, presentations);
    }
    props.requestRender();
  };

  const setSampleWidth = (key: string, widthPx: number, ready: boolean) => {
    const previous = sampleWidthsPx.get(key);
    if (!ready) {
      if (previous === undefined) return;
      sampleWidthsPx.delete(key);
    } else {
      if (previous === widthPx) return;
      sampleWidthsPx.set(key, widthPx);
    }
    const label = labelsByKey.get(key);
    const member = members.get(key);
    if (
      !label ||
      !member ||
      (label.orientation !== 'rightward' && label.orientation !== 'angled')
    )
      return;
    untrack(() => {
      positionMember(label, member, props.zoom(), props.presentations());
    });
    props.requestRender();
  };

  // Worker syncs land outside Solid's tracking. New or changed text gets its
  // final bounds asynchronously, so apply the corresponding transform before
  // repainting the completed batch.
  batched.addEventListener('synccomplete', updateMemberTransforms);

  // Text and color follow the label set / theme. Only actual text changes
  // require an async worker relayout (`sync`); alignment remains fixed.
  createEffect(() => {
    const labels = props.labels();
    const isDark = props.isDark();
    let shouldSync = false;

    const labelKeys = new Set(labels.map((label) => label.key));
    labelsByKey.clear();
    for (const [key, member] of members) {
      if (labelKeys.has(key)) continue;
      batched.removeText(member);
      member.dispose();
      members.delete(key);
      shouldSync = true;
    }

    for (const label of labels) {
      labelsByKey.set(label.key, label);
      let member = members.get(label.key);
      if (!member) {
        member = new Text();
        member.font = GEIST_FONT_URL;
        member.fontSize = FONT_SIZE_PX;
        member.anchorX = 'center';
        member.anchorY = 'middle';
        batched.addText(member);
        members.set(label.key, member);
        shouldSync = true;
      }
      if (member.text !== label.text) {
        member.text = label.text;
        shouldSync = true;
      }
      member.color = getClusterLabelColor({
        angle: label.colorAngle,
        colorSpace,
        isDark,
      }).getHex(outputColorSpace);
    }
    if (shouldSync) batched.sync();

    // These effects belong to this reconciled label set. A layout change can
    // invalidate both membership and presentation in the same Solid update.
    createEffect(updateMemberTransforms);

    createEffect(() => {
      const presentations = props.presentations();
      for (const [key, member] of members) {
        const presentation = presentations.get(key);
        member.fillOpacity = !presentation?.showLabel
          ? 0
          : presentation.isActive
            ? 1
            : FILTERED_OPACITY;
      }
      props.requestRender();
    });
  });

  onCleanup(() => {
    batched.removeEventListener('synccomplete', updateMemberTransforms);
    for (const member of members.values()) member.dispose();
    labelsByKey.clear();
    sampleWidthsPx.clear();
    labelBaseMaterial.dispose();
    batched.dispose();
  });

  return { group: batched, setSampleWidth };
}
