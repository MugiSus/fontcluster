import { debounce } from '@solid-primitives/scheduled';
import { DragGesture } from '@use-gesture/vanilla';
import {
  createMemo,
  createSignal,
  Index,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useI18n } from '@/i18n';
import { getClusterCssColor } from '@/lib/cluster-colors';
import { cn } from '@/lib/utils';
import type { AttributeMagnetsLayout } from './layouts/attribute-magnets-layout';
import {
  isDiscreteWheel,
  type GraphViewportController,
} from './use-graph-viewport';
import { getViewBoxCenter } from './viewbox';

interface AttributeMagnetsProps {
  layout: AttributeMagnetsLayout;
  viewport: GraphViewportController;
  selectedKey: string | null;
}

const strengthFormat = new Intl.NumberFormat('en', {
  signDisplay: 'exceptZero',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const TRACKPAD_PX_PER_STEP = 24;

export function AttributeMagnets(props: AttributeMagnetsProps) {
  const { t, locale } = useI18n();
  const center = createMemo(() => getViewBoxCenter(props.viewport.viewBox()));
  const zoom = () => props.viewport.zoomFactor();
  const ringSpacingPx = createMemo(() => props.layout.ringSpacing / zoom());
  const [adjustingAxis, setAdjustingAxis] = createSignal<number>();
  const finishAdjustment = debounce(() => setAdjustingAxis(undefined), 750);
  let partialStep = 0;

  const adjustByWheel = (event: WheelEvent, axis: number) => {
    // Modified scrolls (including pinch-to-zoom) belong to the viewport.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    props.viewport.stopInertia();
    if (!event.deltaY) return;

    // Accumulate high-resolution input only within this magnet's gesture.
    const delta = isDiscreteWheel(event)
      ? -Math.sign(event.deltaY)
      : (adjustingAxis() === axis ? partialStep : 0) -
        event.deltaY / TRACKPAD_PX_PER_STEP;
    const steps = Math.trunc(delta);
    partialStep = delta - steps;
    if (steps) props.layout.adjustMultiplier(axis, steps);
    setAdjustingAxis(axis);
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
          let button!: HTMLButtonElement;
          const name = () => t.controlPanel.attributeNames[magnet().id]();
          const angle = createMemo(() => magnet().colorAngle);
          const strength = () => {
            const key = props.selectedKey;
            return key ? props.layout.strength(key, axis) : undefined;
          };

          onMount(() => {
            // DragGesture captures the pointer and suppresses the click after
            // a drag. Its deltas are in CSS pixels, the field in graph units.
            const drag = new DragGesture(
              button,
              // eslint-disable-next-line solid/reactivity -- invoked by DragGesture on input
              ({ delta, tap, canceled, last }) => {
                if (tap || canceled || last) return;
                props.layout.move(axis, {
                  x: magnet().x + delta[0] * zoom(),
                  y: magnet().y + delta[1] * zoom(),
                });
              },
              {
                filterTaps: true,
                tapsThreshold: 4,
                bounds: () => button.parentElement!,
              },
            );
            onCleanup(() => drag.destroy());
          });

          return (
            <Tooltip>
              <TooltipTrigger
                ref={button}
                type='button'
                aria-label={name()}
                aria-pressed={magnet().isActive}
                aria-disabled={!magnet().isAvailable}
                onPointerDown={() => props.viewport.stopInertia()}
                onClick={() => props.layout.toggle(axis)}
                onWheel={(event: WheelEvent) => {
                  if (magnet().isAvailable) adjustByWheel(event, axis);
                }}
                class={cn(
                  'group pointer-events-auto absolute top-1/2 left-1/2 -mt-4 -ml-4 flex size-8 touch-none items-center justify-center rounded-full border border-muted bg-background text-muted-foreground outline-none hover:z-10 hover:border-muted-foreground hover:bg-accent focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:z-10 aria-pressed:border-muted-foreground',
                  magnet().isAvailable
                    ? 'cursor-grab active:cursor-grabbing'
                    : 'cursor-not-allowed opacity-40',
                )}
                style={{
                  transform: `translate(${(magnet().x - center().x) / zoom()}px,${(magnet().y - center().y) / zoom()}px)`,
                }}
              >
                <Show when={magnet().isActive}>
                  <span
                    aria-hidden='true'
                    class='pointer-events-none absolute inset-0.5 rounded-full border-2'
                    style={{
                      'border-color': getClusterCssColor(angle()),
                      // Cut a 2px vertical strip out of the inner ring only.
                      'mask-image':
                        'linear-gradient(to right, black calc(50% - 1px), transparent 0 calc(50% + 1px), black 0)',
                    }}
                  />
                </Show>
                <Show
                  when={adjustingAxis() === axis || magnet().multiplier !== 1}
                >
                  <span
                    class={cn(
                      'pointer-events-none text-xxs leading-none font-medium tracking-tighter text-foreground tabular-nums',
                      adjustingAxis() !== axis &&
                        'hidden group-hover:block group-focus-visible:block',
                    )}
                  >
                    {magnet().multiplier.toFixed(1)}×
                  </span>
                </Show>
                <span
                  class={cn(
                    'pointer-events-none absolute top-full left-1/2 mt-1.5 w-max max-w-18 -translate-x-1/2 text-center text-[11px] leading-tight font-medium text-foreground dark:text-white',
                    ringSpacingPx() < 54 &&
                      'text-xxs leading-none tracking-tight',
                    ringSpacingPx() < 40 &&
                      'hidden group-hover:block group-focus-visible:block',
                  )}
                >
                  {name()}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {locale() === 'ja' ? `${magnet().id} · ` : ''}
                <Show when={strength() !== undefined}>
                  {strengthFormat.format(strength()!)} ·{' '}
                </Show>
                {magnet().isAvailable
                  ? t.graph.magnets.hint()
                  : t.graph.magnets.unavailable()}
              </TooltipContent>
            </Tooltip>
          );
        }}
      </Index>
    </div>
  );
}
