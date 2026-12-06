import { type Accessor, createMemo } from 'solid-js';
import { quadtree } from 'd3-quadtree';
import { MathUtils } from 'three';
import { activeGraphLayout } from './layouts/active-graph-layout';
import { profileAxisX } from './layouts/attribute-profile-layout';
import { getViewBoxCenter } from './viewbox';
import { appState } from '@/store';
import { collectVisibleCartesianImageKeys } from './cartesian-image-visibility';
import {
  type DendrogramImageAnchor,
  dendrogramImageAnchors,
} from './dendrogram-edges';
import { collectVisibleRadialImageKeys } from './radial-image-visibility';
import {
  findNearestSelectableFontPoint,
  findSelectableFontPoint,
  fontPoints,
  getVisibleDetailKeys,
} from './font-point-index';
import { type GraphViewBox, type GraphVisibleBounds } from './types';

const VISIBLE_BOUNDS_PADDING = 24;

interface UseGraphPointsProps {
  svgSize: Accessor<{ width: number; height: number }>;
  viewBox: Accessor<GraphViewBox>;
  zoomFactor: Accessor<number>;
  showImages: Accessor<boolean>;
  showFontNames: Accessor<boolean>;
}

export function useGraphPoints(props: UseGraphPointsProps) {
  // The viewport publishes once per animation frame; derive detail visibility
  // from that same frame instead of retaining a snapshot until movement stops.
  const visibleBounds = createMemo<GraphVisibleBounds | null>(() => {
    const viewBox = props.viewBox();
    const size = props.svgSize();
    if (size.width <= 0 || size.height <= 0) return null;
    const scale = props.zoomFactor();

    return {
      minX:
        viewBox.x +
        viewBox.width / 2 -
        (size.width * scale) / 2 -
        VISIBLE_BOUNDS_PADDING * scale,
      maxX:
        viewBox.x +
        viewBox.width / 2 +
        (size.width * scale) / 2 +
        VISIBLE_BOUNDS_PADDING * scale,
      minY:
        viewBox.y +
        viewBox.height / 2 -
        (size.height * scale) / 2 -
        VISIBLE_BOUNDS_PADDING * scale,
      maxY:
        viewBox.y +
        viewBox.height / 2 +
        (size.height * scale) / 2 +
        VISIBLE_BOUNDS_PADDING * scale,
    };
  });

  const sampleAxisX = createMemo(() => {
    const layout = activeGraphLayout();
    if (layout?.mode !== 'attribute-profile' || layout.attributes.length === 0)
      return null;
    if (layout.axisStep <= 0) return 0;
    const center = getViewBoxCenter(props.viewBox());
    const axis = MathUtils.clamp(
      Math.round(center.x / layout.axisStep),
      0,
      layout.attributes.length - 1,
    );
    return profileAxisX(layout, axis);
  });

  const visibleDetailKeys = createMemo(() => {
    const bounds = visibleBounds();
    if (!bounds || (!props.showImages() && !props.showFontNames()))
      return new Set<string>();
    const axis = sampleAxisX();
    // With labels off, only grid sites next to the image axis can contribute.
    const isAxisOnly = axis !== null && !props.showFontNames();
    if (isAxisOnly && (axis < bounds.minX || axis > bounds.maxX))
      return new Set<string>();
    return getVisibleDetailKeys(
      isAxisOnly ? { ...bounds, minX: axis, maxX: axis } : bounds,
      props.zoomFactor(),
      props.showImages(),
      props.showFontNames(),
    );
  });

  const selectableDendrogramAnchors = createMemo(() =>
    dendrogramImageAnchors().filter((point) =>
      appState.fonts.filteredKeys.has(point.safeName),
    ),
  );

  const selectableDendrogramAnchorTree = createMemo(() =>
    quadtree<DendrogramImageAnchor>()
      .x((point) => point.x)
      .y((point) => point.y)
      .addAll(selectableDendrogramAnchors()),
  );

  const visibleDendrogramImageKeys = createMemo(() => {
    const bounds = visibleBounds();
    if (!bounds) return new Set<string>();

    return appState.ui.graphMode === 'radial-tree'
      ? collectVisibleRadialImageKeys(
          selectableDendrogramAnchors(),
          bounds,
          props.zoomFactor(),
          24,
        )
      : collectVisibleCartesianImageKeys(
          selectableDendrogramAnchorTree(),
          bounds,
          props.zoomFactor(),
          24,
        );
  });

  const findSelectablePoint = (x: number, y: number, radius: number) =>
    findSelectableFontPoint(x, y, radius);

  const findSelectableDendrogramPoint = (
    x: number,
    y: number,
    radius: number,
  ) => selectableDendrogramAnchorTree().find(x, y, radius) ?? null;

  return {
    allPoints: fontPoints,
    sampleAxisX,
    visibleDetailKeys,
    visibleDendrogramImageKeys,
    findSelectablePoint,
    findNearestSelectablePoint: findNearestSelectableFontPoint,
    findSelectableDendrogramPoint,
  };
}
