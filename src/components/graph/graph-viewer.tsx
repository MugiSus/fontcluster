import { useFontList } from '@/components/list/use-font-list';
import { GraphListOverlay } from '@/components/list/graph-list-overlay';
import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from 'solid-js';
import { CircleSlash2Icon, LoaderIcon } from 'lucide-solid';
import { isTauri } from '@tauri-apps/api/core';
import { platform } from '@tauri-apps/plugin-os';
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
  SAMPLE_IMAGE_BOX_HEIGHT_PX,
  SAMPLE_IMAGE_BOX_WIDTH_PX,
} from './constants';
import { fontPoints, getGraphPointByKey } from './font-point-index';
import { AttributeProfiles } from './attribute-profiles';
import { getViewBoxCenter } from './viewbox';
import {
  findProfileAt,
  findProfileOnNearestAxis,
} from './layouts/attribute-profile-layout';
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

export interface ViewportControls {
  handleWheel: (event: WheelEvent) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
}

interface GraphViewerProps {
  toolMode: GraphToolMode;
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
  // WebKitGTK passes scaled SVG cursor images to GDK without their image
  // scale. Named cursors let the desktop own sizing on HiDPI displays.
  const cursors =
    isTauri() && platform() === 'linux'
      ? {
          grabbing: 'grabbing',
          drag: 'grab',
          zoom: 'zoom-in',
          select: 'default',
        }
      : {
          grabbing: `url('${import.meta.env.BASE_URL}cursors/hand-grab.svg') 12 12, grabbing`,
          drag: `url('${import.meta.env.BASE_URL}cursors/hand.svg') 12 12, grab`,
          zoom: `url('${import.meta.env.BASE_URL}cursors/zoom-in.svg') 11 11, zoom-in`,
          select: `url('${import.meta.env.BASE_URL}cursors/mouse-pointer-2.svg') 4 4, default`,
        };
  const [zoomBounds, setZoomBounds] = createSignal<GraphVisibleBounds | null>(
    null,
  );
  const [svgElement, setSvgElement] = createSignal<SVGSVGElement>();
  let zoomStartPoint: GraphCoordinate | null = null;
  let zoomStartScreenPoint: { x: number; y: number } | null = null;
  let isZoomStarted = false;

  const { ref: setSvgRef, size: svgSize } = useElementSize<SVGSVGElement>();
  const fontList = useFontList({
    size: svgSize,
    isVisible: () => props.showList,
  });
  const profileLayout = createMemo(() => {
    const layout = activeGraphLayout();
    return layout?.mode === 'attribute-profile' ? layout : null;
  });
  const profileSideMargin = 175;
  const viewport = useGraphViewport({
    getSvgElement: svgElement,
    svgSize,
    graphWidth: () =>
      (activeGraphLayout()?.width ?? GRAPH_SIZE) +
      (profileLayout() ? 2 * profileSideMargin : 0),
    graphHeight: () => activeGraphLayout()?.height ?? GRAPH_SIZE,
    resetCenter: () => {
      const layout = activeGraphLayout();
      if (layout?.mode === 'attribute-profile') {
        return {
          x: layout.width / 2,
          y: layout.height / 2,
        };
      }
      return layout?.mode === 'scatter-plot' ? layout.origin : undefined;
    },
    resetZoom: () => (activeGraphLayout()?.mode === 'scatter-plot' ? 2.5 : 1),
    onViewportChange: (center) => {
      if (!profileLayout()) selection.selectNearestPoint(center);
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

  const selection = useGraphSelection({
    getGraphPointFromEvent: viewport.getGraphPointFromEvent,
    getSelectionRadius: () => 40 * viewport.zoomFactor(),
    findSelectablePoint: (x, y, radius) => {
      const sample = graph.findProfileSample(x, y);
      if (sample) return sample;
      const layout = profileLayout();
      const key =
        layout &&
        findProfileAt(
          layout,
          appState.fonts.filteredKeys,
          x,
          y,
          viewport.zoomFactor(),
        );
      return key
        ? getGraphPointByKey(key)
        : graph.findSelectablePoint(x, y, radius);
    },
    findNearestSelectablePoint: (x, y) => {
      const layout = profileLayout();
      if (!layout) return graph.findNearestSelectablePoint(x, y);
      const key = findProfileOnNearestAxis(
        layout,
        appState.fonts.filteredKeys,
        x,
        y,
      );
      return key ? getGraphPointByKey(key) : undefined;
    },
    findDendrogramAnchor,
    findDendrogramPoint,
    copySelectedFont: (options) => props.copySelectedFont(options),
  });

  // Include layout entry, reset and filter changes. A click or list selection
  // alone must not cause the camera to select the center again.
  createEffect(
    on(
      () =>
        profileLayout() && [viewport.viewBox(), appState.fonts.filteredKeys],
      (profileView) => {
        if (profileView)
          selection.selectNearestPoint(getViewBoxCenter(viewport.viewBox()));
      },
    ),
  );

  const previewKey = createMemo(() => {
    if (!profileLayout()) return selection.selectedKey();
    const key = selection.selectedKey();
    return key && appState.fonts.filteredKeys.has(key) ? key : null;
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
  const pointLabels = createMemo<GraphPointLabel[]>(() =>
    dendrogramTreeLayout()
      ? dendrogramLeafLabels()
      : fontPoints().map((point) => ({
          key: point.key,
          text: point.item.meta.font_name,
          x: point.x,
          y: point.y,
          orientation: 'horizontal' as const,
          colorAngle: point.colorAngle,
        })),
  );

  // When the selection came from a merge-node sample, the floating actions
  // anchor on that node's alias point instead of the represented font's ring
  // point.
  const getSelectedActionAnchorPoint = (key: string) => {
    const point = getGraphPointByKey(key);
    const anchor = selectedDendrogramAnchor();
    if (!point || !anchor) return point;
    return {
      ...point,
      x: anchor.x,
      y: anchor.y,
      colorAngle: anchor.colorAngle,
    };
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
      handleWheel: viewport.handleWheel,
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
    // Measure the SVG rect once per interaction so the per-move coordinate math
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
              <div class='flex size-full flex-col items-center justify-center text-sm text-muted-foreground'>
                <CircleSlash2Icon class='mb-4 size-6' />
                <h2>{t.graph.emptyState.title()}</h2>
                <p class='text-xs'>{t.graph.emptyState.hint()}</p>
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
          list={fontList}
          layout={activeGraphLayout}
          size={svgSize}
          viewBox={viewport.viewBox}
          zoomFactor={viewport.zoomFactor}
          points={fontPoints}
          getPointByKey={getGraphPointByKey}
          filteredKeys={() => appState.fonts.filteredKeys}
          selectedKey={selection.selectedKey}
          selectedDendrogramAnchor={selectedDendrogramAnchor}
          selectedFamily={selection.selectedFamilyName}
          visibleDetailKeys={graph.visibleDetailKeys}
          profileStartPoints={graph.profileStartPoints}
          profileStartImages={graph.profileStartImages}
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
        <svg
          ref={(el) => {
            setSvgElement(el);
            setSvgRef(el);
          }}
          class='relative z-10 size-full touch-none select-none'
          onPointerDown={(event) => {
            viewport.stopInertia();
            if (event.pointerType === 'touch') event.preventDefault();
          }}
          style={{
            cursor: viewport.isDragging()
              ? cursors.grabbing
              : cursors[props.toolMode],
          }}
          viewBox={`${viewport.viewBox().x} ${viewport.viewBox().y} ${viewport.viewBox().width} ${viewport.viewBox().height}`}
          xmlns='http://www.w3.org/2000/svg'
          text-rendering='optimizeSpeed'
        >
          <Show when={profileLayout()}>
            {(layout) => (
              <AttributeProfiles
                layout={layout()}
                viewBox={viewport.viewBox()}
                size={svgSize()}
                activeKey={previewKey()}
                startSamples={graph.profileStartImages()}
                endSamples={graph
                  .profileEndDetails()
                  .filter(
                    (point) => props.showImages || point.key === previewKey(),
                  )}
                zoom={viewport.zoomFactor()}
              />
            )}
          </Show>
          <Show when={zoomBounds()}>
            {(bounds) => (
              <rect
                x={bounds().minX}
                y={bounds().minY}
                width={bounds().maxX - bounds().minX}
                height={bounds().maxY - bounds().minY}
                stroke='currentColor'
                stroke-width={1 * viewport.zoomFactor()}
                stroke-dasharray={`${6 * viewport.zoomFactor()} ${5 * viewport.zoomFactor()}`}
                class='pointer-events-none fill-foreground/5 stroke-foreground'
              />
            )}
          </Show>
        </svg>
      </Show>

      <Show when={props.showList}>
        <GraphListOverlay list={fontList} />
      </Show>
      <Show when={props.showSamples}>
        <Show when={!appState.ui.isSessionLoading}>
          <SelectedFontPreview
            selectedKey={previewKey}
            sampleImageUrl={profileLayout() ? props.sampleImageUrl : undefined}
            renderFontPreview={
              profileLayout() ? undefined : props.renderFontPreview
            }
            viewBox={viewport.viewBox}
            size={svgSize}
            getPointByKey={getSelectedActionAnchorPoint}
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
      <Show
        when={
          graph.allPoints().length > 0 &&
          viewport.isPanning() &&
          appState.ui.draggingFontSource !== 'list'
        }
      >
        <svg
          class='pointer-events-none absolute left-1/2 top-1/2 z-50 size-8 -translate-x-1/2 -translate-y-1/2 text-muted-foreground'
          viewBox='0 0 32 32'
          fill='none'
          stroke='currentColor'
          stroke-width='1'
          aria-hidden='true'
        >
          <path d='M0 16H32M16 0V32' />
        </svg>
      </Show>
    </div>
  );
}
