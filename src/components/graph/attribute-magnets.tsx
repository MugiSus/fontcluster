import { debounce } from '@solid-primitives/scheduled';
import { DragGesture } from '@use-gesture/vanilla';
import {
  type Accessor,
  createEffect,
  createMemo,
  Index,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { useI18n } from '@/i18n';
import { getClusterCssColor } from '@/lib/cluster-colors';
import { cn } from '@/lib/utils';
import type { AttributeMagnetsLayout } from './layouts/attribute-magnets-layout';
import type { GraphCoordinate } from './types';
import {
  isDiscreteWheel,
  type GraphViewportController,
} from './use-graph-viewport';
import { getViewBoxCenter } from './viewbox';

interface AttributeMagnetsProps {
  layout: AttributeMagnetsLayout;
  viewport: GraphViewportController;
}

const TRACKPAD_PX_PER_STEP = 24;
const MAGNET_DIAMETER_PX = 32;
const POSITION_TOLERANCE_PX = 0.1;
const magnetButtonClass =
  'pointer-events-auto absolute top-1/2 left-1/2 -translate-1/2 touch-none rounded-full border border-muted-foreground bg-background outline-none hover:z-10 hover:bg-accent focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:z-10 aria-pressed:border-foreground';

function ActiveMagnetRing(props: { color: string }) {
  return (
    <span
      aria-hidden='true'
      class='pointer-events-none absolute inset-0.5 rounded-full border-2'
      style={{
        'border-color': props.color,
        // Cut a 2px vertical strip out of the inner ring only.
        'mask-image':
          'linear-gradient(to right, black calc(50% - 1px), transparent 0 calc(50% + 1px), black 0)',
      }}
    />
  );
}

export function AttributeMagnets(props: AttributeMagnetsProps) {
  const { t } = useI18n();
  const center = createMemo(() => getViewBoxCenter(props.viewport.viewBox()));
  const zoom = () => props.viewport.zoomFactor();
  const ringSpacingPx = createMemo(() => props.layout.ringSpacing / zoom());
  createEffect(() => {
    props.layout.setDisplayGeometry(
      (MAGNET_DIAMETER_PX / 2) * zoom(),
      POSITION_TOLERANCE_PX * zoom(),
    );
  });
  let wheelAxis: number | undefined;
  let partialStep = 0;
  const finishAdjustment = debounce(() => {
    wheelAxis = undefined;
  }, 750);

  const attachDrag = (
    button: HTMLButtonElement,
    position: Accessor<GraphCoordinate>,
    move: (next: GraphCoordinate) => void,
  ) => {
    onMount(() => {
      // DragGesture captures the pointer and suppresses clicks after a drag.
      const drag = new DragGesture(
        button,
        // eslint-disable-next-line solid/reactivity -- invoked by DragGesture on input
        ({ delta, tap, canceled, last }) => {
          if (tap || canceled || last) return;
          const { x, y } = position();
          move({ x: x + delta[0] * zoom(), y: y + delta[1] * zoom() });
        },
        {
          filterTaps: true,
          tapsThreshold: 4,
          bounds: () => button.parentElement!,
        },
      );
      onCleanup(() => drag.destroy());
    });
  };

  const adjustByWheel = (event: WheelEvent, axis: number) => {
    // Modified scrolls (including pinch-to-zoom) belong to the viewport.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    props.viewport.stopMotion();
    if (!event.deltaY) return;

    // Accumulate high-resolution input only within this magnet's gesture.
    const delta = isDiscreteWheel(event)
      ? -Math.sign(event.deltaY)
      : (wheelAxis === axis ? partialStep : 0) -
        event.deltaY / TRACKPAD_PX_PER_STEP;
    const steps = Math.trunc(delta);
    partialStep = delta - steps;
    if (steps) props.layout.adjustMultiplier(axis, steps);
    wheelAxis = axis;
    finishAdjustment();
  };

  return (
    <div
      class='pointer-events-none absolute inset-0 z-20 select-none'
      onMouseDown={(event) => event.stopPropagation()}
      onMouseMove={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
    >
      <Index each={props.layout.magnets}>
        {(magnet, axis) => {
          const name = () => t.controlPanel.attributeNames[magnet().id]();
          const angle = createMemo(() => magnet().colorAngle);
          const multiplier = () => `${magnet().multiplier.toFixed(1)}×`;

          return (
            <button
              ref={(button) =>
                attachDrag(button, magnet, (next) =>
                  props.layout.move(axis, next),
                )
              }
              type='button'
              aria-label={`${name()} ${multiplier()}`}
              aria-description={
                magnet().isAvailable
                  ? t.graph.magnets.hint()
                  : t.graph.magnets.unavailable()
              }
              aria-pressed={magnet().isActive}
              aria-disabled={!magnet().isAvailable}
              onPointerDown={() => props.viewport.stopMotion()}
              onClick={() => props.layout.toggle(axis)}
              onWheel={(event: WheelEvent) => {
                if (magnet().isAvailable) adjustByWheel(event, axis);
              }}
              class={cn(
                magnetButtonClass,
                'group flex size-8 items-center justify-center text-muted-foreground',
                magnet().isAvailable
                  ? 'cursor-grab active:cursor-grabbing'
                  : 'cursor-not-allowed opacity-40',
              )}
              style={{
                transform: `translate(${(magnet().x - center().x) / zoom()}px,${(magnet().y - center().y) / zoom()}px)`,
              }}
            >
              <Show when={magnet().isActive}>
                <ActiveMagnetRing color={getClusterCssColor(angle())} />
              </Show>
              <span
                aria-hidden='true'
                class={cn(
                  'pointer-events-none text-xxs leading-none font-medium tracking-tighter text-foreground tabular-nums',
                  magnet().multiplier === 1 && 'hidden group-hover:block',
                )}
              >
                {multiplier()}
              </span>
              <span
                class={cn(
                  'pointer-events-none absolute top-full left-1/2 mt-1.5 w-max max-w-18 -translate-x-1/2 text-center text-[11px] leading-tight font-medium text-foreground dark:text-white',
                  ringSpacingPx() < 54 &&
                    'text-xxs leading-none tracking-tight',
                )}
              >
                {name()}
                <Show when={magnet().multiplier !== 1}>
                  <span
                    class={cn(
                      'block text-xxs leading-none tracking-tight tabular-nums',
                      !magnet().isActive &&
                        'opacity-65 group-hover:opacity-100',
                    )}
                  >
                    {multiplier()}
                  </span>
                </Show>
              </span>
            </button>
          );
        }}
      </Index>
      <button
        ref={(button) =>
          attachDrag(
            button,
            () => props.layout.gravity,
            props.layout.moveGravity,
          )
        }
        type='button'
        aria-label={t.graph.magnets.gravity()}
        aria-pressed={props.layout.isGravityActive}
        class={cn(
          magnetButtonClass,
          'cursor-grab active:cursor-grabbing aria-pressed:bg-white aria-pressed:hover:bg-white',
        )}
        onPointerDown={() => props.viewport.stopMotion()}
        onClick={() => props.layout.toggleGravity()}
        style={{
          width: `${MAGNET_DIAMETER_PX}px`,
          height: `${MAGNET_DIAMETER_PX}px`,
          transform: `translate(${(props.layout.gravity.x - center().x) / zoom()}px,${(props.layout.gravity.y - center().y) / zoom()}px)`,
        }}
      >
        <Show
          when={props.layout.isGravityActive}
          fallback={
            <span
              aria-hidden='true'
              class='pointer-events-none absolute inset-0 m-auto size-2 rounded-full border border-muted-foreground'
            />
          }
        >
          <ActiveMagnetRing color='black' />
        </Show>
      </button>
    </div>
  );
}
