import { max } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import { type Accessor, createMemo } from 'solid-js';
import { DEFAULT_CLUSTERING_CONFIG } from '@/constants/session';
import {
  attributeProfiles,
  resolveProfileAttributes,
} from '@/lib/attribute-profiles';
import type { FontItem } from '@/types/font';
import type { AttributeAxisConfig } from '@/types/session';

const PROFILE_WIDTH = 1200;
const MAX_AXIS_STEP = 140;
const PLOT_HEIGHT = 480;

export const profilePointKey = (fontKey: string, axis: number) =>
  `${axis}:${fontKey}`;

function projectProfiles(
  fonts: readonly FontItem[],
  attributes: readonly string[],
  enableZScoring: boolean,
) {
  const rows = attributeProfiles(fonts, attributes, enableZScoring);
  // Keep zero centered. Empty or all-zero profiles need a nonzero scale.
  const observedLimit = max(rows, (row) => max(row.values, Math.abs)) || 1;
  const limit = enableZScoring ? Math.max(1, observedLimit) : observedLimit;
  // Z-scored profiles highlight axes beyond ±1σ. Raw cosine scores stay well
  // inside ±1, so use their observed RMS around zero as the matching threshold.
  let highlightThreshold = 1;
  if (!enableZScoring) {
    let sumSq = 0;
    let count = 0;
    for (const row of rows) {
      for (const value of row.values) {
        sumSq += value * value;
        count += 1;
      }
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    highlightThreshold = rms > 0 ? rms : limit * 0.5;
  }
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
    // Match the stored heights' precision at exactly ±1σ (e.g. two fonts).
    positiveThresholdY: Math.fround(profileY(highlightThreshold)),
    negativeThresholdY: Math.fround(profileY(-highlightThreshold)),
    ticks,
    profiles,
  };
}

export function createAttributeProfileLayout(
  fonts: Accessor<readonly FontItem[]>,
  configuredAttributes?: readonly AttributeAxisConfig[],
  enableZScoring = DEFAULT_CLUSTERING_CONFIG.enable_z_scoring,
) {
  const attributes = resolveProfileAttributes(configuredAttributes);
  const axisStep =
    attributes.length > 1
      ? Math.min(MAX_AXIS_STEP, PROFILE_WIDTH / (attributes.length - 1))
      : 0;
  const width = attributes.length > 1 ? axisStep * (attributes.length - 1) : 0;
  // Filter changes update the vertical scale and curves together, while the
  // axis arrangement and the user's current camera stay in place.
  const projection = createMemo(() =>
    projectProfiles(fonts(), attributes, enableZScoring),
  );
  return {
    mode: 'attribute-profile' as const,
    enableZScoring,
    attributes,
    axisStep,
    width,
    height: PLOT_HEIGHT,
    get positiveThresholdY() {
      return projection().positiveThresholdY;
    },
    get negativeThresholdY() {
      return projection().negativeThresholdY;
    },
    get ticks() {
      return projection().ticks;
    },
    get profiles() {
      return projection().profiles;
    },
  };
}

export type AttributeProfileLayout = ReturnType<
  typeof createAttributeProfileLayout
>;

export const profileAxisX = (layout: AttributeProfileLayout, axis: number) =>
  axis * layout.axisStep;
