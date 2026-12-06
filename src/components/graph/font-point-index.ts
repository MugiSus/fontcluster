import { type Accessor, createMemo } from 'solid-js';
import { quadtree, type Quadtree } from 'd3-quadtree';
import { appState } from '@/store';
import { getClusterColorAngle } from '@/lib/cluster-colors';
import {
  profileAxisX,
  profilePointKey,
} from './layouts/attribute-profile-layout';
import { activeGraphLayout } from './layouts/active-graph-layout';
import { collectVisibleCartesianImageKeys } from './cartesian-image-visibility';
import { collectVisibleRadialImageKeys } from './radial-image-visibility';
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

export function createFontPointIndex(unitsPerPixel: Accessor<number>) {
  const points = createMemo<GraphPointData[]>(() => {
    const layout = activeGraphLayout();
    if (!layout) return [];
    return Object.values(appState.fonts.displayData).flatMap((item) => {
      const key = item.meta.safe_name;
      const colorAngle = getClusterColorAngle(item.computed?.clustering);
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
      if (layout.mode === 'scatter-plot') {
        const anchor = layout.positionByKey.get(key);
        if (!anchor) return [];
        return [
          {
            key,
            item,
            colorAngle,
            get x() {
              return anchor.x + anchor.offsetX * unitsPerPixel();
            },
            get y() {
              return anchor.y + anchor.offsetY * unitsPerPixel();
            },
          },
        ];
      }
      const position = layout.positionByKey.get(key);
      return position ? [{ key, item, colorAngle, ...position }] : [];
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

  return {
    points,
    getPointByKey: (key: string) => byKey().get(key),
    findNearestSelectablePoint: (x: number, y: number) =>
      selectableTree().find(x, y),
    findSelectablePoint: (x: number, y: number, radius: number) => {
      return selectableTree().find(x, y, radius);
    },
    getVisibleDetailKeys: (
      bounds: GraphVisibleBounds,
      scale: number,
      showImages: boolean,
      showFontNames: boolean,
    ) => {
      // With images hidden and only name labels drawn, the labels are the sole
      // detail this thinning gates, so reduce the normal spacing.
      const isDenseLabelSpacing = !showImages && showFontNames;
      const detailGapPx =
        appState.ui.graphMode === 'scatter-plot'
          ? isDenseLabelSpacing
            ? 40
            : 60
          : isDenseLabelSpacing
            ? 16
            : 32;
      return appState.ui.graphMode === 'radial-tree'
        ? collectVisibleRadialImageKeys(
            selectablePoints(),
            bounds,
            scale,
            detailGapPx,
          )
        : collectVisibleCartesianImageKeys(
            selectableTree(),
            bounds,
            scale,
            detailGapPx,
          );
    },
  };
}
