import { Show, type JSX } from 'solid-js';
import type { LucideIcon } from 'lucide-solid';

import {
  Switch,
  SwitchControl,
  SwitchLabel,
  SwitchThumb,
} from '@/components/ui/switch';

type ControlPropertySectionProps = {
  title: string;
  icon: LucideIcon;
  isEnabled: boolean;
  isExpanded?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  willRun: boolean;
  children?: JSX.Element;
};

export function ControlPropertySection(props: ControlPropertySectionProps) {
  const isExpanded = () => props.isExpanded ?? props.isEnabled;

  return (
    <li
      data-active={props.willRun ? '' : undefined}
      class='group/stage relative shrink-0 before:pointer-events-none before:absolute before:top-6 before:-bottom-6 before:left-1.5 before:w-px before:-translate-x-1/2 before:bg-border last:grow last:pb-3 last:before:bottom-0 data-active:before:bg-foreground motion-safe:data-active:before:transition-colors'
    >
      <span
        aria-hidden='true'
        class='pointer-events-none absolute top-6 left-1.5 size-1 -translate-1/2 rounded-full'
        classList={{
          'bg-foreground shadow-[0_0_4px_currentColor]': props.willRun,
          'bg-border': !props.willRun,
        }}
      />
      <Switch
        checked={props.isEnabled}
        onChange={props.onEnabledChange}
        class='relative flex h-12 items-center'
      >
        <SwitchLabel class='absolute inset-y-0 right-0 -left-1 flex items-center gap-1.5 pl-7 text-sm font-normal text-muted-foreground capitalize group-data-active/stage:text-foreground'>
          <props.icon class='size-3.5 shrink-0' aria-hidden='true' />
          {props.title}
        </SwitchLabel>
        <SwitchControl class='relative ml-auto'>
          <SwitchThumb />
        </SwitchControl>
      </Switch>
      <div
        class='grid pl-6 transition-[grid-template-rows,opacity] duration-200 ease-out'
        classList={{
          'grid-rows-[1fr] opacity-100': isExpanded(),
          'pointer-events-none grid-rows-[0fr] opacity-0': !isExpanded(),
        }}
        aria-hidden={!isExpanded()}
      >
        <div class='-mx-1 overflow-hidden px-1'>
          <div class='flex flex-col gap-0.5 pt-0.5 empty:hidden'>
            <Show when={isExpanded()}>{props.children}</Show>
          </div>
        </div>
      </div>
    </li>
  );
}
