import { max } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import { DEFAULT_CLUSTERING_CONFIG } from '@/constants/session';
import {
  attributeProfiles,
  resolveProfileAttributes,
} from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';
import type { AttributeAxisConfig } from '@/types/session';

const PROFILE_WIDTH = 1200;
const MAX_AXIS_STEP = 140;
const PLOT_HEIGHT = 480;

export const profilePointKey = (fontKey: string, axis: number) =>
  `${axis}:${fontKey}`;

export function createAttributeProfileLayout(
  fonts: FontItemRecord,
  configuredAttributes?: readonly AttributeAxisConfig[],
  enableZScoring = DEFAULT_CLUSTERING_CONFIG.enable_z_scoring,
) {
  const attributes = resolveProfileAttributes(configuredAttributes);
  const axisStep =
    attributes.length > 1
      ? Math.min(MAX_AXIS_STEP, PROFILE_WIDTH / (attributes.length - 1))
      : 0;
  const width = attributes.length > 1 ? axisStep * (attributes.length - 1) : 0;
  const rows = attributeProfiles(fonts, attributes, enableZScoring);
  // Keep zero centered. Empty or all-zero profiles need a nonzero scale.
  const observedLimit = max(rows, (row) => max(row.values, Math.abs)) || 1;
  const limit = enableZScoring ? Math.max(1, observedLimit) : observedLimit;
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
    enableZScoring,
    attributes,
    axisStep,
    width,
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

export const profileAxisX = (layout: AttributeProfileLayout, axis: number) =>
  axis * layout.axisStep;
