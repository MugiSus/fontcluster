import { forceCenter, forceCollide, forceSimulation } from 'd3-force';
import { packEnclose } from 'd3-hierarchy';
import { randomLcg } from 'd3-random';
import {
  type Accessor,
  createComputed,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
} from 'solid-js';
import { MathUtils, Vector2 } from 'three';
import type { GraphCoordinate } from '@/components/graph/types';
import {
  DEFAULT_PROFILE_ATTRIBUTES,
  type EmphasisAttribute,
} from '@/constants/session';
import { attributeProfiles, attributeScore } from '@/lib/attribute-profiles';
import type { FontItem, FontItemRecord } from '@/types/font';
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

interface Particle {
  key: string;
  home: GraphCoordinate;
  scores: Float32Array;
  x: number;
  y: number;
  vx: number;
  vy: number;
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

function createField(fonts: readonly FontItem[]) {
  const scores = new Map<string, Float32Array>();
  const count = DEFAULT_PROFILE_ATTRIBUTES.length;
  const available = DEFAULT_PROFILE_ATTRIBUTES.map((id, axis) => {
    // Standardize each axis independently. Missing scores must neither exclude
    // a font from the other axes nor contribute a false zero to their means.
    const rows = attributeProfiles(fonts, [id], true);
    for (const { item, values } of rows) {
      const key = item.meta.safe_name;
      const profile = scores.get(key) ?? new Float32Array(count).fill(NaN);
      profile[axis] = values[0]!;
      scores.set(key, profile);
    }
    return rows.length > 0;
  });
  return { available, scores };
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
  filteredFonts: Accessor<readonly FontItem[]>,
): AttributeMagnetsLayout {
  // Keep the ring and original scatter anchors independent of the filter.
  const keys = Object.values(fonts)
    .filter((item) =>
      DEFAULT_PROFILE_ATTRIBUTES.some(
        (id) => attributeScore(item, id) !== undefined,
      ),
    )
    .map((item) => item.meta.safe_name)
    .sort();
  const homes = createHomes(keys, scatter);
  // Fit the minimum enclosing circle once, before any magnetic motion.
  const circle = homes.length
    ? packEnclose(homes.map(({ home }) => ({ x: home.x, y: home.y, r: 0 })))
    : { ...scatter.origin, r: 0 };
  const origin = { x: circle.x, y: circle.y };
  // Leave 15% clearance around the points. Even tiny collections
  // need enough room for neighbouring magnets to be individually accessible.
  const chord = 2 * Math.sin(Math.PI / DEFAULT_PROFILE_ATTRIBUTES.length);
  const ringRadius = Math.max(circle.r * 1.15, 2 / chord);
  // Peak pull at one ring radius keeps the whole map in reach at any density.
  const fieldRadiusSq = ringRadius ** 2;
  const [settings, setSettings] = createSignal(
    DEFAULT_PROFILE_ATTRIBUTES.map((id, axis) => {
      const colorAngle =
        (axis * 2 * Math.PI) / DEFAULT_PROFILE_ATTRIBUTES.length;
      // Give two-line labels extra vertical space along the sides of the ring.
      const angle = colorAngle - 0.05 * Math.sin(2 * colorAngle);
      return {
        id,
        colorAngle,
        isActive: false,
        multiplier: 1,
        x: origin.x + Math.sin(angle) * ringRadius,
        y: origin.y - Math.cos(angle) * ringRadius,
      };
    }),
  );
  const field = createMemo(() => createField(filteredFonts()));
  const magnets = createMemo<readonly AttributeMagnet[]>(() => {
    const { available } = field();
    return settings().map((magnet, axis) => ({
      ...magnet,
      isAvailable: available[axis]!,
      isActive: available[axis]! && magnet.isActive,
    }));
  });
  const activeMagnets = createMemo(() =>
    magnets().flatMap((magnet, axis) =>
      exertsForce(magnet) ? [{ magnet, axis }] : [],
    ),
  );
  const isFiltered = () => field().scores.size < homes.length;
  const direction = new Vector2();
  const force = new Vector2();
  const collide = forceCollide<Particle>(0.5);
  const simulation = forceSimulation<Particle>()
    .stop()
    .alphaMin(0.025)
    .velocityDecay(0.5)
    .force('field', (alpha) => {
      const active = untrack(activeMagnets);
      const shouldGather = untrack(isFiltered);
      const gain = MAGNET_STRENGTH / Math.sqrt(Math.max(1, active.length));
      for (const node of simulation.nodes()) {
        // Filtered fonts share a central spring. Collisions keep them apart
        // even when all magnets are off.
        force
          .subVectors(shouldGather ? origin : node.home, node)
          .multiplyScalar(active.length ? 0.09 : 0.32);
        let weight = 0;
        for (const { magnet, axis } of active) {
          const score = node.scores[axis];
          // Polarity selects which side of the mean the magnet attracts.
          if (!score || score * magnet.multiplier <= 0) continue;
          const strength = score ** 2 * Math.abs(magnet.multiplier);
          direction.subVectors(magnet, node);
          const falloff = 1 + direction.lengthSq() / fieldRadiusSq;
          const pull = (strength * gain) / falloff;
          force.addScaledVector(direction, pull);
          weight += pull;
        }
        // Scale the combined force so the balance between magnets is unchanged.
        const step =
          active.length || shouldGather
            ? Math.min(alpha, MAX_PULL_PER_TICK / weight)
            : 1;
        node.vx += force.x * step;
        node.vy += force.y * step;
      }
    });

  // D3 updates particles in place. Invalidate the position readers on each
  // tick without replacing the layout (which would also reset the camera).
  const [positionByKey, publish] = createSignal<
    ReadonlyMap<string, GraphCoordinate>
  >(new Map(), { equals: false });
  const publishPositions = () => publish((positions) => positions);
  simulation.on('tick', publishPositions);
  simulation.on('end', () => {
    if (untrack(isFiltered) || untrack(activeMagnets).length) return;
    for (const node of simulation.nodes()) {
      node.x = node.home.x;
      node.y = node.home.y;
      node.vx = node.vy = 0;
    }
    publishPositions();
  });
  onCleanup(() => simulation.stop());

  const configureForces = () => {
    const shouldCollide = isFiltered() || activeMagnets().length > 0;
    simulation
      .force('collide', shouldCollide ? collide : null)
      .alphaDecay(shouldCollide ? 0.08 : 0.18);
  };

  // Replace D3's particles and scores together, starting each match from
  // its last visible position so the group moves toward the centre.
  createComputed(
    on(field, ({ scores }, previous) => {
      const positions = positionByKey();
      const nodes = homes.flatMap(({ key, home }) => {
        const profile = scores.get(key);
        if (!profile) return [];
        const { x, y } = positions.get(key) ?? home;
        return [{ key, home, scores: profile, x, y, vx: 0, vy: 0 }];
      });
      simulation.stop().nodes(nodes);
      simulation.force(
        'center',
        isFiltered() ? forceCenter(origin.x, origin.y).strength(0.25) : null,
      );
      configureForces();
      publish(new Map(nodes.map((node) => [node.key, node])));
      if (nodes.length && (previous || isFiltered()))
        simulation.alpha(1).restart();
    }),
  );

  const update = (
    axis: number,
    patch: Partial<
      Pick<AttributeMagnet, 'isActive' | 'x' | 'y' | 'multiplier'>
    >,
  ) => {
    const previous = magnets()[axis]!;
    if (!previous.isAvailable) return;
    setSettings((current) =>
      current.with(axis, { ...current[axis]!, ...patch }),
    );
    const next = magnets()[axis]!;
    if (!exertsForce(previous) && !exertsForce(next)) return;
    // Reattaching a D3 force initializes every node. Dragging only reheats it.
    if (exertsForce(previous) !== exertsForce(next)) {
      configureForces();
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
