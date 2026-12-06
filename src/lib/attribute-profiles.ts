import { mean, deviation } from 'd3-array';
import { EMPHASIS_ATTRIBUTES } from '@/constants/session';
import { type FontItemRecord } from '@/types/font';

const FONTCLIP_EXCLUDED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'capitals',
  'monospace',
]);

export const PROFILE_ATTRIBUTES = EMPHASIS_ATTRIBUTES.filter(
  (attribute) => !FONTCLIP_EXCLUDED_ATTRIBUTES.has(attribute),
).sort();

export function attributeProfiles(fonts: FontItemRecord) {
  const rows = Object.values(fonts).flatMap((item) => {
    const scoresByAttribute = item.computed?.analysis?.attributes?.default;
    if (!scoresByAttribute) return [];
    const scores: number[] = [];
    for (const attribute of PROFILE_ATTRIBUTES) {
      const score = scoresByAttribute[attribute];
      if (score === undefined || !Number.isFinite(score)) return [];
      scores.push(score);
    }
    return [{ item, scores }];
  });
  // The reference population is the complete set of valid session profiles.
  // D3's deviation uses n-1, so convert it to the population deviation.
  const populationFactor = rows.length
    ? Math.sqrt((rows.length - 1) / rows.length)
    : 0;
  const axes = PROFILE_ATTRIBUTES.map((_, index) => {
    const score = (row: (typeof rows)[number]) => row.scores[index]!;
    return {
      average: mean(rows, score) ?? 0,
      sigma: (deviation(rows, score) ?? 0) * populationFactor,
    };
  });
  return rows.map(({ item, scores }) => ({
    item,
    values: scores.map((score, i) => {
      const { average, sigma } = axes[i]!;
      return sigma > 0 ? (score - average) / sigma : 0;
    }),
  }));
}
