import { extent, median, min, range } from 'd3-array';
import { forceCollide, forceSimulation, forceX, forceY } from 'd3-force';
import { quadtree } from 'd3-quadtree';
import { scaleSymlog } from 'd3-scale';
import { type FontItemRecord } from '@/types/font';
import {
  type GraphCoordinate,
  type ScatterGridLine,
} from '@/components/graph/types';
import { type GraphLayoutBase } from './types';

export interface ScatterAxisLabels {
  readonly x: string;
  readonly y?: string;
}

export interface ScatterPlotLayout extends GraphLayoutBase<'scatter-plot'> {
  readonly padding: number;
  readonly gridLines: ScatterGridLine[];
  /** Projected (0σ, 0σ), which need not be the bounds' midpoint. */
  readonly origin: GraphCoordinate;
  /** Present when clustering directly on 1 or 2 analyzed attributes (no PCA). */
  readonly axisLabels?: ScatterAxisLabels;
}

/** Soft scale at which the standardised scatter axes become logarithmic. */
const SYMLOG_CONSTANT = 1.25;
const GRID_PADDING_RATIO = 0.05;

function nearestDistances(points: GraphCoordinate[]) {
  if (points.length < 2) return [];
  const tree = quadtree<GraphCoordinate>()
    .x((point) => point.x)
    .y((point) => point.y)
    .addAll(points);
  return points.map((point) => {
    const { x, y } = point;
    const nearest = tree.remove(point).find(x, y)!;
    tree.add(point);
    return Math.hypot(nearest.x - x, nearest.y - y);
  });
}

export function minimumPointSpacing(points: GraphCoordinate[]) {
  return min(nearestDistances(points)) || 1;
}

interface AxisProjection {
  project: (value: number) => number;
  gridDomain: [number, number] | null;
}

function createAxisProjection(values: number[]): AxisProjection {
  const [min, max] = extent(values);
  if (min == null || max == null || min === max) {
    return { project: () => 0.5, gridDomain: null };
  }

  const scale = scaleSymlog<number, number>()
    .domain([min, max])
    .constant(SYMLOG_CONSTANT);
  return {
    project: (value) => scale(value),
    gridDomain: [
      scale.invert(-GRID_PADDING_RATIO),
      scale.invert(1 + GRID_PADDING_RATIO),
    ],
  };
}

function sigmaGridLines(
  axis: ScatterGridLine['axis'],
  projection: AxisProjection,
  size: number,
): ScatterGridLine[] {
  if (!projection.gridDomain) return [];
  const [min, max] = projection.gridDomain;
  return range(Math.ceil(min), Math.floor(max) + 1).map((sigma) => ({
    axis,
    sigma,
    position:
      size *
      (axis === 'x'
        ? projection.project(sigma)
        : 1 - projection.project(sigma)),
  }));
}

/** Normalized scatter coordinates before either collision relaxation or grid assignment. */
export function projectScatterPoints(displayData: FontItemRecord) {
  const located = Object.values(displayData).flatMap((item) => {
    const coordinate = item.computed?.clustering?.two;
    return coordinate
      ? [{ key: item.meta.safe_name, x: coordinate[0], y: coordinate[1] }]
      : [];
  });
  const projectionX = createAxisProjection(located.map(({ x }) => x));
  const projectionY = createAxisProjection(located.map(({ y }) => y));
  const projected = located.map(({ key, x, y }) => ({
    key,
    x: projectionX.project(x),
    y: 1 - projectionY.project(y),
  }));
  return { projected, projectionX, projectionY };
}

/** Symlog projection of the first two PCs (or 1–2 direct attributes), relaxed to separate crowded points. */
export function createScatterPlotLayout(
  displayData: FontItemRecord,
  axisLabels?: ScatterAxisLabels,
): ScatterPlotLayout {
  const { projected, projectionX, projectionY } =
    projectScatterPoints(displayData);

  // Give a typical nearest-neighbour pair one unit before resolving overlaps.
  // A floor keeps repeated coordinates and single-axis plots from expanding
  // the entire map to accommodate a few extremely small gaps.
  const typical = median(nearestDistances(projected)) ?? 1;
  const spacing = Math.max(
    typical,
    0.35 / Math.sqrt(Math.max(1, projected.length)),
  );
  const nodes = projected.map(({ key, x, y }) => ({
    key,
    x: x / spacing,
    y: y / spacing,
    targetX: x / spacing,
    targetY: y / spacing,
  }));
  const simulation = forceSimulation(nodes)
    .stop()
    .alphaDecay(0.12)
    .force(
      'x',
      forceX<(typeof nodes)[number]>((node) => node.targetX).strength(0.1),
    )
    .force(
      'y',
      forceY<(typeof nodes)[number]>((node) => node.targetY).strength(0.1),
    )
    .force('collide', forceCollide(0.5).iterations(2));
  simulation.tick(48);
  // Finish without the anchors pulling already separated neighbours together.
  simulation.force('x', null).force('y', null).tick(20);

  // D3 collision is a soft constraint. Normalize by the actual closest
  // pair once, applying the same uniform scale to the grid and the origin.
  const gap = minimumPointSpacing(nodes);
  const size = 1 / (spacing * gap);
  const positionByKey = new Map<string, GraphCoordinate>(
    nodes.map(({ key, x, y }) => [key, { x: x / gap, y: y / gap }]),
  );

  const isSingleAxis = Boolean(axisLabels && !axisLabels.y);
  return {
    mode: 'scatter-plot',
    width: size,
    height: size,
    padding: size * GRID_PADDING_RATIO,
    origin: {
      x: size * projectionX.project(0),
      y: size * (1 - projectionY.project(0)),
    },
    positionByKey,
    // Gridlines remain a reference for the original PCA projection; relaxed
    // point positions no longer encode exact sigma values. Single-attribute
    // mode keeps the vertical X σ-gridlines (including σ=0) and adds a single
    // horizontal center spine.
    gridLines: isSingleAxis
      ? [
          ...sigmaGridLines('x', projectionX, size),
          { axis: 'y', sigma: 0, position: size / 2 },
        ]
      : [
          ...sigmaGridLines('x', projectionX, size),
          ...sigmaGridLines('y', projectionY, size),
        ],
    ...(axisLabels ? { axisLabels } : {}),
  };
}
