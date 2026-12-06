import { Show, type JSX } from 'solid-js';

import {
  Switch,
  SwitchControl,
  SwitchLabel,
  SwitchThumb,
} from '@/components/ui/switch';

type ControlPropertySectionProps = {
  title: string;
  isEnabled: boolean;
  isExpanded?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  executionStep: number | undefined;
  isLast?: boolean;
  children?: JSX.Element;
};

export function ControlPropertySection(props: ControlPropertySectionProps) {
  const isExpanded = () => props.isExpanded ?? props.isEnabled;

  return (
    <div class='relative flex flex-col'>
      <Show when={!props.isLast}>
        <div
          aria-hidden='true'
          class='absolute top-[34px] bottom-[-14px] left-[5px] w-0.5'
          classList={{
            'bg-foreground': props.executionStep !== undefined,
            'bg-muted': props.executionStep === undefined,
          }}
        />
      </Show>
      <div
        class='pointer-events-none absolute top-3.5 -left-1 flex size-5 items-center justify-center rounded-full border-2 text-[11px] leading-none font-semibold tabular-nums'
        classList={{
          'border-foreground text-foreground':
            props.executionStep !== undefined,
          'border-muted text-muted-foreground':
            props.executionStep === undefined,
        }}
      >
        {props.executionStep}
      </div>
      <Switch
        checked={props.isEnabled}
        onChange={props.onEnabledChange}
        class='relative flex h-12 items-center'
      >
        <SwitchLabel class='absolute inset-y-0 right-0 -left-1 flex items-center pl-7 text-sm font-semibold capitalize'>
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
    </div>
  );
}
