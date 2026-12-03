import { type Accessor, createMemo } from 'solid-js';
import { quadtree } from 'd3-quadtree';
import { activeGraphLayout } from './layouts/active-graph-layout';
import {
  SAMPLE_IMAGE_BOX_HEIGHT_PX,
  SAMPLE_IMAGE_BOX_WIDTH_PX,
} from './constants';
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
import {
  type GraphPointData,
  type GraphViewBox,
  type GraphVisibleBounds,
} from './types';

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

  const profileStartPoints = createMemo(() => {
    const layout = activeGraphLayout();
    if (layout?.mode !== 'attribute-profile') return [];
    return fontPoints().map((point) => ({
      ...point,
      x: 0,
      y: layout.profiles.get(point.key)![0]!,
    }));
  });
  const profileEdges = createMemo(() => {
    const start = profileStartPoints();
    if (!start.length) return;
    const keys = appState.fonts.filteredKeys;
    const visibleByHeight = (points: GraphPointData[]) =>
      points.filter((point) => keys.has(point.key)).sort((a, b) => a.y - b.y);
    return {
      start: visibleByHeight(start),
      end: visibleByHeight(fontPoints()),
    };
  });

  // Keep one readable sample per vertical interval on each outer axis.
  // Reserve the selected sample's space before filling the remaining gaps.
  const visibleEdgePoints = (points: GraphPointData[]) => {
    const bounds = visibleBounds();
    if (
      !bounds ||
      !points.length ||
      points[0]!.x < bounds.minX ||
      points[0]!.x > bounds.maxX
    )
      return [];
    const key = appState.ui.draggingFontKey ?? appState.ui.selectedFontKey;
    const selected = points.find((point) => key === point.key);
    const gap = (SAMPLE_IMAGE_BOX_HEIGHT_PX + 6) * props.zoomFactor();
    let nextY = -Infinity;
    return points.filter((point) => {
      if (point.y < bounds.minY || point.y > bounds.maxY) return false;
      if (point === selected) return true;
      if (point.y < nextY || (selected && Math.abs(point.y - selected.y) < gap))
        return false;
      nextY = point.y + gap;
      return true;
    });
  };
  const profileEndDetails = createMemo(() =>
    visibleEdgePoints(profileEdges()?.end ?? []),
  );
  const profileStartImages = createMemo(() => {
    const points = visibleEdgePoints(profileEdges()?.start ?? []);
    if (props.showImages()) return points;
    const key = appState.ui.draggingFontKey ?? appState.ui.selectedFontKey;
    return points.filter((point) => point.key === key);
  });
  const visibleDetailKeys = createMemo(() => {
    if (profileEdges())
      return new Set(profileEndDetails().map((point) => point.key));
    const bounds = visibleBounds();
    if (!bounds) return new Set<string>();
    return getVisibleDetailKeys(
      bounds,
      props.zoomFactor(),
      props.showImages(),
      props.showFontNames(),
    );
  });

  const findProfileSample = (x: number, y: number) => {
    const layout = activeGraphLayout();
    if (layout?.mode !== 'attribute-profile') return;
    const radius = (SAMPLE_IMAGE_BOX_HEIGHT_PX * props.zoomFactor()) / 2;
    const isLeft = x < layout.width / 2;
    const sampleX = isLeft ? 0 : layout.width;
    if (
      Math.abs(x - sampleX) >
      (SAMPLE_IMAGE_BOX_WIDTH_PX * props.zoomFactor()) / 2
    )
      return;
    const selected = appState.ui.draggingFontKey ?? appState.ui.selectedFontKey;
    const samples = isLeft ? profileStartImages() : profileEndDetails();
    return samples.find(
      (point) =>
        (props.showImages() || point.key === selected) &&
        Math.abs(y - point.y) <= radius,
    );
  };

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
    profileStartPoints,
    profileStartImages,
    profileEndDetails,
    findProfileSample,
    visibleDetailKeys,
    visibleDendrogramImageKeys,
    findSelectablePoint,
    findNearestSelectablePoint: findNearestSelectableFontPoint,
    findSelectableDendrogramPoint,
  };
}
