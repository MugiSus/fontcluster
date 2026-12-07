import type { JSX, ValidComponent } from 'solid-js';
import { createContext, Show, splitProps, useContext } from 'solid-js';

import type { PolymorphicProps } from '@kobalte/core/polymorphic';
import * as ToggleGroupPrimitive from '@kobalte/core/toggle-group';
import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

import { cn } from '@/lib/utils';
import { toggleVariants } from '@/components/ui/toggle';

// Selection-state dot shared by ToggleGroupItem (fills while pressed) and any
// consumer that wants a matching indicator. `side` centers the dot along the
// chosen edge; callers supply the fill (e.g. group-data-pressed:bg-foreground
// or a plain bg-foreground for an always-on marker).
const dotVariants = cva('absolute size-[3px] rounded-full', {
  variants: {
    side: {
      top: 'top-1 left-1/2 -translate-x-1/2',
      right: 'top-1/2 right-[3px] -translate-y-1/2',
      bottom: 'bottom-1 left-1/2 -translate-x-1/2',
      left: 'top-1/2 left-[3px] -translate-y-1/2',
    },
  },
  defaultVariants: {
    side: 'top',
  },
});

type DotSide = NonNullable<VariantProps<typeof dotVariants>['side']>;

type ToggleGroupContextValue = VariantProps<typeof toggleVariants> & {
  // When set, each item renders a built-in selection-state dot (see
  // ToggleGroupItem) that fills in while the item is pressed. `dotSide`
  // picks which edge the dot hugs; defaults to 'top'.
  showDot?: boolean | undefined;
  emptySelectionFallback?: readonly string[] | undefined;
  dotSide?: DotSide | undefined;
};

const ToggleGroupContext = createContext<ToggleGroupContextValue>({
  size: 'default',
  variant: 'default',
});

type ToggleGroupRootProps<T extends ValidComponent = 'div'> =
  ToggleGroupPrimitive.ToggleGroupRootProps<T> &
    VariantProps<typeof toggleVariants> & {
      class?: string | undefined;
      children?: JSX.Element;
      showDot?: boolean;
      emptySelectionFallback?: readonly string[] | undefined;
      dotSide?: DotSide;
    };

const ToggleGroup = <T extends ValidComponent = 'div'>(
  props: PolymorphicProps<T, ToggleGroupRootProps<T>>,
) => {
  const [local, others] = splitProps(props as ToggleGroupRootProps, [
    'class',
    'children',
    'size',
    'variant',
    'showDot',
    'emptySelectionFallback',
    'dotSide',
  ]);

  return (
    <ToggleGroupPrimitive.Root
      class={cn('flex items-center justify-center gap-1', local.class)}
      {...others}
    >
      <ToggleGroupContext.Provider
        value={{
          get size() {
            return local.size;
          },
          get variant() {
            return local.variant;
          },
          get showDot() {
            return local.showDot;
          },
          get emptySelectionFallback() {
            return local.emptySelectionFallback;
          },
          get dotSide() {
            return local.dotSide;
          },
        }}
      >
        {local.children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
};

type ToggleGroupItemProps<T extends ValidComponent = 'button'> =
  ToggleGroupPrimitive.ToggleGroupItemProps<T> &
    VariantProps<typeof toggleVariants> & {
      class?: string | undefined;
      children?: JSX.Element;
    };

const ToggleGroupItem = <T extends ValidComponent = 'button'>(
  props: PolymorphicProps<T, ToggleGroupItemProps<T>>,
) => {
  const [local, others] = splitProps(props as ToggleGroupItemProps, [
    'class',
    'size',
    'variant',
    'children',
  ]);
  const context = useContext(ToggleGroupContext);
  const group = ToggleGroupPrimitive.useToggleGroupContext();
  return (
    <ToggleGroupPrimitive.Item
      class={cn(
        toggleVariants({
          size: context.size || local.size,
          variant: context.variant || local.variant,
        }),
        'hover:bg-muted hover:text-muted-foreground data-pressed:bg-accent data-pressed:text-accent-foreground',
        context.showDot && 'group relative',
        local.class,
      )}
      {...others}
    >
      {local.children}
      <Show when={context.showDot}>
        <div
          aria-hidden='true'
          class={cn(
            dotVariants({ side: context.dotSide }),
            'transition-opacity',
            context.emptySelectionFallback?.includes(others.value) &&
              group.listState().selectionManager().isEmpty()
              ? 'bg-muted-foreground'
              : 'bg-current opacity-0 group-data-pressed:opacity-100',
          )}
        />
      </Show>
    </ToggleGroupPrimitive.Item>
  );
};

export { ToggleGroup, ToggleGroupItem, dotVariants };
export type { DotSide };
