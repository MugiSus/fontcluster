import { useFontList } from '@/components/list/use-font-list';
import { GraphListOverlay } from '@/components/list/graph-list-overlay';
import {
  Match,
  Show,
  Switch,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js';
import {
  ChartScatterIcon,
  ChartSplineIcon,
  CircleSlash2Icon,
  GitForkIcon,
  Grid3x3Icon,
  LoaderIcon,
  MagnetIcon,
  WaypointsIcon,
} from 'lucide-solid';
import { useI18n } from '@/i18n';
import { appState } from '@/store';
import { type FontItem, type RenderFontPreview } from '@/types/font';
import { useElementSize } from '@/hooks/use-element-size';
import {
  dendrogramArcs,
  type DendrogramImageAnchor,
  dendrogramEdges,
  dendrogramImageAnchors,
  dendrogramLeafLabels,
  dendrogramNodeDots,
  getDendrogramAncestry,
} from './dendrogram-edges';
import {
  activeGraphLayout,
  dendrogramTreeLayout,
} from './layouts/active-graph-layout';
import {
  GRAPH_SIZE,
  MAGNET_SPACING_PX,
  SCATTER_SPACING_PX,
  SAMPLE_IMAGE_BOX_HEIGHT_PX,
  SAMPLE_IMAGE_BOX_WIDTH_PX,
  SELECTED_RING_RADIUS_PX,
} from './constants';
import { profilePointKey } from './layouts/attribute-profile-layout';
import { AttributeMagnets } from './attribute-magnets';
import { GraphGlLayer } from './gl/graph-gl-layer';
import { SelectedFontActions } from './selected-font-actions';
import { SelectedFontPreview } from './selected-font-preview';
import {
  type CopySelectedFont,
  type GraphCoordinate,
  type GraphPointLabel,
  type GraphToolMode,
  type GraphVisibleBounds,
} from './types';
import { useGraphPoints } from './use-graph-points';
import { useGraphSelection } from './use-graph-selection';
import { useGraphViewport } from './use-graph-viewport';

const POINTER_DRAG_THRESHOLD_PX = 4;
// Leave room for the magnet labels and the filter tab below the ring.
const MAGNET_INSET_PX = 72;

export interface ViewportControls {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
}

interface GraphViewerProps {
  toolMode: GraphToolMode;
  isAutoSelectEnabled: boolean;
  showPoints: boolean;
  showImages: boolean;
  showSamples: boolean;
  showFontNames: boolean;
  showGlow: boolean;
  showList: boolean;
  showHud: boolean;
  sessionKey: string;
  sampleImageUrl: (safeName: string) => string | undefined;
  copySelectedFont: CopySelectedFont;
  applySelectedFont?: ((item: FontItem) => Promise<void>) | undefined;
  renderFontPreview?: RenderFontPreview | undefined;
  onViewportControlsChange?: (controls: ViewportControls | null) => void;
}

export function GraphViewer(props: GraphViewerProps) {
  const { t } = useI18n();
  const [zoomBounds, setZoomBounds] = createSignal<GraphVisibleBounds | null>(
    null,
  );
  const [viewportElement, setViewportElement] = createSignal<HTMLDivElement>();
  let zoomStartPoint: GraphCoordinate | null = null;
  let zoomStartScreenPoint: { x: number; y: number } | null = null;
  let isZoomStarted = false;

  const { ref: setViewportRef, size: svgSize } =
    useElementSize<HTMLDivElement>();
  const fontList = useFontList({
    size: svgSize,
    isVisible: () => props.showList,
  });
  const profileLayout = createMemo(() => {
    const layout = activeGraphLayout();
    return layout?.mode === 'attribute-profile' ? layout : null;
  });
  const magnetsLayout = createMemo(() => {
    const layout = activeGraphLayout();
    return layout?.mode === 'attribute-magnets' ? layout : null;
  });
  const viewport = useGraphViewport({
    getViewportElement: viewportElement,
    viewportSize: svgSize,
    graphWidth: () => activeGraphLayout()?.width ?? GRAPH_SIZE,
    graphHeight: () => activeGraphLayout()?.height ?? GRAPH_SIZE,
    resetCenter: () => {
      const layout = activeGraphLayout();
      if (layout?.mode === 'attribute-profile') {
        return {
          x: layout.width / 2,
          y: layout.height / 2,
        };
      }
      return layout?.mode === 'scatter-plot' ||
        layout?.mode === 'attribute-magnets'
        ? layout.origin
        : undefined;
    },
    resetPixelsPerUnit: () => {
      const mode = activeGraphLayout()?.mode;
      if (mode === 'scatter-plot' || mode === 'shufflesnap')
        return SCATTER_SPACING_PX;
      if (mode === 'attribute-magnets') return MAGNET_SPACING_PX;
      return undefined;
    },
    resetFitInsetPx: () => {
      if (magnetsLayout()) return MAGNET_INSET_PX;
      if (activeGraphLayout()?.mode === 'shufflesnap') return 32;
      return undefined;
    },
    onViewportChange: (center) => {
      if (props.isAutoSelectEnabled) selection.selectNearestPoint(center);
    },
    isMousePanEnabled: () => props.toolMode === 'drag',
    onTap: (event) => selection.selectFromMouseEvent(event),
  });
  const graph = useGraphPoints({
    svgSize,
    viewBox: viewport.viewBox,
    zoomFactor: viewport.zoomFactor,
    showImages: () => props.showImages,
    showFontNames: () => props.showFontNames,
  });
  // Hit-test for the merge-node samples: the image box around each visible
  // anchor (the same set the GL layer draws — see the memo below), nearest
  // centre winning. Referenced before the memo's declaration, but only ever
  // called from mouse events, well after setup.
  const findDendrogramAnchor = (
    x: number,
    y: number,
  ): DendrogramImageAnchor | null => {
    const zoom = viewport.zoomFactor();
    const halfWidth = (SAMPLE_IMAGE_BOX_WIDTH_PX / 2) * zoom;
    const halfHeight = (SAMPLE_IMAGE_BOX_HEIGHT_PX / 2) * zoom;
    let nearest: DendrogramImageAnchor | null = null;
    let nearestDistance = Infinity;
    for (const anchor of dendrogramNodeImageAnchors()) {
      const dx = x - anchor.x;
      const dy = y - anchor.y;
      if (Math.abs(dx) > halfWidth || Math.abs(dy) > halfHeight) continue;
      const distance = Math.hypot(dx, dy);
      if (distance < nearestDistance) {
        nearest = anchor;
        nearestDistance = distance;
      }
    }
    return nearest;
  };

  const findDendrogramPoint = (
    x: number,
    y: number,
    radius: number,
  ): DendrogramImageAnchor | null => {
    return graph.findSelectableDendrogramPoint(x, y, radius);
  };

  // The font selection is shared with the list. Only its axis belongs to this view.
  const [selectedProfileAxis, setSelectedProfileAxis] = createSignal(0);
  const pickProfile = (x: number, y: number, radius?: number) => {
    const layout = profileLayout();
    const point =
      radius === undefined
        ? graph.findNearestSelectablePoint(x, y)
        : graph.findSelectablePoint(x, y, radius);
    if (point && layout) {
      setSelectedProfileAxis(
        layout.axisStep > 0 ? Math.round(point.x / layout.axisStep) : 0,
      );
    }
    return point;
  };
  const selection = useGraphSelection({
    getGraphPointFromEvent: viewport.getGraphPointFromEvent,
    getSelectionRadius: () => SELECTED_RING_RADIUS_PX * viewport.zoomFactor(),
    findSelectablePoint: (x, y, radius) =>
      profileLayout()
        ? pickProfile(x, y, radius)
        : graph.findSelectablePoint(x, y, radius),
    findNearestSelectablePoint: (x, y) =>
      profileLayout()
        ? pickProfile(x, y)
        : graph.findNearestSelectablePoint(x, y),
    findDendrogramAnchor,
    findDendrogramPoint,
    clearOnEmptyClick: () => {
      const mode = activeGraphLayout()?.mode;
      return (
        mode === 'attribute-profile' ||
        mode === 'scatter-plot' ||
        mode === 'shufflesnap' ||
        mode === 'attribute-magnets'
      );
    },
    copySelectedFont: (options) => props.copySelectedFont(options),
  });

  const previewKey = createMemo(() => {
    const key = selection.selectedKey();
    if (!key) return null;
    const profile = profileLayout();
    if (profile) {
      return appState.fonts.filteredKeys.has(key) && profile.profiles.has(key)
        ? key
        : null;
    }
    const magnets = magnetsLayout();
    return magnets && !magnets.positionByKey.has(key) ? null : key;
  });

  const clampedProfileAxis = () => {
    const layout = profileLayout();
    if (!layout || layout.attributes.length === 0) return 0;
    return Math.min(selectedProfileAxis(), layout.attributes.length - 1);
  };

  const selectedPointKey = createMemo(() => {
    const key = previewKey();
    return key && profileLayout()
      ? profilePointKey(key, clampedProfileAxis())
      : key;
  });

  // Curve geometry only changes at half-octave zoom thresholds. Sampling uses
  // the lower world-per-pixel bound, so every bucket is conservative while
  // avoiding a full tree rebuild for every wheel event.
  const dendrogramCurveZoom = createMemo(() => {
    const zoom = viewport.zoomFactor();
    return zoom > 0 ? 2 ** (Math.floor(Math.log2(zoom) * 2) / 2) : 1;
  });
  const visibleDendrogramEdges = createMemo(() =>
    dendrogramEdges(dendrogramCurveZoom()),
  );
  const dendrogramAncestry = createMemo(() =>
    getDendrogramAncestry(selection.selectedKey(), dendrogramCurveZoom()),
  );

  const selectedDendrogramAnchor = createMemo<DendrogramImageAnchor | null>(
    () => {
      const nodeIndex = selection.selectedDendrogramNode();
      if (nodeIndex === null) return null;
      return (
        dendrogramImageAnchors().find(
          (candidate) => candidate.nodeIndex === nodeIndex,
        ) ?? null
      );
    },
  );

  // Merge-node exemplar images for the dendrogram mode, following the images
  // toggle and the same screen-space thinning used by ordinary graph points.
  // This memo is the single source of the visible merge-node images: the GL
  // image layer draws exactly these, and image-box hit-testing resolves against
  // the same set. Dot hit-testing is independent so image-hidden nodes still
  // behave like selectable graph points.
  const dendrogramNodeImageAnchors = createMemo<DendrogramImageAnchor[]>(() => {
    if (!props.showImages) return [];
    const keys = graph.visibleDendrogramImageKeys();
    return dendrogramImageAnchors().filter((anchor) => keys.has(anchor.key));
  });

  // Tree labels follow their leaf layout; scatter labels sit below each point.
  const pointLabels = createMemo<GraphPointLabel[]>(() => {
    if (!props.showFontNames) return [];
    if (dendrogramTreeLayout()) return dendrogramLeafLabels();
    // Profile layouts have one position per font per axis. Shape only the
    // names admitted by the common screen-space detail selection.
    if (profileLayout()) {
      const labels: GraphPointLabel[] = [];
      for (const key of graph.visibleDetailKeys()) {
        const point = graph.getPointByKey(key);
        if (point)
          labels.push({
            key,
            text: point.item.meta.font_name,
            x: point.x,
            y: point.y,
            orientation: 'angled',
            angle: -Math.PI / 6,
            colorAngle: point.colorAngle,
          });
      }
      return labels;
    }
    return graph.allPoints().map((point) => ({
      key: point.key,
      text: point.item.meta.font_name,
      x: point.x,
      y: point.y,
      orientation: 'horizontal',
      colorAngle: point.colorAngle,
    }));
  });

  // When the selection came from a merge-node sample, the floating actions
  // anchor on that node's alias point instead of the represented font's ring
  // point.
  const getSelectedActionAnchorPoint = (key: string) => {
    if (profileLayout())
      return graph.getPointByKey(profilePointKey(key, clampedProfileAxis()));
    const point = graph.getPointByKey(key);
    const anchor = selectedDendrogramAnchor();
    if (!point || !anchor) return point;
    return {
      ...point,
      x: anchor.x,
      y: anchor.y,
      colorAngle: anchor.colorAngle,
    };
  };

  const getPreviewAnchorPoint = (key: string) => {
    const layout = profileLayout();
    return layout
      ? graph.getPointByKey(
          profilePointKey(key, Math.max(0, layout.attributes.length - 1)),
        )
      : getSelectedActionAnchorPoint(key);
  };

  // When a font is selected, the zoom buttons pivot around it instead of the
  // viewport center, keeping the current selection under the cursor as it grows
  // or shrinks. Falls back to center-based zoom when nothing is selected.
  const getZoomFocus = (): GraphCoordinate | undefined => {
    const key = selection.selectedKey();
    if (!key) return undefined;
    const point = getSelectedActionAnchorPoint(key);
    return point ? { x: point.x, y: point.y } : undefined;
  };

  onMount(() => {
    props.onViewportControlsChange?.({
      zoomIn: () => viewport.handleZoomIn(getZoomFocus()),
      zoomOut: () => viewport.handleZoomOut(getZoomFocus()),
      resetView: viewport.handleReset,
    });
  });

  onCleanup(() => {
    props.onViewportControlsChange?.(null);
  });

  const clearZoom = () => {
    zoomStartPoint = null;
    zoomStartScreenPoint = null;
    isZoomStarted = false;
    setZoomBounds(null);
  };

  const handleMouseMove = (event: MouseEvent) => {
    if (event.buttons === 1) {
      if (props.toolMode === 'zoom') {
        if (
          zoomStartScreenPoint &&
          Math.hypot(
            event.clientX - zoomStartScreenPoint.x,
            event.clientY - zoomStartScreenPoint.y,
          ) > POINTER_DRAG_THRESHOLD_PX
        ) {
          isZoomStarted = true;
        }
        if (!isZoomStarted) return;
        if (!zoomStartPoint) return;

        const point = viewport.getGraphPointFromEvent(event);
        if (!point) return;

        setZoomBounds({
          minX: Math.min(zoomStartPoint.x, point.x),
          maxX: Math.max(zoomStartPoint.x, point.x),
          minY: Math.min(zoomStartPoint.y, point.y),
          maxY: Math.max(zoomStartPoint.y, point.y),
        });
        return;
      }
      if (props.toolMode === 'select') {
        selection.trackDraggingSelection(event);
        return;
      }
    }
  };

  const handleMouseDown = (event: MouseEvent) => {
    // Measure the viewport rect once per interaction so the per-move coordinate math
    // stays reflow-free.
    viewport.refreshViewportRect();
    if (event.button === 1) {
      event.preventDefault();
      selection.clearDraggingSelection();
      return;
    }
    if (event.button === 2 && props.toolMode === 'zoom') {
      selection.clearDraggingSelection();
      zoomStartPoint = viewport.getGraphPointFromEvent(event);
      zoomStartScreenPoint = { x: event.clientX, y: event.clientY };
      isZoomStarted = false;
      setZoomBounds(null);
      return;
    }
    if (event.button === 0) {
      if (props.toolMode === 'drag') {
        selection.clearDraggingSelection();
        return;
      }
      if (props.toolMode === 'zoom') {
        selection.clearDraggingSelection();
        zoomStartPoint = viewport.getGraphPointFromEvent(event);
        zoomStartScreenPoint = { x: event.clientX, y: event.clientY };
        isZoomStarted = false;
        setZoomBounds(null);
        return;
      }
      if (props.toolMode === 'select') {
        selection.trackDraggingSelection(event);
      }
    }
  };

  const handleMouseUp = (event: MouseEvent) => {
    if (event.button === 1) {
      return;
    }
    if (props.toolMode === 'zoom' && event.button === 2) {
      if (
        zoomStartPoint &&
        zoomStartScreenPoint &&
        Math.hypot(
          event.clientX - zoomStartScreenPoint.x,
          event.clientY - zoomStartScreenPoint.y,
        ) <= POINTER_DRAG_THRESHOLD_PX
      ) {
        viewport.handleZoomOut(zoomStartPoint);
      }
      clearZoom();
      return;
    }
    if (event.button === 2) {
      return;
    }
    if (props.toolMode === 'drag') {
      return;
    }
    if (props.toolMode === 'zoom') {
      const bounds = zoomBounds();
      if (isZoomStarted && bounds) {
        viewport.zoomToBounds(bounds);
      } else if (event.button === 0 && zoomStartPoint) {
        viewport.handleZoomIn(zoomStartPoint);
      }
      clearZoom();
      return;
    }
    if (props.toolMode === 'select') {
      if (event.button === 0) {
        selection.selectFromMouseEvent(event);
      }
      return;
    }
  };

  const hasDisplayData = createMemo(
    () => Object.keys(appState.fonts.displayData).length > 0,
  );

  const emptyStateMessage = createMemo(() => {
    if (!hasDisplayData()) {
      return {
        title: t.graph.emptyState.noData.title(),
        hint: t.graph.emptyState.noData.hint(),
      };
    }
    switch (appState.ui.graphMode) {
      case 'attribute-magnets':
      case 'attribute-profile':
        if (appState.fonts.filteredKeys.size === 0) {
          return {
            title: t.graph.emptyState.noMatches.title(),
            hint: t.graph.emptyState.noMatches.hint(),
          };
        }
        return {
          title: t.graph.emptyState.analysisIncomplete.title(),
          hint: t.graph.emptyState.analysisIncomplete.hint(),
        };
      default:
        return {
          title: t.graph.emptyState.clusteringIncomplete.title(),
          hint: t.graph.emptyState.clusteringIncomplete.hint(),
        };
    }
  });

  return (
    <div
      class='relative flex size-full items-center justify-center bg-background'
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={() => {
        clearZoom();
        selection.clearDraggingSelection();
      }}
      onWheel={viewport.handleWheel}
      onContextMenu={(event) => event.preventDefault()}
      onAuxClick={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
    >
      <Show
        when={graph.allPoints().length > 0}
        fallback={
          <Show
            when={appState.ui.isSessionLoading}
            fallback={
              <div class='flex size-full flex-col items-center justify-center gap-1.5 text-center text-sm text-muted-foreground'>
                <div class='mb-2.5'>
                  <Switch fallback={<CircleSlash2Icon class='size-6' />}>
                    <Match when={!hasDisplayData()}>
                      <CircleSlash2Icon class='size-6' />
                    </Match>
                    <Match when={appState.ui.graphMode === 'attribute-profile'}>
                      <ChartSplineIcon class='size-6' />
                    </Match>
                    <Match when={magnetsLayout()}>
                      <MagnetIcon class='size-6' />
                    </Match>
                    <Match when={appState.ui.graphMode === 'scatter-plot'}>
                      <ChartScatterIcon class='size-6' />
                    </Match>
                    <Match when={appState.ui.graphMode === 'shufflesnap'}>
                      <Grid3x3Icon class='size-6' />
                    </Match>
                    <Match when={appState.ui.graphMode === 'horizontal-tree'}>
                      <GitForkIcon class='size-6 -rotate-90' />
                    </Match>
                    <Match when={appState.ui.graphMode === 'radial-tree'}>
                      <WaypointsIcon class='size-6' />
                    </Match>
                  </Switch>
                </div>
                <h2 class='leading-relaxed'>{emptyStateMessage().title}</h2>
                <p class='text-xs leading-relaxed'>
                  {emptyStateMessage().hint}
                </p>
              </div>
            }
          >
            <div class='flex size-full items-center justify-center'>
              <LoaderIcon
                class='size-8 animate-spin text-muted-foreground'
                stroke-width={1}
              />
            </div>
          </Show>
        }
      >
        <GraphGlLayer
          ariaLabel={
            profileLayout()
              ? t.graph.modes.attributeChart()
              : magnetsLayout()
                ? t.graph.modes.attributeMagnets()
                : appState.ui.graphMode === 'shufflesnap'
                  ? t.graph.modes.shuffleSnap()
                  : undefined
          }
          list={fontList}
          layout={activeGraphLayout}
          size={svgSize}
          zoomBounds={zoomBounds}
          showCrosshair={() =>
            props.isAutoSelectEnabled &&
            viewport.isPanning() &&
            appState.ui.draggingFontSource !== 'list'
          }
          viewBox={viewport.viewBox}
          zoomFactor={viewport.zoomFactor}
          points={graph.allPoints}
          sampleAxisX={graph.sampleAxisX}
          getPointByKey={graph.getPointByKey}
          filteredKeys={() => appState.fonts.filteredKeys}
          selectedKey={selectedPointKey}
          selectedDendrogramAnchor={selectedDendrogramAnchor}
          selectedFamily={selection.selectedFamilyName}
          visibleDetailKeys={graph.visibleDetailKeys}
          showPoints={() => props.showPoints}
          showImages={() => props.showImages}
          showFontNames={() => props.showFontNames}
          glow={() => props.showGlow}
          dendrogramEdges={visibleDendrogramEdges}
          dendrogramArcs={dendrogramArcs}
          dendrogramNodeDots={dendrogramNodeDots}
          dendrogramImageAnchors={dendrogramNodeImageAnchors}
          pointLabels={pointLabels}
          dendrogramAncestry={dendrogramAncestry}
          sessionKey={() => props.sessionKey}
          sampleImageUrl={props.sampleImageUrl}
        />
        <div
          ref={(el) => {
            setViewportElement(el);
            setViewportRef(el);
          }}
          class='relative z-10 size-full touch-none select-none'
          onPointerDown={(event) => {
            viewport.stopMotion();
            if (event.pointerType === 'touch') event.preventDefault();
          }}
          style={{
            cursor: viewport.isDragging()
              ? `url('${import.meta.env.BASE_URL}cursors/hand-grab.svg') 12 12, grabbing`
              : props.toolMode === 'drag'
                ? `url('${import.meta.env.BASE_URL}cursors/hand.svg') 12 12, grab`
                : props.toolMode === 'zoom'
                  ? `url('${import.meta.env.BASE_URL}cursors/zoom-in.svg') 11 11, zoom-in`
                  : `url('${import.meta.env.BASE_URL}cursors/mouse-pointer-2.svg') 4 4, default`,
          }}
        />
      </Show>

      <Show when={props.showList}>
        <GraphListOverlay list={fontList} />
      </Show>
      <Show when={graph.allPoints().length > 0 && magnetsLayout()} keyed>
        {(layout) => <AttributeMagnets layout={layout} viewport={viewport} />}
      </Show>
      <Show when={props.showSamples}>
        <Show when={!appState.ui.isSessionLoading}>
          <SelectedFontPreview
            showSelectionRing={!profileLayout()}
            selectedKey={previewKey}
            sampleImageUrl={props.sampleImageUrl}
            renderFontPreview={props.renderFontPreview}
            viewBox={viewport.viewBox}
            size={svgSize}
            getPointByKey={getPreviewAnchorPoint}
          />
        </Show>
      </Show>
      <Show when={props.showHud}>
        <SelectedFontActions
          selectedKey={selection.selectedKey}
          isDragging={selection.isDragging}
          viewBox={viewport.viewBox}
          size={svgSize}
          getPointByKey={getSelectedActionAnchorPoint}
          copySelectedFont={props.copySelectedFont}
          applySelectedFont={props.applySelectedFont}
        />
      </Show>
    </div>
  );
}
