import { max } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import { Line3, MathUtils, Vector3 } from 'three';
import {
  attributeProfiles,
  PROFILE_ATTRIBUTES,
} from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';
import type { GraphCoordinate } from '@/components/graph/types';

export const PROFILE_AXIS_STEP = 40;
const PLOT_HEIGHT = 480;
const PICK_RADIUS_PX = 14;
// A sample sits one axis spacing beyond each end of the measured attributes.
export const profileX = (axis: number) => (axis + 1) * PROFILE_AXIS_STEP;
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
  const profiles = new Map<string, Float32Array>();
  rows.forEach(({ item, values }) => {
    const heights = new Float32Array(values.length + 2);
    values.forEach((value, axis) => {
      heights[axis + 1] = profileY(value);
    });
    heights[0] = heights[1]!;
    heights[heights.length - 1] = heights[heights.length - 2]!;
    positionByKey.set(item.meta.safe_name, {
      x: PROFILE_WIDTH,
      y: heights[heights.length - 1]!,
    });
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
    Math.round((x - profileX(0)) / PROFILE_AXIS_STEP),
    0,
    PROFILE_ATTRIBUTES.length - 1,
  );
  const vertex = axis + 1;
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

/** Cubic with linear x and horizontal tangents at both measured values. */
export function profilePath(heights: Float32Array) {
  let path = `M0,${heights[0]}`;
  for (let i = 1; i < heights.length; i++) {
    const x = i * PROFILE_AXIS_STEP;
    path += ` C${x - (2 * PROFILE_AXIS_STEP) / 3},${heights[i - 1]} ${x - PROFILE_AXIS_STEP / 3},${heights[i]} ${x},${heights[i]}`;
  }
  return path;
}

export function findProfileAt(
  layout: AttributeProfileLayout,
  keys: ReadonlySet<string>,
  x: number,
  y: number,
  unitsPerPixel: number,
) {
  const radius = PICK_RADIUS_PX * unitsPerPixel;
  const first = Math.max(0, Math.floor((x - radius) / PROFILE_AXIS_STEP));
  const last = Math.min(
    layout.width / PROFILE_AXIS_STEP - 1,
    Math.floor((x + radius) / PROFILE_AXIS_STEP),
  );
  const query = new Vector3(x, y, 0);
  const line = new Line3();
  const projected = new Vector3();
  let bestSquared = radius * radius;
  let closest: string | undefined;
  for (let span = first; span <= last; span++) {
    const left = span * PROFILE_AXIS_STEP;
    const t0 = Math.max(0, (x - radius - left) / PROFILE_AXIS_STEP);
    const t1 = Math.min(1, (x + radius - left) / PROFILE_AXIS_STEP);
    for (const key of keys) {
      const heights = layout.profiles.get(key);
      if (!heights) continue;
      const start = heights[span]!;
      const delta = heights[span + 1]! - start;
      const y0 = start + delta * MathUtils.smoothstep(t0, 0, 1);
      const y1 = start + delta * MathUtils.smoothstep(t1, 0, 1);
      if (y < Math.min(y0, y1) - radius || y > Math.max(y0, y1) + radius)
        continue;
      // Cubic chord error <= 6 |delta| dt² / 8. Flatten only the pick
      // window, to within a quarter of a screen pixel at the current zoom.
      const steps = Math.max(
        1,
        Math.ceil((t1 - t0) * Math.sqrt((3 * Math.abs(delta)) / unitsPerPixel)),
      );
      line.end.set(left + t0 * PROFILE_AXIS_STEP, y0, 0);
      for (let i = 1; i <= steps; i++) {
        const t = MathUtils.lerp(t0, t1, i / steps);
        line.start.copy(line.end);
        line.end.set(
          left + t * PROFILE_AXIS_STEP,
          start + delta * MathUtils.smoothstep(t, 0, 1),
          0,
        );
        line.closestPointToPoint(query, true, projected);
        const squared = projected.distanceToSquared(query);
        if (squared < bestSquared || (squared === bestSquared && !closest)) {
          closest = key;
          bestSquared = squared;
        }
      }
    }
  }
  return closest;
}
