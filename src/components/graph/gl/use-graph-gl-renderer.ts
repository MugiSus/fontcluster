import { group } from 'd3-array';
import { FILTERED_OPACITY } from '@/components/graph/constants';
import { activeDendrogramNodeIndexes } from '@/components/graph/dendrogram-topology';
import { createFontListLayer } from './font-list-layer';
import { type FontListController } from '@/components/list/use-font-list';
import { cancelFrame, frame } from 'motion';
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js';
import {
  ColorManagement,
  Group,
  LinearSRGBColorSpace,
  OrthographicCamera,
  Scene,
  Vector2,
  WebGLRenderer,
} from 'three';
import {
  DisplayP3ColorSpace,
  DisplayP3ColorSpaceImpl,
  LinearDisplayP3ColorSpace,
  LinearDisplayP3ColorSpaceImpl,
} from 'three/addons/math/ColorSpaces.js';
import { useColorMode } from '@kobalte/core';
import {
  type GraphCoordinate,
  type GraphPointData,
  type GraphPointLabel,
  type GraphViewBox,
  type GraphVisibleBounds,
} from '@/components/graph/types';
import {
  type DendrogramArc,
  type DendrogramEdge,
  type DendrogramImageAnchor,
  type DendrogramNodeDot,
} from '@/components/graph/dendrogram-edges';
import { type GraphLayout } from '@/components/graph/layouts/active-graph-layout';
import {
  deriveGraphPointPresentations,
  type GraphPointPresentation,
} from '@/components/graph/graph-point-presentation';
import {
  getBackgroundColor,
  getClusterColor,
  type GraphOutputColorSpace,
} from './cluster-colors-gl';
import { createPointLabelLayer } from './point-label-layer';
import {
  createDendrogramLayer,
  type DendrogramHighlight,
} from './dendrogram-layer';
import { createGlowCompositor } from './glow-compositor';
import { createImageLayer, type ImageSpec } from './image-layer';
import { createPointLayer, makeActivePredicate } from './point-layer';
import { createRingLayer, type RingSpec } from './ring-layer';
import { createViewportOverlay } from './viewport-overlay';
import { createProfileAxes } from './profile-axes';
import { profilePointKey } from '@/components/graph/layouts/attribute-profile-layout';
import { createAttributeProfileLayer } from './attribute-profile-layer';
import { createScatterGridLayer } from './scatter-grid-layer';

ColorManagement.define({
  [DisplayP3ColorSpace]: DisplayP3ColorSpaceImpl,
  [LinearDisplayP3ColorSpace]: LinearDisplayP3ColorSpaceImpl,
});
ColorManagement.enabled = true;

export interface UseGraphGlRendererProps {
  getCanvas: () => HTMLCanvasElement | undefined;
  list: FontListController;
  layout: Accessor<GraphLayout | null>;
  size: Accessor<{ width: number; height: number }>;
  viewBox: Accessor<GraphViewBox>;
  zoomFactor: Accessor<number>;
  zoomBounds: Accessor<GraphVisibleBounds | null>;
  showCrosshair: Accessor<boolean>;
  points: Accessor<GraphPointData[]>;
  getPointByKey: (key: string) => GraphPointData | undefined;
  filteredKeys: Accessor<Set<string>>;
  selectedKey: Accessor<string | null>;
  selectedDendrogramAnchor: Accessor<DendrogramImageAnchor | null>;
  selectedFamily: Accessor<string | null>;
  visibleDetailKeys: Accessor<Set<string>>;
  sampleAxisX: Accessor<number | null>;
  showPoints: Accessor<boolean>;
  showImages: Accessor<boolean>;
  showFontNames: Accessor<boolean>;
  glow: Accessor<boolean>;
  dendrogramEdges: Accessor<DendrogramEdge[]>;
  dendrogramArcs: Accessor<DendrogramArc[]>;
  dendrogramNodeDots: Accessor<DendrogramNodeDot[]>;
  dendrogramImageAnchors: Accessor<DendrogramImageAnchor[]>;
  pointLabels: Accessor<GraphPointLabel[]>;
  dendrogramAncestry: Accessor<GraphCoordinate[]>;
  sessionKey: Accessor<string>;
  sampleImageUrl: (safeName: string) => string | undefined;
}

/**
 * Orchestrates the GPU graph renderer.
 *
 * Responsibilities are split across composable layers — see
 * {@link createDendrogramLayer},
 * {@link createPointLayer}, {@link createRingLayer} and
 * {@link createImageLayer}. Each layer is constructed with accessors and owns
 * its own reactive updates (Solid manages its objects' lifecycle and teardown);
 * this hook only derives their inputs (e.g. the ring/image specs), wires the
 * on-demand render loop, and owns the renderer, scene, camera and glow
 * compositor. It is a pure renderer of derived state — it never mutates
 * application state.
 */
export function useGraphGlRenderer(props: UseGraphGlRendererProps) {
  const { colorMode } = useColorMode();

  onMount(() => {
    const canvas = props.getCanvas();
    if (!canvas) return;

    // --- core: renderer, scene, camera -----------------------------------
    const renderer = new WebGLRenderer({
      canvas,
      // Graph and list layers use explicit draw order and disable depth tests.
      depth: false,
      // No MSAA: points, rings and dendrogram edges anti-alias themselves
      // in-shader, so it only adds full-framebuffer cost.
      antialias: false,
      // Intentionally NOT 'high-performance': on macOS that can put WebGL on the
      // discrete GPU while the window composites on the integrated one, forcing a
      // full-framebuffer GPU-to-GPU copy every frame (scales with dpr×resolution
      // — the main full-screen pan cost). 'default' keeps it on the compositor's
      // GPU.
      powerPreference: 'default',
    });
    // Prefer Display P3 on the actual context, but only select its gamut after
    // the drawing-buffer assignment reads back successfully. Three then owns
    // the working-to-output conversion for built-in and custom materials alike.
    const context = renderer.getContext();
    let graphOutputColorSpace: GraphOutputColorSpace = 'srgb';
    if ('drawingBufferColorSpace' in context) {
      try {
        renderer.outputColorSpace = DisplayP3ColorSpace;
        if (context.drawingBufferColorSpace === 'display-p3') {
          graphOutputColorSpace = 'display-p3';
        }
      } catch {
        graphOutputColorSpace = 'srgb';
      }
    }
    const graphWorkingColorSpace =
      graphOutputColorSpace === 'display-p3'
        ? LinearDisplayP3ColorSpace
        : LinearSRGBColorSpace;
    // The app has one Three renderer. Fix its global working space before any
    // graph Color or material is constructed, and keep it stable thereafter.
    ColorManagement.workingColorSpace = graphWorkingColorSpace;
    renderer.outputColorSpace = graphOutputColorSpace;
    const restoreDrawingBufferColorSpace = () => {
      renderer.outputColorSpace = graphOutputColorSpace;
    };
    canvas.addEventListener(
      'webglcontextrestored',
      restoreDrawingBufferColorSpace,
    );

    const scene = new Scene();
    // Orthographic, y-up: world Y is the negated graph Y (graph space is
    // y-down), so a standard camera maps it the right way up.
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    camera.position.z = 10;

    // --- on-demand render loop -------------------------------------------
    // Share Motion's frame with list inertia and camera commits. The render
    // phase runs after their updates and Solid effects, with one draw per frame
    // even when camera, list and async assets all change together.
    let hasRenderedFrame = false;

    const renderFrame = () => {
      profileAxes.positionLabels(camera, props.zoomFactor());
      const { core, halo } = pointLayer;
      const isDarkMode = isDark();
      const showLabels = hasVisiblePointLabels();
      const showPointCores = props.showPoints();

      // Glow off: draw the sharp content (core dots + rings + images + tree)
      // straight to the screen. The halo object is only used by the bloom path.
      if (!props.glow()) {
        halo.visible = false;
        dendrogramAliasHaloLayer.halo.visible = false;
        core.visible = showPointCores;
        graphBackplate.visible = true;
        dendrogramLayer.visible = true;
        pointLabelLayer.visible = showLabels;
        ringLayer.visible = true;
        imageLayer.visible = true;
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        renderOverlays();
        hasRenderedFrame = true;
        canvas.style.visibility = '';
        return;
      }

      // The glow's overlapping halos band when 'over'-composited straight onto an
      // 8-bit screen, so route the glow through the half-float bloom buffer where
      // the accumulation stays smooth.

      // 1) Glow pass: halos only, into the half-float bloom buffer (cleared to
      //    transparent black so the premultiplied halos accumulate from zero).
      halo.visible = true;
      dendrogramAliasHaloLayer.halo.visible = true;
      core.visible = false;
      graphBackplate.visible = false;
      dendrogramLayer.visible = false;
      pointLabelLayer.visible = false;
      ringLayer.visible = false;
      imageLayer.visible = false;
      renderer.setRenderTarget(compositor.target);
      renderer.setClearColor(0x000000, 0);
      renderer.render(scene, camera);
      renderer.setClearColor(getBackgroundColor({ isDark: isDarkMode }), 1);

      // 2) Background + backplate (σ grid + dendrogram edges) to the screen.
      //    Drawn before the composite so the glow sits above them but below
      //    the sharp content drawn last.
      halo.visible = false;
      dendrogramAliasHaloLayer.halo.visible = false;
      graphBackplate.visible = true;
      dendrogramLayer.visible = true;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);

      // 3) Composite the upsampled glow over the background + tree.
      compositor.composite(renderer);

      // 4) Sharp pass: core dots + labels + rings + images over the composite
      //    (the dendrogram edges are already drawn). autoClear off so the
      //    glow/background isn't wiped.
      core.visible = showPointCores;
      dendrogramAliasHaloLayer.halo.visible = false;
      graphBackplate.visible = false;
      dendrogramLayer.visible = false;
      pointLabelLayer.visible = showLabels;
      ringLayer.visible = true;
      imageLayer.visible = true;
      // eslint-disable-next-line @typescript-eslint/naming-convention -- captures three.js renderer.autoClear to restore after render
      const previousAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = previousAutoClear;

      // Leave the scene in a sane default for any stray render.
      graphBackplate.visible = true;
      dendrogramLayer.visible = true;
      dendrogramAliasHaloLayer.halo.visible = false;
      renderOverlays();
      hasRenderedFrame = true;
      canvas.style.visibility = '';
    };
    const scheduleRender = () => {
      frame.render(renderFrame);
    };

    // --- shared derived state --------------------------------------------
    const isDark = () => colorMode() === 'dark';
    // GTK3 on Wayland renders into an integer-scaled window. Its private
    // runtime supplies the ratio of physical output pixels to backing pixels.
    // Keep the browser's page zoom in both the native and ordinary web paths.
    const root = document.documentElement;
    const readPixelRatio = () =>
      window.devicePixelRatio *
      Number(root.dataset['outputScaleCorrection'] ?? 1);
    const [pixelRatio, setPixelRatio] = createSignal(readPixelRatio());
    const syncPixelRatio = () => setPixelRatio(readPixelRatio());
    const observer = new MutationObserver(syncPixelRatio);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-output-scale-correction'],
    });
    onCleanup(() => observer.disconnect());
    createEffect(() => {
      pixelRatio();
      const resolution = matchMedia(
        `(resolution: ${window.devicePixelRatio}dppx)`,
      );
      resolution.addEventListener('change', syncPixelRatio);
      onCleanup(() => resolution.removeEventListener('change', syncPixelRatio));
    });
    const activePredicate = createMemo(() =>
      makeActivePredicate(props.filteredKeys()),
    );
    // Geometry and filter flags cover every point. Only these candidates can
    // contribute an image, label or selection ring in the current frame.
    const profileLayout = createMemo(() => {
      const layout = props.layout();
      return layout?.mode === 'attribute-profile' ? layout : null;
    });
    const pointsByFamily = createMemo(() =>
      profileLayout()
        ? null
        : group(props.points(), (point) => point.item.meta.family_name),
    );
    const pointPresentations = createMemo(() => {
      const family = profileLayout() ? null : props.selectedFamily();
      const keys = new Set(props.visibleDetailKeys());
      if (family !== null) {
        for (const point of pointsByFamily()?.get(family) ?? [])
          keys.add(point.key);
      }
      const selected = props.selectedKey();
      const alias = props.selectedDendrogramAnchor()?.safeName ?? null;
      if (selected !== null) keys.add(selected);
      if (alias !== null) keys.add(alias);
      const points: GraphPointData[] = [];
      for (const key of keys) {
        const point = props.getPointByKey(key);
        if (point) points.push(point);
      }
      return deriveGraphPointPresentations({
        points,
        sampleAxisX: props.sampleAxisX(),
        activeKeys: props.filteredKeys(),
        visibleDetailKeys: props.visibleDetailKeys(),
        selectedKey: selected,
        selectedAliasSourceKey: alias,
        selectedFamilyName: family,
        showSamples: props.showImages(),
        showLabels: props.showFontNames(),
      });
    });
    const pointPresentationByKey = createMemo(() => {
      const presentations = new Map<string, GraphPointPresentation>();
      for (const presentation of pointPresentations()) {
        presentations.set(presentation.point.key, presentation);
      }
      return presentations;
    });
    const pointCoreHiddenKeys = createMemo(() => {
      const keys = new Set<string>();
      for (const presentation of pointPresentations()) {
        if (!presentation.showCore) keys.add(presentation.point.key);
      }
      return keys;
    });
    const hasVisiblePointLabels = createMemo(() =>
      pointPresentations().some((presentation) => presentation.showLabel),
    );
    // The highlight rings to show (selection / family). Each font gets at most
    // one ring (selected wins), dimmed with the same active/dimmed rule as the
    // points and images when it is filtered out / weight-inactive.
    const ringSpecs = createMemo<RingSpec[]>(() => {
      if (profileLayout()) return [];
      const selectedDendrogramAnchor = props.selectedDendrogramAnchor();

      const specs: RingSpec[] = [];
      for (const presentation of pointPresentations()) {
        if (presentation.emphasis === 'none') continue;
        const point = presentation.point;
        specs.push({
          x: point.x,
          y: -point.y,
          color: getClusterColor({
            angle: point.colorAngle,
            colorSpace: graphOutputColorSpace,
          }),
          kind: presentation.emphasis,
          opacity: presentation.isActive ? 1 : FILTERED_OPACITY,
        });
      }
      if (selectedDendrogramAnchor) {
        specs.push({
          x: selectedDendrogramAnchor.x,
          y: -selectedDendrogramAnchor.y,
          color: getClusterColor({
            angle: selectedDendrogramAnchor.colorAngle,
            colorSpace: graphOutputColorSpace,
          }),
          kind: 'selected',
          opacity: activePredicate()(selectedDendrogramAnchor)
            ? 1
            : FILTERED_OPACITY,
        });
      }
      return specs;
    });

    // Ordinary samples are now a direct projection of the per-point primitive
    // presentation; merge-node aliases retain their dendrogram-owned path.
    const imageSpecs = createMemo<ImageSpec[]>(() => {
      const specs: ImageSpec[] = [];
      for (const presentation of pointPresentations()) {
        if (!presentation.showSample) continue;
        const point = presentation.point;
        specs.push({
          key: point.key,
          safeName: point.item.meta.safe_name,
          x: point.x,
          y: -point.y,
          color: getClusterColor({
            angle: point.colorAngle,
            colorSpace: graphOutputColorSpace,
          }),
          opacity: presentation.isActive ? 1 : FILTERED_OPACITY,
        });
      }

      // Merge-node aliases use the same image thinning as
      // ordinary points upstream. Node keys live in their own namespace: the
      // same font may represent several nodes (and its own leaf) at once, and
      // the pooled meshes must not collide — the texture cache still dedupes
      // by safe name, so no extra loads happen.
      for (const anchor of props.dendrogramImageAnchors()) {
        specs.push({
          key: anchor.key,
          safeName: anchor.safeName,
          x: anchor.x,
          y: -anchor.y,
          color: getClusterColor({
            angle: anchor.colorAngle,
            colorSpace: graphOutputColorSpace,
          }),
          opacity: activePredicate()(anchor) ? 1 : FILTERED_OPACITY,
        });
      }
      return specs;
    });

    // Merge nodes whose exemplar image is drawn; the dendrogram layer hides
    // their node dot the same way.
    const anchoredNodeIndexes = createMemo(
      () =>
        new Set(
          props.dendrogramImageAnchors().map((anchor) => anchor.nodeIndex),
        ),
    );

    const activeBranchNodes = createMemo<ReadonlySet<number>>(() => {
      const layout = props.layout();
      return layout && 'topology' in layout
        ? activeDendrogramNodeIndexes(layout.topology, props.filteredKeys())
        : new Set<number>();
    });

    // Only emphasize a selected font's ancestry while that leaf matches the filter.
    const dendrogramHighlight = createMemo<DendrogramHighlight | null>(() => {
      const points = props.dendrogramAncestry();
      if (points.length < 2) return null;
      const selected = props.selectedKey();
      if (!selected || !props.filteredKeys().has(selected)) return null;
      const point = props.getPointByKey(selected);
      return {
        points,
        color: getClusterColor({
          angle: point?.colorAngle,
          colorSpace: graphOutputColorSpace,
        }),
      };
    });

    // --- layers (one scene; render order keeps images over rings over dots) -
    // Each layer owns its own reactive updates from the accessors below; this
    // hook only constructs them, wires the render loop, and sizes the renderer.
    const compositor = createGlowCompositor(graphWorkingColorSpace);
    const scatterGridLayer = createScatterGridLayer({
      lines: () => {
        const layout = props.layout();
        return layout?.mode === 'scatter-plot' ? layout.gridLines : [];
      },
      isDark,
      resolution: props.size,
      requestRender: scheduleRender,
    });
    const dendrogramLayer = createDendrogramLayer({
      edges: props.dendrogramEdges,
      arcs: props.dendrogramArcs,
      dots: props.dendrogramNodeDots,
      imageNodeIndexes: anchoredNodeIndexes,
      highlight: dendrogramHighlight,
      activeKeys: props.filteredKeys,
      activeNodeIndexes: activeBranchNodes,
      isDark,
      colorSpace: graphOutputColorSpace,
      resolution: props.size,
      zoom: props.zoomFactor,
      pixelRatio,
      requestRender: scheduleRender,
    });
    const pointLabelLayer = createPointLabelLayer({
      labels: props.pointLabels,
      presentations: pointPresentationByKey,
      colorSpace: graphOutputColorSpace,
      zoom: props.zoomFactor,
      requestRender: scheduleRender,
    });
    const pointLayer = createPointLayer({
      points: props.points,
      colorSpace: graphOutputColorSpace,
      activePredicate,
      coreHiddenKeys: pointCoreHiddenKeys,
      pixelRatio,
      glowScale: compositor.glowScale,
      requestRender: scheduleRender,
    });
    const dendrogramAliasHaloLayer = createPointLayer({
      points: props.dendrogramNodeDots,
      colorSpace: graphOutputColorSpace,
      activePredicate,
      pixelRatio,
      glowScale: compositor.glowScale,
      requestRender: scheduleRender,
    });
    const ringLayer = createRingLayer({
      specs: ringSpecs,
      zoom: props.zoomFactor,
      requestRender: scheduleRender,
    });
    const imageLayer = createImageLayer({
      specs: imageSpecs,
      sessionKey: props.sessionKey,
      sampleImageUrl: props.sampleImageUrl,
      zoom: props.zoomFactor,
      requestRender: scheduleRender,
    });
    const fontListLayer = createFontListLayer({
      list: props.list,
      size: props.size,
      isDark,
      colorSpace: graphOutputColorSpace,
      sessionKey: props.sessionKey,
      sampleImageUrl: props.sampleImageUrl,
      requestRender: scheduleRender,
    });
    const renderViewportOverlay = createViewportOverlay({
      zoomBounds: props.zoomBounds,
      showCrosshair: props.showCrosshair,
      zoom: props.zoomFactor,
      isDark,
      requestRender: scheduleRender,
    });
    const renderOverlays = () => {
      fontListLayer.render(renderer);
      renderViewportOverlay(renderer, camera, props.zoomFactor());
    };
    const selectedProfilePoint = createMemo(() => {
      const key = props.selectedKey();
      if (!key) return null;
      const point = props.getPointByKey(key);
      if (!point) return null;
      return props.filteredKeys().has(point.item.meta.safe_name) ? point : null;
    });
    const selectedProfileFontKey = () =>
      selectedProfilePoint()?.item.meta.safe_name ?? null;
    const profileAxes = createProfileAxes({
      layout: profileLayout,
      selectedKey: selectedProfileFontKey,
      selectedPointY: () => selectedProfilePoint()?.y ?? null,
      isDark,
      colorSpace: graphOutputColorSpace,
      resolution: props.size,
      requestRender: scheduleRender,
    });
    const graphBackplate = new Group();
    graphBackplate.add(
      scatterGridLayer,
      profileAxes.group,
      createAttributeProfileLayer({
        camera,
        selectedKey: selectedProfileFontKey,
        layout: profileLayout,
        filteredKeys: props.filteredKeys,
        getPointByKey: (fontKey) =>
          props.getPointByKey(profilePointKey(fontKey, 0)),
        colorSpace: graphOutputColorSpace,
        unitsPerPixel: props.zoomFactor,
        requestRender: scheduleRender,
      }),
    );
    scene.add(graphBackplate);
    scene.add(dendrogramLayer);
    scene.add(pointLabelLayer);
    scene.add(pointLayer.core);
    scene.add(pointLayer.halo);
    scene.add(dendrogramAliasHaloLayer.halo);
    scene.add(ringLayer);
    scene.add(imageLayer);

    // --- effect: clear color (theme) -------------------------------------
    // The renderer's clear color is the theme background; each layer handles its
    // own theme response (colors / blending) from the accessors above.
    createEffect(() => {
      renderer.setClearColor(getBackgroundColor({ isDark: isDark() }), 1);
      scheduleRender();
    });

    // --- effect: glow / font-name toggles ---------------------------------
    // `renderFrame` switches between the bloom and straight paths on `glow`
    // and gates the label layer on derived point presentation, but it reads
    // those accessors untracked, so subscribe here.
    createEffect(() => {
      props.glow();
      props.showPoints();
      hasVisiblePointLabels();
      scheduleRender();
    });

    // --- effect: renderer sizing -----------------------------------------
    const drawingBufferSize = new Vector2();
    createEffect(() => {
      const { width, height } = props.size();
      if (width <= 0 || height <= 0) return;
      const nextPixelRatio = pixelRatio();
      const isCanvasSizeChanging =
        canvas.style.width !== `${width}px` ||
        canvas.style.height !== `${height}px` ||
        renderer.getPixelRatio() !== nextPixelRatio;
      if (hasRenderedFrame && isCanvasSizeChanging) {
        canvas.style.visibility = 'hidden';
      }
      renderer.setPixelRatio(nextPixelRatio);
      // The renderer owns both the drawing buffer and the canvas CSS size.
      // Letting `size-full` resize the CSS box first stretches the previous
      // framebuffer until ResizeObserver updates the drawing buffer.
      renderer.setSize(width, height, true);
      // Size the glow buffer from the actual drawing-buffer resolution
      // (getDrawingBufferSize already folds in pixelRatio); the compositor then
      // applies its own GLOW_SCALE. The point sprite + line layers track pixel
      // ratio / resolution via their own accessors.
      renderer.getDrawingBufferSize(drawingBufferSize);
      compositor.setSize(drawingBufferSize.x, drawingBufferSize.y);
      scheduleRender();
    });

    // --- effect: camera sync (matches SVG `xMidYMid meet`) ---------------
    createEffect(() => {
      const { width, height } = props.size();
      const viewBox = props.viewBox();
      if (
        width <= 0 ||
        height <= 0 ||
        viewBox.width <= 0 ||
        viewBox.height <= 0
      ) {
        return;
      }
      // "meet": fit the whole viewBox, letterboxing the longer screen axis.
      const scale = Math.min(width / viewBox.width, height / viewBox.height);
      const visibleWidth = width / scale;
      const visibleHeight = height / scale;
      const centerX = viewBox.x + viewBox.width / 2;
      const centerY = viewBox.y + viewBox.height / 2;

      camera.left = centerX - visibleWidth / 2;
      camera.right = centerX + visibleWidth / 2;
      // World Y is the negated graph Y, so this is a standard y-up camera.
      camera.top = -centerY + visibleHeight / 2;
      camera.bottom = -centerY - visibleHeight / 2;
      camera.updateProjectionMatrix();
      scheduleRender();
    });

    onCleanup(() => {
      cancelFrame(renderFrame);
      canvas.removeEventListener(
        'webglcontextrestored',
        restoreDrawingBufferColorSpace,
      );
      // The layers own their own teardown (Solid disposes their effects /
      // onCleanups with this owner); the compositor and renderer do not.
      compositor.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    });
  });
}
