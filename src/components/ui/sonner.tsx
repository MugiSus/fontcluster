import { useColorMode } from '@kobalte/core';
import type { Component, ComponentProps } from 'solid-js';

import { Toaster as Sonner } from 'solid-sonner';

type ToasterProps = ComponentProps<typeof Sonner>;

const Toaster: Component<ToasterProps> = (props) => {
  const { colorMode } = useColorMode();

  return (
    <Sonner
      theme={colorMode()}
      // 'toaster' is solid-sonner's required marker class, targeted by the
      // `group-[.toaster]:` variants in toastOptions below — not a Tailwind utility.
      // eslint-disable-next-line tailwindcss/no-custom-classname
      class='toaster group font-sans'
      // Sonner sizes every toast with `width: var(--width)` (default 356px) and
      // its unlayered styles read `--normal-*` over Tailwind v4 utilities, so
      // bind them directly to the active theme tokens.
      style={{
        '--width': '480px',
        '--normal-bg': 'hsl(var(--background))',
        '--normal-text': 'hsl(var(--foreground))',
        '--normal-border': 'hsl(var(--border))',
      }}
      toastOptions={{
        classes: {
          toast:
            'group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg',
          description: 'group-[.toast]:text-muted-foreground',
          actionButton:
            'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground',
          cancelButton:
            'group-[.toast]:bg-muted group-[.toast]:text-muted-foreground',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
