import type { ParentProps, ValidComponent, VoidProps } from 'solid-js';
import { splitProps } from 'solid-js';

import * as SwitchPrimitive from '@kobalte/core/switch';
import type { PolymorphicProps } from '@kobalte/core/polymorphic';
import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const Switch = SwitchPrimitive.Root;
const SwitchDescription = SwitchPrimitive.Description;
const SwitchErrorMessage = SwitchPrimitive.ErrorMessage;

const switchControlVariants = cva(
  'inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input shadow-xs transition-colors data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50',
  {
    variants: {
      size: {
        default: 'h-5 w-9',
        sm: 'h-4 w-7',
      },
    },
    defaultVariants: {
      size: 'default',
    },
  },
);

const switchThumbVariants = cva(
  'pointer-events-none block rounded-full bg-background shadow-lg ring-0 transition-transform data-unchecked:translate-x-0',
  {
    variants: {
      size: {
        default: 'size-4 data-checked:translate-x-4',
        sm: 'size-3 data-checked:translate-x-3',
      },
    },
    defaultVariants: {
      size: 'default',
    },
  },
);

type SwitchControlProps<T extends ValidComponent = 'input'> = ParentProps<
  SwitchPrimitive.SwitchControlProps<T> &
    VariantProps<typeof switchControlVariants> & { class?: string | undefined }
>;

const SwitchControl = <T extends ValidComponent = 'input'>(
  props: PolymorphicProps<T, SwitchControlProps<T>>,
) => {
  const [local, others] = splitProps(props as SwitchControlProps, [
    'size',
    'class',
    'children',
  ]);
  return (
    <>
      <SwitchPrimitive.Input class='[&:focus-visible+div]:ring-2 [&:focus-visible+div]:ring-ring [&:focus-visible+div]:ring-offset-2 [&:focus-visible+div]:ring-offset-background [&:focus-visible+div]:outline-hidden' />
      <SwitchPrimitive.Control
        class={cn(switchControlVariants({ size: local.size }), local.class)}
        {...others}
      >
        {local.children}
      </SwitchPrimitive.Control>
    </>
  );
};

type SwitchThumbProps<T extends ValidComponent = 'div'> = VoidProps<
  SwitchPrimitive.SwitchThumbProps<T> &
    VariantProps<typeof switchThumbVariants> & { class?: string | undefined }
>;

const SwitchThumb = <T extends ValidComponent = 'div'>(
  props: PolymorphicProps<T, SwitchThumbProps<T>>,
) => {
  const [local, others] = splitProps(props as SwitchThumbProps, [
    'size',
    'class',
  ]);
  return (
    <SwitchPrimitive.Thumb
      class={cn(switchThumbVariants({ size: local.size }), local.class)}
      {...others}
    />
  );
};

type SwitchLabelProps<T extends ValidComponent = 'label'> =
  SwitchPrimitive.SwitchLabelProps<T> & {
    class?: string | undefined;
  };

const SwitchLabel = <T extends ValidComponent = 'label'>(
  props: PolymorphicProps<T, SwitchLabelProps<T>>,
) => {
  const [local, others] = splitProps(props as SwitchLabelProps, ['class']);
  return (
    <SwitchPrimitive.Label
      class={cn(
        'cursor-pointer text-sm leading-none data-disabled:cursor-not-allowed data-disabled:opacity-50',
        local.class,
      )}
      {...others}
    />
  );
};

export {
  Switch,
  SwitchControl,
  SwitchThumb,
  SwitchLabel,
  SwitchDescription,
  SwitchErrorMessage,
};
