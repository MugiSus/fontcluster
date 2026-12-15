import { forceCollide, forceSimulation } from 'd3-force';
import { packEnclose } from 'd3-hierarchy';
import { randomLcg } from 'd3-random';
import { createMemo, createSignal, onCleanup, untrack } from 'solid-js';
import { MathUtils, Vector2 } from 'three';
import type { GraphCoordinate } from '@/components/graph/types';
import {
  DEFAULT_PROFILE_ATTRIBUTES,
  type EmphasisAttribute,
} from '@/constants/session';
import { attributeProfiles } from '@/lib/attribute-profiles';
import type { FontItemRecord } from '@/types/font';
import {
  minimumPointSpacing,
  type ScatterPlotLayout,
} from './scatter-plot-layout';
import type { GraphLayoutBase } from './types';

// Pull at one standard deviation, before distance falloff.
const MAGNET_STRENGTH = 0.05;
// With 50% velocity decay a resting font covers at most 1/8 of the gap on
// its first tick, even for an extreme score at 3×.
const MAX_PULL_PER_TICK = 0.25;

export interface AttributeMagnet extends GraphCoordinate {
  readonly id: EmphasisAttribute;
  readonly colorAngle: number;
  readonly isAvailable: boolean;
  readonly isActive: boolean;
  readonly multiplier: number;
}

export interface AttributeMagnetsLayout extends GraphLayoutBase<'attribute-magnets'> {
  readonly origin: GraphCoordinate;
  readonly ringSpacing: number;
  readonly magnets: readonly AttributeMagnet[];
  readonly activeMagnets: readonly AttributeMagnet[];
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
      const profile = scores.get(key) ?? new Float32Array(count).fill(NaN);
      profile[axis] = values[0]!;
      scores.set(key, profile);
    }
    const colorAngle = (axis * 2 * Math.PI) / count;
    return {
      id,
      colorAngle,
      isAvailable: rows.length > 0,
      isActive: false,
      multiplier: 1,
    };
  });
  return { magnets, scores };
}

function createHomes(keys: string[], scatter: ScatterPlotLayout) {
  const random = randomLcg(0.42);
  const homes = keys.map((key) => {
    const point = scatter.positionByKey.get(key);
    if (point) return { key, x: point.x, y: point.y, fx: point.x, fy: point.y };
    // Attribute-only sessions can be explored before clustering. Fill only
    // missing positions, keeping any available scatter coordinates fixed.
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random() * keys.length);
    return {
      key,
      x: scatter.origin.x + radius * Math.cos(angle),
      y: scatter.origin.y + radius * Math.sin(angle),
    };
  });
  const hasMissing = homes.some((point) => point.fx === undefined);
  if (hasMissing) {
    forceSimulation(homes).stop().force('collide', forceCollide(0.5)).tick(32);
  }
  const gap =
    hasMissing || keys.length !== scatter.positionByKey.size
      ? minimumPointSpacing(homes)
      : 1;
  return homes.map(({ key, x, y }) => ({
    key,
    home: new Vector2(x / gap, y / gap),
  }));
}

export function createAttributeMagnetsLayout(
  fonts: FontItemRecord,
  scatter: ScatterPlotLayout,
): AttributeMagnetsLayout {
  const field = createField(fonts);
  const homes = createHomes([...field.scores.keys()].sort(), scatter);
  // Fit the minimum enclosing circle once, before any magnetic motion.
  const circle = homes.length
    ? packEnclose(homes.map(({ home }) => ({ x: home.x, y: home.y, r: 0 })))
    : { ...scatter.origin, r: 0 };
  const origin = { x: circle.x, y: circle.y };
  // Leave 15% clearance around the points. Even tiny collections
  // need enough room for neighbouring magnets to be individually accessible.
  const chord = 2 * Math.sin(Math.PI / field.magnets.length);
  const ringRadius = Math.max(circle.r * 1.15, 2 / chord);
  // Peak pull at one ring radius keeps the whole map in reach at any density.
  const fieldRadiusSq = ringRadius ** 2;
  const [magnets, setMagnets] = createSignal<readonly AttributeMagnet[]>(
    field.magnets.map((pole) => {
      // Give two-line labels extra vertical space along the sides of the ring.
      const angle = pole.colorAngle - 0.05 * Math.sin(2 * pole.colorAngle);
      return {
        ...pole,
        x: origin.x + Math.sin(angle) * ringRadius,
        y: origin.y - Math.cos(angle) * ringRadius,
      };
    }),
  );
  const activeMagnets = createMemo(() =>
    magnets().flatMap((magnet, axis) =>
      exertsForce(magnet) ? [{ magnet, axis }] : [],
    ),
  );
  const nodes = homes.map(({ key, home }) => ({
    key,
    home,
    scores: field.scores.get(key)!,
    x: home.x,
    y: home.y,
    vx: 0,
    vy: 0,
  }));
  const direction = new Vector2();
  const force = new Vector2();
  const collide = forceCollide<(typeof nodes)[number]>(0.5);
  const simulation = forceSimulation(nodes)
    .stop()
    .alphaMin(0.025)
    .velocityDecay(0.5)
    .force('field', (alpha) => {
      const active = untrack(activeMagnets);
      const gain = MAGNET_STRENGTH / Math.sqrt(Math.max(1, active.length));
      for (const node of nodes) {
        // A weak spring balances repulsion in open space. With all poles off,
        // return directly to the original map without collision deadlocks.
        force
          .subVectors(node.home, node)
          .multiplyScalar(active.length ? 0.09 : 0.32);
        let weight = 0;
        for (const { magnet, axis } of active) {
          const score = node.scores[axis];
          if (!score) continue;
          // Let strong matches overtake neighbours, but keep repulsion bounded
          // whichever polarity the user has chosen.
          const strength =
            score * magnet.multiplier > 0
              ? score * Math.abs(score)
              : Math.tanh(score / 1.5);
          direction.subVectors(magnet, node);
          const falloff = 1 + direction.lengthSq() / fieldRadiusSq;
          const pull = (strength * gain * magnet.multiplier) / falloff;
          force.addScaledVector(direction, pull);
          weight += Math.abs(pull);
        }
        // Scale the combined force so the balance between magnets is unchanged.
        const step = active.length
          ? Math.min(alpha, MAX_PULL_PER_TICK / weight)
          : 1;
        node.vx += force.x * step;
        node.vy += force.y * step;
      }
    });

  // D3 updates particles in place. Invalidate the position readers on each
  // tick without replacing the layout (which would also reset the camera).
  const positions = new Map(nodes.map((node) => [node.key, node]));
  const [positionByKey, publish] = createSignal(positions, { equals: false });
  simulation.on('tick', () => publish(positions));
  simulation.on('end', () => {
    if (untrack(activeMagnets).length) return;
    for (const node of nodes) {
      node.x = node.home.x;
      node.y = node.home.y;
      node.vx = node.vy = 0;
    }
    publish(positions);
  });
  onCleanup(() => simulation.stop());

  const update = (
    axis: number,
    patch: Partial<
      Pick<AttributeMagnet, 'isActive' | 'x' | 'y' | 'multiplier'>
    >,
  ) => {
    const previous = magnets()[axis]!;
    if (!previous.isAvailable) return;
    const next = { ...previous, ...patch };
    setMagnets((current) => current.with(axis, next));
    if (!exertsForce(previous) && !exertsForce(next)) return;
    // Reattaching a D3 force initializes every node. Dragging only reheats it.
    if (exertsForce(previous) !== exertsForce(next)) {
      const hasActive = activeMagnets().length > 0;
      simulation
        .force('collide', hasActive ? collide : null)
        .alphaDecay(hasActive ? 0.08 : 0.18);
    }
    simulation.alpha(1).restart();
  };

  return {
    mode: 'attribute-magnets',
    width: ringRadius * 2,
    height: ringRadius * 2,
    origin,
    ringSpacing: ringRadius * chord,
    get positionByKey() {
      return positionByKey();
    },
    get magnets() {
      return magnets();
    },
    get activeMagnets() {
      return activeMagnets().map(({ magnet }) => magnet);
    },
    toggle(axis) {
      const magnet = magnets()[axis]!;
      update(axis, { isActive: !magnet.isActive });
    },
    move(axis, position) {
      update(axis, position);
    },
    adjustMultiplier(axis, steps) {
      const magnet = magnets()[axis]!;
      // Work in tenths so reversing a scroll lands exactly on the same value.
      const tenths = Math.round(magnet.multiplier * 10) + steps;
      const multiplier = MathUtils.clamp(tenths, -30, 30) / 10;
      // At either limit, a trackpad's momentum shouldn't reheat the field.
      if (multiplier === magnet.multiplier) return;
      update(axis, { multiplier });
    },
  };
}
