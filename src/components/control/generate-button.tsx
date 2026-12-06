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
  const primaryEnabled = () =>
    props.hasEnabledStages && props.canRun(props.primaryMode);
  const select = (mode: ProcessingRunMode) => props.onSelect(mode);

  return (
    <div
      data-ready={primaryEnabled() ? '' : undefined}
      class='group/action relative flex w-full border-t p-4 data-ready:border-foreground motion-safe:transition-colors'
    >
      <Tooltip>
        <TooltipTrigger
          as={Button<'button'>}
          type='button'
          disabled={!primaryEnabled()}
          variant='outline'
          size='sm'
          class='relative flex min-w-0 flex-1 items-center gap-2 rounded-l-full rounded-r-none border-r-0 text-sm font-black tabular-nums shadow-xs group-data-ready/action:border-foreground motion-reduce:transition-none'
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
          disabled={!props.canRun('fresh') && !props.canRun('in_place_changed')}
          variant='outline'
          size='sm'
          aria-label={t.controlPanel.generateModes.open()}
          class='size-9 shrink-0 rounded-l-none rounded-r-full border-l px-0 shadow-xs group-data-ready/action:border-foreground group-data-ready/action:border-l-input motion-reduce:transition-none'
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
    </div>
  );
}
