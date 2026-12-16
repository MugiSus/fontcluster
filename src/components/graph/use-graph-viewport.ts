import { debounce } from '@solid-primitives/scheduled';
import { Gesture } from '@use-gesture/vanilla';
import { getScrollInertia } from '@/lib/scroll-inertia';
import {
  animate,
  cancelFrame,
  frame,
  mix,
  type AnimationPlaybackControls,
} from 'motion';
import {
  type Accessor,
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
} from 'solid-js';
import {
  GRAPH_PADDING,
  MIN_VIEWBOX_SIZE,
  MAX_WHEEL_DELTA,
  MOUSE_WHEEL_ZOOM_DELTA_BASE,
  MOUSE_WHEEL_ZOOM_MAX_STEP,
  MOUSE_WHEEL_ZOOM_MIN_STEP,
  PINCH_ZOOM_DELTA_BASE,
  ZOOM_FACTOR_RATIO,
} from './constants';
import {
  type GraphCoordinate,
  type GraphViewBox,
  type GraphVisibleBounds,
} from './types';
import {
  getGraphCoordinateFromClientPoint,
  getPannedViewBox,
  getViewBoxFittingBounds,
  getViewBoxCenter,
  getViewBoxDeltaFromScreenDelta,
  getZoomedViewBox,
} from './viewbox';

interface UseGraphViewportProps {
  getViewportElement: () => HTMLElement | undefined;
  viewportSize: Accessor<{ width: number; height: number }>;
  graphWidth: Accessor<number>;
  graphHeight: Accessor<number>;
  resetCenter: Accessor<GraphCoordinate | undefined>;
  /** Omit to fit the graph bounds with padding. */
  resetPixelsPerUnit: Accessor<number | undefined>;
  /** Reduce the initial scale if needed to fit the full layout with this inset. */
  resetFitInsetPx: Accessor<number | undefined>;
  onViewportChange: (center: GraphCoordinate) => void;
  isMousePanEnabled: Accessor<boolean>;
  onTap: (event: PointerEvent) => void;
}

export interface GraphViewportController {
  viewBox: Accessor<GraphViewBox>;
  zoomFactor: Accessor<number>;
  isDragging: Accessor<boolean>;
  isPanning: Accessor<boolean>;
  getGraphPointFromEvent: (event: MouseEvent) => GraphCoordinate | null;
  refreshViewportRect: () => void;
  zoomToBounds: (bounds: GraphVisibleBounds) => void;
  stopMotion: () => void;
  handleWheel: (event: WheelEvent) => void;
  handleZoomIn: (focus?: GraphCoordinate) => void;
  handleZoomOut: (focus?: GraphCoordinate) => void;
  handleReset: () => void;
}

declare global {
  interface Window {
    /** Set by the macOS native NSEvent scroll monitor (`hasPreciseScrollingDeltas`). */
    // eslint-disable-next-line @typescript-eslint/naming-convention
    __fontclusterHasPreciseScroll?: boolean;
  }
}

export function isDiscreteWheel(event: WheelEvent): boolean {
  if (typeof window.__fontclusterHasPreciseScroll === 'boolean') {
    return !window.__fontclusterHasPreciseScroll;
  }
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true;
  if (event.deltaX !== 0 || event.deltaY === 0) return false;
  const wheelDeltaY = (event as WheelEvent & { wheelDeltaY?: number })
    .wheelDeltaY;
  if (
    typeof wheelDeltaY === 'number' &&
    wheelDeltaY !== 0 &&
    Math.abs(wheelDeltaY) % 120 === 0
  ) {
    return true;
  }
  return Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50;
}

function clampWheelDelta(delta: number) {
  return Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, delta));
}

function getWheelDeltaUnit(event: WheelEvent, element: Element | undefined) {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    const lineHeight = element
      ? Number.parseFloat(window.getComputedStyle(element).lineHeight)
      : 16;
    return lineHeight || 16;
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return element?.clientHeight || window.innerHeight;
  }

  return 1;
}

function getNormalizedWheelDelta(
  event: WheelEvent,
  element: Element | undefined,
) {
  const unit = getWheelDeltaUnit(event, element);
  return {
    deltaX: clampWheelDelta(event.deltaX * unit),
    deltaY: clampWheelDelta(event.deltaY * unit),
  };
}

export function useGraphViewport(
  props: UseGraphViewportProps,
): GraphViewportController {
  const frameSettings = createMemo(() => ({
    width: props.graphWidth(),
    height: props.graphHeight(),
    center: props.resetCenter(),
    pixelsPerUnit: props.resetPixelsPerUnit(),
    fitInsetPx: props.resetFitInsetPx(),
  }));
  const shortSide = createMemo(() => {
    const size = props.viewportSize();
    return Math.min(size.width, size.height);
  });
  const resetViewBox = createMemo<GraphViewBox>(() => {
    const graph = frameSettings();
    const side = graph.pixelsPerUnit ? shortSide() : 0;
    let span =
      graph.pixelsPerUnit && side > 0 ? side / graph.pixelsPerUnit : undefined;
    if (graph.fitInsetPx !== undefined && span !== undefined) {
      const available = Math.max(side - 2 * graph.fitInsetPx, side / 2);
      span = Math.max(
        span,
        (Math.max(graph.width, graph.height) * side) / available,
      );
    }
    const width = span ?? graph.width + GRAPH_PADDING * 2;
    const height = span ?? graph.height + GRAPH_PADDING * 2;
    return {
      x: (graph.center?.x ?? graph.width / 2) - width / 2,
      y: (graph.center?.y ?? graph.height / 2) - height / 2,
      width,
      height,
    };
  });
  const minimumWidth = () =>
    MIN_VIEWBOX_SIZE / (frameSettings().pixelsPerUnit ?? 1);
  const initialViewBox = untrack(resetViewBox);

  const [viewBox, setViewBox] = createSignal(initialViewBox);
  const [isDragging, setIsDragging] = createSignal(false);
  const [isPanning, setIsPanning] = createSignal(false);
  const finishPanning = debounce(() => setIsPanning(false), 100);

  let motion: AnimationPlaybackControls | undefined;
  let zoomTargetWidth: number | undefined;
  const stopMotion = () => {
    motion?.stop();
    motion = undefined;
    zoomTargetWidth = undefined;
  };

  let latestViewBox = initialViewBox;
  let shouldNotifyViewportChange = false;
  const getCurrentViewBox = () => latestViewBox;

  const commitViewBox = () => {
    const shouldNotify = shouldNotifyViewportChange;
    shouldNotifyViewportChange = false;
    batch(() => {
      setViewBox(latestViewBox);
      if (shouldNotify) {
        setIsPanning(true);
        finishPanning();
        props.onViewportChange(getViewBoxCenter(latestViewBox));
      }
    });
  };

  const queueViewBoxUpdate = (
    nextViewBox: GraphViewBox,
    shouldNotifyChange = false,
  ) => {
    latestViewBox = nextViewBox;
    if (shouldNotifyChange) shouldNotifyViewportChange = true;
    // Motion updates inertia before preRender and draws WebGL in render.
    // Its queue coalesces input without adding another animation frame.
    frame.preRender(commitViewBox);
  };

  createEffect(
    on([frameSettings, resetViewBox], ([settings, nextViewBox], previous) => {
      // Follow resizes while at the default framing. A manual pan or zoom
      // has its own view box and must survive until reset or a layout change.
      if (previous?.[0] === settings && latestViewBox !== previous[1]) return;
      stopMotion();
      cancelFrame(commitViewBox);
      shouldNotifyViewportChange = false;
      // Keep layout geometry and its camera framing in the same paint.
      latestViewBox = nextViewBox;
      setViewBox(nextViewBox);
    }),
  );

  onCleanup(() => {
    stopMotion();
    cancelFrame(commitViewBox);
    shouldNotifyViewportChange = false;
  });

  const zoomFactor = createMemo(() => {
    const currentViewBox = viewBox();
    const currentSize = props.viewportSize();
    if (currentSize.width <= 0 || currentSize.height <= 0) {
      const resetBounds = resetViewBox();
      return Math.max(
        currentViewBox.width / resetBounds.width,
        currentViewBox.height / resetBounds.height,
      );
    }

    return Math.max(
      currentViewBox.width / currentSize.width,
      currentViewBox.height / currentSize.height,
    );
  });

  // Cached viewport client rect. `getBoundingClientRect` forces a layout reflow, so
  // we measure it only at interaction starts (and lazily) instead of on every
  // mouse move — the coordinate math itself is then pure arithmetic.
  let viewportRect: DOMRect | null = null;
  const refreshViewportRect = () => {
    const element = props.getViewportElement();
    viewportRect = element ? element.getBoundingClientRect() : null;
  };

  const getGraphPointFromEvent = (event: MouseEvent) => {
    if (!viewportRect) refreshViewportRect();
    return getGraphCoordinateFromClientPoint({
      clientX: event.clientX,
      clientY: event.clientY,
      rect: viewportRect,
      viewBox: getCurrentViewBox(),
    });
  };

  const panByScreenDelta = ({
    deltaX,
    deltaY,
    isPinching = false,
  }: {
    deltaX: number;
    deltaY: number;
    isPinching?: boolean;
  }) => {
    const delta = getViewBoxDeltaFromScreenDelta({
      deltaX,
      deltaY,
      rect: viewportRect,
      viewBox: getCurrentViewBox(),
    });
    if (!delta || (delta.x === 0 && delta.y === 0)) return;

    queueViewBoxUpdate(
      getPannedViewBox({
        viewBox: getCurrentViewBox(),
        deltaX: delta.x,
        deltaY: delta.y,
      }),
      !isPinching,
    );
  };

  const animateZoom = (target: GraphViewBox) => {
    stopMotion();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      queueViewBoxUpdate(target);
      return;
    }
    const from = getCurrentViewBox();
    const interpolate = mix(from, target);
    const ratio = target.width / from.width;
    zoomTargetWidth = target.width;
    motion = animate(0, 1, {
      duration: 0.22,
      ease: 'easeOut',
      onUpdate: (progress) => {
        // Interpolate scale logarithmically and use the same fraction for
        // translation so the point under the cursor stays in place.
        const t =
          ratio === 1 ? progress : (ratio ** progress - 1) / (ratio - 1);
        // Motion reuses its result object. Solid needs a new snapshot.
        queueViewBoxUpdate(progress === 1 ? target : { ...interpolate(t) });
      },
      onComplete: () => {
        motion = undefined;
        zoomTargetWidth = undefined;
      },
    });
  };

  const zoomInto = ({
    focusX,
    focusY,
    zoomFactor,
    isPinching = false,
  }: {
    focusX: number;
    focusY: number;
    zoomFactor: number;
    isPinching?: boolean;
  }) => {
    if (isPinching) stopMotion();
    const current = getCurrentViewBox();
    // Accumulate wheel steps against the destination while retargeting
    // from the camera's actual position.
    const next = getZoomedViewBox({
      viewBox: current,
      minimumWidth: minimumWidth(),
      focusX,
      focusY,
      zoomFactor:
        (zoomFactor * (zoomTargetWidth ?? current.width)) / current.width,
    });
    if (isPinching) queueViewBoxUpdate(next);
    else animateZoom(next);
  };

  const zoomToBounds = (bounds: GraphVisibleBounds) => {
    const currentViewBox = getCurrentViewBox();
    const rect = props.getViewportElement()?.getBoundingClientRect();
    const nextViewBox = getViewBoxFittingBounds({
      bounds,
      minimumWidth: minimumWidth(),
      aspectRatio:
        rect && rect.height > 0
          ? rect.width / rect.height
          : currentViewBox.width / currentViewBox.height,
    });
    if (!nextViewBox) return;

    animateZoom(nextViewBox);
  };

  const handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    refreshViewportRect();

    const { deltaX, deltaY } = getNormalizedWheelDelta(
      event,
      props.getViewportElement(),
    );

    if (event.ctrlKey || event.metaKey) {
      const focus = getGraphPointFromEvent(event);
      if (!focus) return;

      zoomInto({
        focusX: focus.x,
        focusY: focus.y,
        zoomFactor: ZOOM_FACTOR_RATIO ** (deltaY / PINCH_ZOOM_DELTA_BASE),
        isPinching: !isDiscreteWheel(event),
      });
      return;
    }

    if (!event.shiftKey && deltaY !== 0 && isDiscreteWheel(event)) {
      const focus = getGraphPointFromEvent(event);
      if (!focus) return;

      const step =
        Math.sign(deltaY) *
        Math.min(
          MOUSE_WHEEL_ZOOM_MAX_STEP,
          Math.max(
            MOUSE_WHEEL_ZOOM_MIN_STEP,
            Math.abs(deltaY) / MOUSE_WHEEL_ZOOM_DELTA_BASE,
          ),
        );
      zoomInto({
        focusX: focus.x,
        focusY: focus.y,
        zoomFactor: ZOOM_FACTOR_RATIO ** step,
      });
      return;
    }

    stopMotion();
    panByScreenDelta({ deltaX, deltaY });
  };

  const handleZoomIn = (focus?: GraphCoordinate) => {
    const center = focus ?? getViewBoxCenter(getCurrentViewBox());
    zoomInto({
      focusX: center.x,
      focusY: center.y,
      zoomFactor: ZOOM_FACTOR_RATIO ** -4,
    });
  };

  const handleZoomOut = (focus?: GraphCoordinate) => {
    const center = focus ?? getViewBoxCenter(getCurrentViewBox());
    zoomInto({
      focusX: center.x,
      focusY: center.y,
      zoomFactor: ZOOM_FACTOR_RATIO ** 4,
    });
  };

  const handleReset = () => {
    animateZoom(resetViewBox());
  };

  // Gesture recognition owns pointer capture and multi-touch bookkeeping;
  // this controller remains the only owner of the graph camera.
  createEffect(() => {
    const element = props.getViewportElement();
    const isMousePanEnabled = props.isMousePanEnabled();
    if (!element) return;
    const gestures = new Gesture(
      element,
      {
        onDrag: ({
          event,
          first,
          last,
          tap,
          canceled,
          pinching,
          touches,
          cancel,
          delta,
          velocity,
          direction,
          memo,
        }) => {
          if (!(event instanceof PointerEvent)) return;
          const isMiddleButton: boolean =
            memo ?? (event.buttons === 4 || event.button === 1);
          if (
            event.pointerType !== 'touch' &&
            !isMousePanEnabled &&
            !isMiddleButton
          )
            return;
          if (first) {
            stopMotion();
            refreshViewportRect();
          }
          if (pinching || touches > 1) {
            cancel();
            setIsDragging(false);
            return;
          }
          setIsDragging(!last && !canceled && !tap);
          if (
            canceled ||
            event.type === 'pointercancel' ||
            event.type === 'lostpointercapture'
          )
            return;
          if (tap) {
            refreshViewportRect();
            if (!isMiddleButton) props.onTap(event);
          } else {
            panByScreenDelta({ deltaX: -delta[0], deltaY: -delta[1] });
            const speed = Math.hypot(...velocity) * 1000;
            if (last && speed >= 50) {
              const { keyframes, duration } = getScrollInertia({
                velocity: speed,
                restDelta: 1,
              });
              let previous = 0;
              // Animate screen-space distance along the release velocity.
              // Motion owns playback; camera updates stay in this adapter.
              motion = animate(0, keyframes, {
                duration,
                ease: 'linear',
                onUpdate: (distance) => {
                  const step = ((distance - previous) * 1000) / speed;
                  previous = distance;
                  panByScreenDelta({
                    deltaX: -step * velocity[0] * direction[0],
                    deltaY: -step * velocity[1] * direction[1],
                  });
                },
                onComplete: () => {
                  motion = undefined;
                },
              });
            }
          }
          return isMiddleButton;
        },
        onPinch: ({ first, last, origin, offset, delta, memo }) => {
          if (first) {
            stopMotion();
            refreshViewportRect();
          }
          setIsDragging(!last);
          const previousOrigin = (memo ?? origin) as [number, number];
          const focus = getGraphCoordinateFromClientPoint({
            clientX: previousOrigin[0],
            clientY: previousOrigin[1],
            rect: viewportRect,
            viewBox: getCurrentViewBox(),
          });
          if (focus) {
            zoomInto({
              focusX: focus.x,
              focusY: focus.y,
              zoomFactor: (offset[0] - delta[0]) / offset[0],
              isPinching: true,
            });
            panByScreenDelta({
              deltaX: previousOrigin[0] - origin[0],
              deltaY: previousOrigin[1] - origin[1],
              isPinching: true,
            });
          }
          return origin;
        },
      },
      {
        eventOptions: { passive: false },
        drag: { filterTaps: true, pointer: { keys: false, buttons: [1, 4] } },
        pinch: { pinchOnWheel: false, preventDefault: true },
      },
    );
    onCleanup(() => {
      gestures.destroy();
      stopMotion();
      setIsDragging(false);
    });
  });

  return {
    viewBox,
    zoomFactor,
    isDragging,
    isPanning,
    getGraphPointFromEvent,
    refreshViewportRect,
    zoomToBounds,
    stopMotion,
    handleWheel,
    handleZoomIn,
    handleZoomOut,
    handleReset,
  };
}
