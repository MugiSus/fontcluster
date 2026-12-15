import { forceCollide, forceSimulation } from 'd3-force';
import { randomLcg } from 'd3-random';
import { createMemo, createSignal, onCleanup, untrack } from 'solid-js';
import { MathUtils, Vector2 } from 'three';
import { GRAPH_SIZE } from '@/components/graph/constants';
import type { GraphCoordinate } from '@/components/graph/types';
import {
  DEFAULT_PROFILE_ATTRIBUTES,
  type EmphasisAttribute,
} from '@/constants/session';
import { attributeProfiles } from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';
import { polarPoint } from './radial-tree-layout';
import type { GraphLayoutBase } from './types';

const RING_RADIUS = GRAPH_SIZE * 0.43;
const CLOUD_RADIUS = GRAPH_SIZE * 0.24;
const FIELD_RADIUS = GRAPH_SIZE * 0.3;

export interface AttributeMagnet extends GraphCoordinate {
  readonly id: EmphasisAttribute;
  readonly colorAngle: number;
  readonly isAvailable: boolean;
  readonly isActive: boolean;
  readonly multiplier: number;
}

export interface AttributeMagnetsLayout extends GraphLayoutBase<'attribute-magnets'> {
  readonly magnets: readonly AttributeMagnet[];
  toggle: (axis: number) => void;
  move: (axis: number, position: GraphCoordinate) => void;
  adjustMultiplier: (axis: number, steps: number) => void;
}

function exertsForce(magnet: AttributeMagnet) {
  return magnet.isActive && magnet.multiplier !== 0;
}

function createField(fonts: FontItemRecord) {
  const scores = new Map<string, Float32Array>();
  const count = DEFAULT_PROFILE_ATTRIBUTES.length;
  const magnets = DEFAULT_PROFILE_ATTRIBUTES.map((id, axis) => {
    // Standardize each axis independently. Missing scores must neither exclude
    // a font from the other axes nor contribute a false zero to their means.
    const rows = attributeProfiles(fonts, [id], true);
    for (const { item, values } of rows) {
      const key = item.meta.safe_name;
      const strengths = scores.get(key) ?? new Float32Array(count).fill(NaN);
      // Keep the sign of the z-score and soften the tails towards ±1.
      strengths[axis] = Math.tanh(values[0]! / 1.5);
      scores.set(key, strengths);
    }
    const colorAngle = (axis * 2 * Math.PI) / count;
    // Two lines below each magnet need more space along the vertical sides.
    // Spread those angles slightly while keeping all magnets on the circle.
    const angle = colorAngle - Math.PI / 2 - 0.05 * Math.sin(2 * colorAngle);
    return {
      id,
      colorAngle,
      isAvailable: rows.length > 0,
      isActive: false,
      multiplier: 1,
      ...polarPoint(angle, RING_RADIUS),
    };
  });
  return { magnets, scores };
}

export function createAttributeMagnetsLayout(
  fonts: FontItemRecord,
): AttributeMagnetsLayout {
  const field = createField(fonts);
  const [magnets, setMagnets] = createSignal<readonly AttributeMagnet[]>(
    field.magnets,
  );
  const activeMagnets = createMemo(() =>
    magnets().flatMap((magnet, axis) =>
      exertsForce(magnet) ? [{ magnet, axis }] : [],
    ),
  );
  // D3 owns only these local particles. A repeatable neutral cloud requires
  // neither a clustering result nor a particular order in the session file.
  const random = randomLcg(0.42);
  const nodes = [...field.scores.keys()].sort().map((key) => {
    const position = polarPoint(
      random() * Math.PI * 2,
      Math.sqrt(random()) * CLOUD_RADIUS,
    );
    return {
      key,
      strengths: field.scores.get(key)!,
      ...position,
      vx: 0,
      vy: 0,
    };
  });
  const spacing = Math.min(12, 150 / Math.sqrt(Math.max(1, nodes.length)));
  const simulation = forceSimulation(nodes)
    .stop()
    .force('collide', forceCollide(spacing))
    .tick(12);
  const homes = nodes.map(({ x, y }) => new Vector2(x, y));
  const center = new Vector2(GRAPH_SIZE / 2, GRAPH_SIZE / 2);
  const direction = new Vector2();
  const target = new Vector2();

  // One signed field per active pole. The softened distance keeps the force
  // finite at a pole, and a spring to each home bounds repulsion in open space.
  simulation
    .alphaDecay(0.08)
    .alphaMin(0.025)
    .velocityDecay(0.5)
    .force('field', (alpha) => {
      const active = untrack(activeMagnets);
      const gain = 2.4 / Math.sqrt(Math.max(1, active.length));
      for (const [index, node] of nodes.entries()) {
        target.copy(homes[index]!);
        for (const { magnet, axis } of active) {
          const strength = node.strengths[axis];
          if (!strength) continue;
          direction.subVectors(magnet, node);
          const falloff = 1 + direction.lengthSq() / FIELD_RADIUS ** 2;
          target.addScaledVector(
            direction,
            (strength * gain * magnet.multiplier) / falloff,
          );
        }
        target
          .sub(center)
          .clampLength(0, RING_RADIUS - 30)
          .add(center);
        node.vx += (target.x - node.x) * alpha * 0.26;
        node.vy += (target.y - node.y) * alpha * 0.26;
      }
    });

  // D3 updates particles in place. Invalidate the position readers on each
  // tick without replacing the layout (which would also reset the camera).
  const positions = new Map(nodes.map((node) => [node.key, node]));
  const [positionByKey, publish] = createSignal(positions, { equals: false });
  simulation.on('tick', () => publish(positions));
  onCleanup(() => simulation.stop());

  const update = (axis: number, next: AttributeMagnet) => {
    const previous = magnets()[axis]!;
    if (!previous.isAvailable) return;
    setMagnets((current) => current.with(axis, next));
    if (exertsForce(previous) || exertsForce(next))
      simulation.alpha(1).restart();
  };

  return {
    mode: 'attribute-magnets',
    width: GRAPH_SIZE,
    height: GRAPH_SIZE,
    get positionByKey() {
      return positionByKey();
    },
    get magnets() {
      return magnets();
    },
    toggle(axis) {
      const magnet = magnets()[axis]!;
      update(axis, { ...magnet, isActive: !magnet.isActive });
    },
    move(axis, position) {
      update(axis, { ...magnets()[axis]!, ...position });
    },
    adjustMultiplier(axis, steps) {
      const magnet = magnets()[axis]!;
      // Work in tenths so reversing a scroll lands exactly on the same value.
      const tenths = Math.round(magnet.multiplier * 10) + steps;
      const multiplier = MathUtils.clamp(tenths, -20, 20) / 10;
      // At either limit, a trackpad's momentum shouldn't reheat the field.
      if (multiplier === magnet.multiplier) return;
      update(axis, { ...magnet, multiplier });
    },
  };
}
