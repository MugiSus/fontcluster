import { forceCollide, forceSimulation } from 'd3-force';
import { packSiblings } from 'd3-hierarchy';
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
import type { GraphLayoutBase } from './types';

const SUBSTEPS = 3;
const PARTICLE_RADIUS = 0.6;
const CENTER_STRENGTH = 0.018;
// Field strength at one standard deviation and a 1× multiplier.
const ATTRIBUTE_STRENGTH = 0.36;

export interface AttributeMagnet extends GraphCoordinate {
  readonly id: EmphasisAttribute;
  readonly colorAngle: number;
  readonly isAvailable: boolean;
  readonly isActive: boolean;
  readonly multiplier: number;
}

interface Particle {
  key: string;
  scores: Float32Array;
  published: Vector2;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface AttributeMagnetsLayout extends GraphLayoutBase<'attribute-magnets'> {
  readonly origin: GraphCoordinate;
  readonly gravity: GraphCoordinate;
  readonly isGravityActive: boolean;
  readonly ringSpacing: number;
  readonly magnets: readonly AttributeMagnet[];
  readonly activeMagnets: readonly AttributeMagnet[];
  moveGravity: (position: GraphCoordinate) => void;
  toggleGravity: () => void;
  setDisplayGeometry: (
    gravityRadius: number,
    positionTolerance: number,
  ) => void;
  toggle: (axis: number) => void;
  move: (axis: number, position: GraphCoordinate) => void;
  adjustMultiplier: (axis: number, steps: number) => void;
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

export function createAttributeMagnetsLayout(
  fonts: FontItemRecord,
  filteredFonts: Accessor<readonly FontItem[]>,
): AttributeMagnetsLayout {
  const origin = { x: 0, y: 0 };
  // The packed disk fills about 60% of the ring's diameter. Keep the ring and
  // camera stable when filtering, and leave room for labels on small sets.
  const size = Object.values(fonts).filter((item) =>
    DEFAULT_PROFILE_ATTRIBUTES.some(
      (id) => attributeScore(item, id) !== undefined,
    ),
  ).length;
  const chord = 2 * Math.sin(Math.PI / DEFAULT_PROFILE_ATTRIBUTES.length);
  const ringRadius = Math.max(1.8 * Math.sqrt(size / Math.PI), 2 / chord);
  const ringSpacing = ringRadius * chord;
  // Every attribute magnet has the same finite reach, regardless of gain.
  const reach = 2 * ringRadius;
  const taperStart = reach - 2 * PARTICLE_RADIUS;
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
      magnet.isActive && magnet.multiplier ? [{ magnet, axis }] : [],
    ),
  );
  const direction = new Vector2();
  const force = new Vector2();
  // Share the same fixed D3 body between gravity, collisions and the handle.
  const anchor = { ...origin, fx: origin.x, fy: origin.y, vx: 0, vy: 0 };
  const [gravity, publishGravity] = createSignal<GraphCoordinate>(anchor, {
    equals: false,
  });
  const [isGravityActive, setGravityActive] = createSignal(true);
  let positionToleranceSq = 0;
  type Body = Particle | typeof anchor;
  const collide = forceCollide<Body>(PARTICLE_RADIUS).iterations(2);
  // Larger packs need shorter integration steps to resolve contacts near the
  // centre. Keep the number of collision searches per frame fixed.
  const dt = 1 / (SUBSTEPS + size / 100);
  const simulation = forceSimulation<Body>()
    .alphaDecay(0)
    .velocityDecay(1 - 0.5 ** dt)
    .force('field', () => {
      const active = untrack(activeMagnets);
      const shouldApplyGravity = untrack(isGravityActive);
      for (const node of simulation.nodes()) {
        if (!('scores' in node)) continue;
        // No cutoff for gravity. Cap the force so distant points don't snap back.
        if (shouldApplyGravity) {
          force
            .subVectors(anchor, node)
            .clampLength(0, ringRadius)
            .multiplyScalar(CENTER_STRENGTH);
        } else {
          force.set(0, 0);
        }
        for (const { magnet, axis } of active) {
          const score = node.scores[axis]!;
          if (!score) continue;
          const strength = score * magnet.multiplier * ATTRIBUTE_STRENGTH;
          direction.subVectors(magnet, node);
          const distance = direction.length();
          if (distance >= reach) continue;
          if (strength > 0) {
            // Independent springs balance at their strength-weighted centre.
            // Only taper over the last particle diameter at the field edge.
            const falloff =
              1 - MathUtils.smoothstep(distance, taperStart, reach);
            force.addScaledVector(direction, strength * falloff);
          } else {
            // Repulsion is strongest nearby and fades to zero at the edge.
            const falloff = (1 - distance / reach) ** 3;
            direction.setLength(reach);
            force.addScaledVector(direction, strength * falloff);
          }
        }
        node.vx += force.x * dt ** 2;
        node.vy += force.y * dt ** 2;
      }
    })
    .force('collide', collide);

  // D3 integrates every tick. Keep the last published coordinates so subpixel
  // drift accumulates without rebuilding the spatial index and GPU data every frame.
  const [positionByKey, publish] = createSignal<ReadonlyMap<string, Particle>>(
    new Map(),
    { equals: false },
  );
  // Start new particles in a compact disk. Existing matches retain their
  // current positions and velocities as filters change.
  const particles = createMemo(
    on(field, ({ scores }) => {
      const positions = positionByKey();
      const packed = packSiblings(
        Array.from(scores.keys(), (key) => ({ key, r: PARTICLE_RADIUS })),
      );
      return packed.map(({ key, x, y }) => ({
        key,
        x,
        y,
        vx: 0,
        vy: 0,
        published: new Vector2(x, y),
        ...positions.get(key),
        scores: scores.get(key)!,
      }));
    }),
  );
  createComputed(() => {
    const nodes = particles();
    simulation.nodes(isGravityActive() ? [...nodes, anchor] : nodes);
    publish(new Map(nodes.map((node) => [node.key, node])));
  });
  simulation.on('tick', () => {
    // D3 already integrated the first step before dispatching this event.
    simulation.tick(SUBSTEPS - 1);
    const nodes = untrack(particles);
    const hasMoved = nodes.some(
      (node) => node.published.distanceToSquared(node) > positionToleranceSq,
    );
    if (!hasMoved) return;
    for (const node of nodes) node.published.copy(node);
    publish((positions) => positions);
  });
  onCleanup(() => simulation.stop());

  const update = (
    axis: number,
    patch: Partial<
      Pick<AttributeMagnet, 'isActive' | 'x' | 'y' | 'multiplier'>
    >,
  ) => {
    if (!magnets()[axis]!.isAvailable) return;
    setSettings((current) =>
      current.with(axis, { ...current[axis]!, ...patch }),
    );
  };

  return {
    mode: 'attribute-magnets',
    width: ringRadius * 2,
    height: ringRadius * 2,
    origin,
    get gravity() {
      return gravity();
    },
    get isGravityActive() {
      return isGravityActive();
    },
    ringSpacing,
    get positionByKey() {
      return positionByKey();
    },
    get magnets() {
      return magnets();
    },
    get activeMagnets() {
      return activeMagnets().map(({ magnet }) => magnet);
    },
    moveGravity({ x, y }) {
      anchor.fx = anchor.x = x;
      anchor.fy = anchor.y = y;
      publishGravity(anchor);
    },
    toggleGravity() {
      setGravityActive((active) => !active);
    },
    setDisplayGeometry(gravityRadius, positionTolerance) {
      positionToleranceSq = positionTolerance ** 2;
      collide.radius((body) =>
        body === anchor ? gravityRadius : PARTICLE_RADIUS,
      );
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
      // Ignore further trackpad momentum at either limit.
      if (multiplier === magnet.multiplier) return;
      update(axis, { multiplier });
    },
  };
}
