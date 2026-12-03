import { EMPHASIS_ATTRIBUTES } from '@/constants/session';
import { type FontItemRecord } from '@/types/font';

export const PROFILE_ATTRIBUTES = [...EMPHASIS_ATTRIBUTES].sort();

export function attributeProfiles(fonts: FontItemRecord) {
  const rows = Object.values(fonts).flatMap((item) => {
    const scores = item.attribute_scores;
    return scores?.length === PROFILE_ATTRIBUTES.length &&
      scores.every(Number.isFinite)
      ? [{ item, scores }]
      : [];
  });
  const bounds = PROFILE_ATTRIBUTES.map((_, index) => {
    let min = Infinity;
    let max = -Infinity;
    for (const { scores } of rows) {
      min = Math.min(min, scores[index]!);
      max = Math.max(max, scores[index]!);
    }
    return { min, max };
  });
  return rows.map(({ item, scores }) => ({
    item,
    values: scores.map((value, i) => {
      const { min, max } = bounds[i]!;
      return max > min ? (value - min) / (max - min) : 0.5;
    }),
  }));
}
