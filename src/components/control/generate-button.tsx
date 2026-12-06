import { Show } from 'solid-js';
import {
  CheckIcon,
  ChevronUpIcon,
  CopyPlusIcon,
  PlusIcon,
  RefreshCwIcon,
} from 'lucide-solid';

import type { ProcessingRunMode } from '@/commands/session';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useElementSize } from '@/hooks/use-element-size';
import { useI18n } from '@/i18n';

type GenerateButtonProps = {
  canRun: (mode: ProcessingRunMode) => boolean;
  hasEnabledStages: boolean;
  primaryMode: Extract<ProcessingRunMode, 'in_place_changed' | 'fresh'>;
  onSelect: (mode: ProcessingRunMode) => void;
};

/**
 * The primary action follows the session mode selected by the form owner. The
 * adjacent menu exposes all explicit session ownership choices, including
 * starting a new session when there are no draft changes.
 * DropdownMenu supplies the keyboard navigation and outside-click handling.
 */
export function GenerateButton(props: GenerateButtonProps) {
  const { t } = useI18n();
  const { ref: setButtonGroupRef, size: buttonGroupSize } =
    useElementSize<HTMLDivElement>();
  const primaryEnabled = () =>
    props.hasEnabledStages && props.canRun(props.primaryMode);
  const select = (mode: ProcessingRunMode) => props.onSelect(mode);

  return (
    <div
      data-ready={primaryEnabled() ? '' : undefined}
      class='group/action relative flex w-full border-t p-4 data-ready:border-foreground motion-safe:transition-colors'
    >
      <div ref={setButtonGroupRef} class='relative flex min-w-0 flex-1'>
        <Tooltip>
          <TooltipTrigger
            as={Button<'button'>}
            type='button'
            disabled={!primaryEnabled()}
            variant='outline'
            size='sm'
            class='relative flex min-w-0 flex-1 items-center gap-2 rounded-l-full rounded-r-none border-r-0 text-sm font-black tabular-nums shadow-xs'
            onClick={() => select(props.primaryMode)}
          >
            {props.primaryMode === 'fresh' ? (
              <>
                <PlusIcon aria-hidden='true' />
                {t.controlPanel.generateModes.generate()}
              </>
            ) : (
              <>
                <CheckIcon aria-hidden='true' />
                {t.controlPanel.generateModes.applyChanges()}
              </>
            )}
          </TooltipTrigger>
          <TooltipContent>
            {props.primaryMode === 'fresh'
              ? t.controlPanel.generateModes.fresh()
              : t.controlPanel.generateModes.inPlaceChanged()}
          </TooltipContent>
        </Tooltip>

        <DropdownMenu>
          <DropdownMenuTrigger
            as={Button<'button'>}
            type='button'
            disabled={
              !props.canRun('fresh') && !props.canRun('in_place_changed')
            }
            variant='outline'
            size='sm'
            aria-label={t.controlPanel.generateModes.open()}
            class='size-9 shrink-0 rounded-l-none rounded-r-full border-l px-0 shadow-xs'
          >
            <ChevronUpIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent class='w-72 p-1'>
            <DropdownMenuItem
              disabled={!props.canRun('in_place_changed')}
              onSelect={() => select('in_place_changed')}
            >
              <RefreshCwIcon class='size-4' />
              {t.controlPanel.generateModes.inPlaceChanged()}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!props.canRun('duplicate_changed')}
              onSelect={() => select('duplicate_changed')}
            >
              <CopyPlusIcon class='size-4' />
              {t.controlPanel.generateModes.duplicateChanged()}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!props.canRun('fresh')}
              onSelect={() => select('fresh')}
            >
              <PlusIcon class='size-4' />
              {t.controlPanel.generateModes.fresh()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Show
          when={buttonGroupSize().width > 1 && buttonGroupSize().height > 1}
        >
          {(() => {
            const paths = () => {
              const w = buttonGroupSize().width;
              const h = buttonGroupSize().height;
              const r = Math.min((h - 1) / 2, (w - 1) / 2);
              const cx = w / 2;
              const y0 = 0.5;
              const y1 = h - 0.5;
              const rxRight = w - 0.5 - r;
              const rxLeft = 0.5 + r;
              return {
                rightHalf: `M ${cx} ${y0} H ${rxRight} A ${r} ${r} 0 0 1 ${rxRight} ${y1} H ${cx}`,
                leftHalf: `M ${cx} ${y0} H ${rxLeft} A ${r} ${r} 0 0 0 ${rxLeft} ${y1} H ${cx}`,
              };
            };
            const strokeClass =
              'stroke-foreground transition-[stroke-dashoffset] duration-500 ease-[ease] motion-reduce:transition-none';
            return (
              <svg
                aria-hidden='true'
                width={buttonGroupSize().width}
                height={buttonGroupSize().height}
                viewBox={`0 0 ${buttonGroupSize().width} ${buttonGroupSize().height}`}
                class='pointer-events-none absolute inset-0 size-full overflow-visible'
              >
                <path
                  d={paths().rightHalf}
                  fill='none'
                  pathLength={1}
                  stroke-width={1}
                  stroke-dasharray='1 2'
                  stroke-dashoffset={primaryEnabled() ? 0 : 1.02}
                  class={strokeClass}
                />
                <path
                  d={paths().leftHalf}
                  fill='none'
                  pathLength={1}
                  stroke-width={1}
                  stroke-dasharray='1 2'
                  stroke-dashoffset={primaryEnabled() ? 0 : 1.02}
                  class={strokeClass}
                />
              </svg>
            );
          })()}
        </Show>
      </div>
    </div>
  );
}
