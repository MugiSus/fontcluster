import { max } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import {
  attributeProfiles,
  PROFILE_ATTRIBUTES,
} from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';

const PROFILE_WIDTH = 1200;
const PLOT_HEIGHT = 480;
export const PROFILE_AXIS_STEP =
  PROFILE_WIDTH / Math.max(1, PROFILE_ATTRIBUTES.length - 1);
export const profileX = (axis: number) => axis * PROFILE_AXIS_STEP;
export const profilePointKey = (fontKey: string, axis: number) =>
  `${axis}:${fontKey}`;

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
  const profiles = new Map<string, Float32Array>();
  rows.forEach(({ item, values }) => {
    const heights = Float32Array.from(values, (value) => profileY(value));
    profiles.set(item.meta.safe_name, heights);
  });
  return {
    mode: 'attribute-profile' as const,
    width: PROFILE_WIDTH,
    height: PLOT_HEIGHT,
    positiveThresholdY: profileY(1),
    negativeThresholdY: profileY(-1),
    ticks,
    profiles,
  };
}

export type AttributeProfileLayout = ReturnType<
  typeof createAttributeProfileLayout
>;
