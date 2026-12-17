import { cross, flatGroup, shuffler, sum } from 'd3-array';
import { randomLcg } from 'd3-random';
import { createMatrix, munkres } from 'munkres';
import type { FontItemRecord } from '@/types/font';
import type { GraphCoordinate } from '@/components/graph/types';
import { projectScatterPoints } from './scatter-plot-layout';
import type { GraphLayoutBase } from './types';

export type ShuffleSnapLayout = GraphLayoutBase<'shufflesnap'>;

// Kyle McDonald's ShuffleSnap, fast preset (at most 25 × 25 costs per solve).
// https://arxiv.org/abs/2612.06808
const WINDOW_SIZE = 5;
const OFFSETS = [0, Math.floor(WINDOW_SIZE / 2)];

interface Cell extends GraphCoordinate {
  occupant: GraphCoordinate & { key: string };
}

function initialStride(length: number) {
  return 2 ** Math.max(0, Math.ceil(Math.log2(length / WINDOW_SIZE)));
}

/** Each tiling partitions the interleaved subgrids, including clipped edges. */
function windows(cells: Cell[], sx: number, sy: number) {
  return cross(OFFSETS, OFFSETS).flatMap(([ox, oy]) =>
    flatGroup(
      cells,
      ({ x }) => x % sx,
      ({ y }) => y % sy,
      ({ x }) => Math.floor((x / sx - ox) / WINDOW_SIZE),
      ({ y }) => Math.floor((y / sy - oy) / WINDOW_SIZE),
    ).map(([, , , , tile]) => tile),
  );
}

function improveAssignment(tile: readonly Cell[]) {
  if (tile.length < 2) return null;
  const points = tile.map((cell) => cell.occupant);
  const costs = createMatrix(
    points,
    tile,
    (point, cell) => (point.x - cell.x) ** 2 + (point.y - cell.y) ** 2,
  );
  const assignment = munkres(costs);
  const before = sum(costs, (row, i) => row[i]!);
  const after = sum(assignment, ([i, j]) => costs[i]![j]!);
  // Ignore ties, including repeated coordinates on single-attribute plots.
  if (after >= before * (1 - 1e-12)) return null;
  return assignment.map(([i, j]) => ({ cell: tile[j]!, occupant: points[i]! }));
}

export function createShuffleSnapLayout(
  displayData: FontItemRecord,
): ShuffleSnapLayout {
  const { projected } = projectScatterPoints(displayData);
  const width = Math.max(1, Math.ceil(Math.sqrt(projected.length)));
  const height = Math.max(1, Math.ceil(projected.length / width));
  const lastRowOffset = Math.floor((width * height - projected.length) / 2);
  // Shuffle a private copy so revisiting this layout gives the same grid.
  const targets = projected.map(({ key, x, y }) => ({
    key,
    x: x * (width - 1),
    y: y * (height - 1),
  }));
  const cells = shuffler(randomLcg(0))(targets).map((occupant, i) => {
    const y = Math.floor(i / width);
    const x = (i % width) + (y === height - 1 ? lastRowOffset : 0);
    return { x, y, occupant };
  });

  const startX = initialStride(width);
  const startY = initialStride(height);
  for (let scale = 1; ; scale *= Math.SQRT2) {
    const sx = Math.max(1, Math.round(startX / scale));
    const sy = Math.max(1, Math.round(startY / scale));
    const isFinal = sx === 1 && sy === 1;
    const tiles = windows(cells, sx, sy);
    let didMove;
    do {
      didMove = false;
      for (const tile of tiles) {
        const changes = improveAssignment(tile);
        if (!changes) continue;
        for (const { cell, occupant } of changes) cell.occupant = occupant;
        didMove = true;
      }
    } while (isFinal && didMove);
    if (isFinal) break;
  }

  return {
    mode: 'shufflesnap',
    width,
    height,
    positionByKey: new Map(
      cells.map(({ occupant, x, y }) => [
        occupant.key,
        { x: x + 0.5, y: y + 0.5 },
      ]),
    ),
  };
}
