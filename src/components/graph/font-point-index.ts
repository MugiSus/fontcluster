import { type Accessor, createMemo } from 'solid-js';
import { quadtree, type Quadtree } from 'd3-quadtree';
import { appState } from '@/store';
import { getClusterColorAngle } from '@/lib/cluster-colors';
import {
  profileAxisX,
  profilePointKey,
} from './layouts/attribute-profile-layout';
import { activeGraphLayout } from './layouts/active-graph-layout';
import { createImageVisibility } from './image-visibility';
import { type GraphPointData, type GraphVisibleBounds } from './types';

function getSelectableFontPointData(
  points: GraphPointData[],
  filteredKeys: Set<string>,
): GraphPointData[] {
  return points.filter((point) => filteredKeys.has(point.item.meta.safe_name));
}

function createSelectableFontPointTree(
  points: GraphPointData[],
): Quadtree<GraphPointData> {
  return quadtree<GraphPointData>()
    .x((point) => point.x)
    .y((point) => point.y)
    .addAll(points);
}

export function createFontPointIndex(sampleAxisX: Accessor<number | null>) {
  // Keep session metadata independent of the moving coordinates.
  const samples = createMemo(() =>
    Object.values(appState.fonts.displayData).map((item) => ({
      item,
      key: item.meta.safe_name,
      colorAngle: getClusterColorAngle(item.computed?.clustering),
    })),
  );
  const points = createMemo<GraphPointData[]>(() => {
    const layout = activeGraphLayout();
    if (!layout) return [];
    return samples().flatMap(({ item, key, colorAngle }) => {
      if (layout.mode === 'attribute-profile') {
        const heights = layout.profiles.get(key);
        return heights
          ? Array.from(heights, (y, axis) => ({
              key: profilePointKey(key, axis),
              item,
              colorAngle,
              x: profileAxisX(layout, axis),
              y,
            }))
          : [];
      }
      const position = layout.positionByKey.get(key);
      return position
        ? [{ key, item, colorAngle, x: position.x, y: position.y }]
        : [];
    });
  });
  const byKey = createMemo(
    () => new Map(points().map((point) => [point.key, point])),
  );
  const selectablePoints = createMemo(() =>
    getSelectableFontPointData(points(), appState.fonts.filteredKeys),
  );
  const selectableTree = createMemo(() =>
    createSelectableFontPointTree(selectablePoints()),
  );
  const detailVisibility = createMemo(() => {
    const axis = sampleAxisX();
    const points = selectablePoints();
    // Only the center profile axis participates in image and label spacing.
    // Hit testing above still includes every axis.
    return createImageVisibility(
      axis === null ? points : points.filter((point) => point.x === axis),
    );
  });

  return {
    points,
    getPointByKey: (key: string) => byKey().get(key),
    findNearestSelectablePoint: (x: number, y: number) =>
      selectableTree().find(x, y),
    findSelectablePoint: (x: number, y: number, radius: number) =>
      selectableTree().find(x, y, radius),
    getVisibleDetailKeys: (
      bounds: GraphVisibleBounds,
      scale: number,
      showImages: boolean,
      showFontNames: boolean,
      previous: ReadonlySet<string> | undefined,
    ) => {
      // With images hidden and only name labels drawn, the labels are the sole
      // detail this thinning gates, so reduce the normal spacing.
      const isDenseLabelSpacing = !showImages && showFontNames;
      const detailGapPx =
        appState.ui.graphMode === 'scatter-plot' ||
        appState.ui.graphMode === 'attribute-magnets'
          ? isDenseLabelSpacing
            ? 40
            : 60
          : isDenseLabelSpacing
            ? 16
            : 32;
      return detailVisibility()(
        bounds,
        scale * detailGapPx,
        appState.ui.graphMode === 'attribute-magnets' ? previous : undefined,
      );
    },
  };
}
