import { shuffler } from 'd3-array';
import { quadtree } from 'd3-quadtree';
import { randomLcg } from 'd3-random';
import { MathUtils } from 'three';
import type { GraphCoordinate, GraphVisibleBounds } from './types';

interface DetailPoint extends GraphCoordinate {
  key: string;
}

/**
 * Each point has one zoom threshold for a given layout. A closer competitor
 * keeps its priority even when it is itself hidden, so zooming out can never
 * bring a hidden image back. Panning only changes the bounds.
 */
export function createImageVisibility(points: readonly DetailPoint[]) {
  // A fixed shuffle keeps adjacent tree leaves from suppressing one another
  // in sequence and preserves the order as magnets move the same points.
  const ordered = shuffler(randomLcg(1))([...points]);
  const prior = quadtree<DetailPoint>()
    .x((point) => point.x)
    .y((point) => point.y);
  const entries = ordered.map((point, rank) => {
    const nearest = prior.find(point.x, point.y);
    prior.add(point);
    const distance = nearest
      ? Math.hypot(point.x - nearest.x, point.y - nearest.y)
      : Infinity;
    // Stagger the cutoffs so equally spaced points in a packed disk or a
    // tree don't all switch at the same zoom level.
    const spacing = MathUtils.lerp(0.35, 0.75, rank / ordered.length);
    return { point, maxGap: distance / spacing };
  });

  return (
    bounds: GraphVisibleBounds,
    gap: number,
    previous?: ReadonlySet<string>,
  ) => {
    const keys = new Set<string>();
    for (const { point, maxGap } of entries) {
      if (
        point.x < bounds.minX ||
        point.x > bounds.maxX ||
        point.y < bounds.minY ||
        point.y > bounds.maxY
      )
        continue;
      // Moving magnets can carry neighbors back and forth across the cutoff.
      // Require 30% more room to show an image again, without delaying removal.
      const requiredGap =
        previous?.size && !previous.has(point.key) ? gap * 1.3 : gap;
      if (requiredGap <= maxGap) keys.add(point.key);
    }
    return keys;
  };
}
