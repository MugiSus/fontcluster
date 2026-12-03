import { max } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import { Line3, MathUtils, Vector3 } from 'three';
import {
  attributeProfiles,
  PROFILE_ATTRIBUTES,
} from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';
import type { GraphCoordinate } from '@/components/graph/types';

const AXIS_STEP = 40;
const PLOT_HEIGHT = 480;
const STEPS_PER_AXIS = 8;
const SEGMENT_WIDTH = AXIS_STEP / STEPS_PER_AXIS;
export const profileVertexX = (index: number) => index * SEGMENT_WIDTH;
// A sample sits one axis spacing beyond each end of the measured attributes.
const axisVertex = (axis: number) => (axis + 1) * STEPS_PER_AXIS;
export const profileX = (axis: number) => profileVertexX(axisVertex(axis));
const PROFILE_WIDTH = profileX(PROFILE_ATTRIBUTES.length);

export function createAttributeProfileLayout(fonts: FontItemRecord) {
  const rows = attributeProfiles(fonts);
  const limit = Math.max(1, max(rows, (row) => max(row.values, Math.abs)) ?? 0);
  const profileY = scaleLinear()
    .domain([-limit, limit])
    .nice(8)
    .range([PLOT_HEIGHT, 0]);
  const ticks = profileY
    .ticks(8)
    .map((value) => ({ value, y: profileY(value) }));
  const positionByKey = new Map<string, GraphCoordinate>();
  // Equal x spacing lets the renderer and distance queries share the exact
  // polyline without allocating line objects for every font and segment.
  const profiles = new Map<string, Float32Array>();
  rows.forEach(({ item, values }) => {
    const last = values.length - 1;
    positionByKey.set(item.meta.safe_name, {
      x: PROFILE_WIDTH,
      y: profileY(values[last]!),
    });
    const heights = new Float32Array(PROFILE_WIDTH / SEGMENT_WIDTH + 1);
    heights.fill(profileY(values[0]!), 0, axisVertex(0) + 1);
    heights.fill(profileY(values[last]!), axisVertex(last));
    for (let axis = 0; axis < last; axis++) {
      for (let step = 1; step <= STEPS_PER_AXIS; step++) {
        const t = MathUtils.smoothstep(step / STEPS_PER_AXIS, 0, 1);
        heights[axisVertex(axis) + step] = profileY(
          MathUtils.lerp(values[axis]!, values[axis + 1]!, t),
        );
      }
    }
    profiles.set(item.meta.safe_name, heights);
  });
  return {
    mode: 'attribute-profile' as const,
    width: PROFILE_WIDTH,
    height: PLOT_HEIGHT,
    ticks,
    profiles,
    positionByKey,
  };
}

export type AttributeProfileLayout = ReturnType<
  typeof createAttributeProfileLayout
>;

/** Snap to a measured axis first, then compare heights only on that axis. */
export function findProfileOnNearestAxis(
  layout: AttributeProfileLayout,
  keys: ReadonlySet<string>,
  x: number,
  y: number,
) {
  const axis = MathUtils.clamp(
    Math.round((x - profileX(0)) / AXIS_STEP),
    0,
    PROFILE_ATTRIBUTES.length - 1,
  );
  const vertex = axisVertex(axis);
  let closest: string | undefined;
  let bestDistance = Infinity;
  for (const key of keys) {
    const heights = layout.profiles.get(key);
    if (!heights) continue;
    const distance = Math.abs(heights[vertex]! - y);
    if (distance < bestDistance) {
      closest = key;
      bestDistance = distance;
    }
  }
  return closest;
}

/** Closest point on the rendered segments, including the two ends. */
export function findProfileAt(
  layout: AttributeProfileLayout,
  keys: ReadonlySet<string>,
  x: number,
  y: number,
  tolerance: number,
) {
  const lastSegment = layout.width / SEGMENT_WIDTH - 1;
  const start = MathUtils.clamp(Math.floor(x / SEGMENT_WIDTH), 0, lastSegment);
  const query = new Vector3(x, y, 0);
  const line = new Line3();
  const projected = new Vector3();
  let bestSquared = tolerance * tolerance;
  let closest: string | undefined;

  for (const key of keys) {
    const heights = layout.profiles.get(key);
    if (!heights) continue;
    const visit = (i: number) => {
      line.start.set(profileVertexX(i), heights[i]!, 0);
      line.end.set(profileVertexX(i + 1), heights[i + 1]!, 0);
      line.closestPointToPoint(query, true, projected);
      const squared = projected.distanceToSquared(query);
      if (squared < bestSquared || (squared === bestSquared && !closest)) {
        bestSquared = squared;
        closest = key;
      }
    };
    // Beyond the current best horizontal distance no segment can win.
    visit(start);
    for (
      let i = start - 1;
      i >= 0 && (x - profileVertexX(i + 1)) ** 2 <= bestSquared;
      i--
    )
      visit(i);
    for (
      let i = start + 1;
      i <= lastSegment && (profileVertexX(i) - x) ** 2 <= bestSquared;
      i++
    )
      visit(i);
    if (bestSquared === 0) break;
  }
  return closest;
}
