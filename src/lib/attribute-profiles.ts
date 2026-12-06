import { mean, deviation } from 'd3-array';
import { DEFAULT_PROFILE_ATTRIBUTES } from '@/constants/session';
import { type FontItemRecord } from '@/types/font';
import { type AttributeAxisConfig } from '@/types/session';

export function resolveProfileAttributes(
  configured?: readonly AttributeAxisConfig[],
): string[] {
  if (configured && configured.length > 0) {
    return configured
      .filter((attribute) => attribute.enabled)
      .map((attribute) => attribute.id);
  }
  return [...DEFAULT_PROFILE_ATTRIBUTES];
}

export function attributeProfiles(
  fonts: FontItemRecord,
  attributes: readonly string[],
  enableZScoring: boolean,
) {
  if (attributes.length === 0) return [];
  const rows = Object.values(fonts).flatMap((item) => {
    const defaultScores = item.computed?.analysis?.attributes?.default;
    const customScores = item.computed?.analysis?.attributes?.custom;
    if (!defaultScores && !customScores) return [];
    const values: number[] = [];
    for (const attribute of attributes) {
      const score = defaultScores?.[attribute] ?? customScores?.[attribute];
      if (score == null || !Number.isFinite(score)) return [];
      values.push(score);
    }
    return [{ item, values }];
  });
  if (!enableZScoring) return rows;
  // The reference population is the complete set of valid session profiles.
  // D3's deviation uses n-1, so convert it to the population deviation.
  const populationFactor = rows.length
    ? Math.sqrt((rows.length - 1) / rows.length)
    : 0;
  const axes = attributes.map((_, index) => {
    const score = (row: (typeof rows)[number]) => row.values[index]!;
    return {
      average: mean(rows, score) ?? 0,
      sigma: (deviation(rows, score) ?? 0) * populationFactor,
    };
  });
  return rows.map(({ item, values }) => ({
    item,
    values: values.map((score, i) => {
      const { average, sigma } = axes[i]!;
      return sigma > 0 ? (score - average) / sigma : 0;
    }),
  }));
}
