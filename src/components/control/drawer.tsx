import * as DialogPrimitive from '@kobalte/core/dialog';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  WrenchIcon,
  XIcon,
} from 'lucide-solid';
import { createEffect, createSignal, on } from 'solid-js';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { ControlContent } from './content';

const edgeHandleClass =
  'top-1/2 flex h-12 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-r-md border border-l-0 border-border bg-background text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden';

/** Non-modal left-edge control drawer built on Kobalte Dialog. Kept force-mounted
 *  on a GPU-composited transform layer so open/close never inserts or lays out
 *  the form subtree mid-animation. */
export function ControlDrawer() {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = createSignal(false);
  let contentRef: HTMLDivElement | undefined;
  let closeButton: HTMLButtonElement | undefined;
  let lastTrigger: HTMLButtonElement | undefined;
  const rememberTrigger = (
    event: MouseEvent & { currentTarget: HTMLButtonElement },
  ) => {
    lastTrigger = event.currentTarget;
  };
  const controlContent = <ControlContent />;

  createEffect(
    on(
      isOpen,
      (open) => {
        if (open) {
          closeButton?.focus({ preventScroll: true });
        } else if (
          contentRef &&
          document.activeElement instanceof Node &&
          contentRef.contains(document.activeElement)
        ) {
          lastTrigger?.focus({ preventScroll: true });
        }
      },
      { defer: true },
    ),
  );

  return (
    <DialogPrimitive.Root
      open={isOpen()}
      onOpenChange={setIsOpen}
      modal={false}
      preventScroll={false}
      forceMount
    >
      <div class='rounded-full border border-border/50 bg-background/50 shadow-inner-background backdrop-blur-md'>
        <DialogPrimitive.Trigger
          as={Button<'button'>}
          onClick={rememberTrigger}
          variant='ghost'
          size='sm'
          class='h-8 gap-1.5 rounded-full px-3 text-xs text-muted-foreground capitalize hover:bg-accent/80 hover:text-foreground'
          aria-label={
            isOpen()
              ? t.panels.close({ title: t.panels.cockpit() })
              : t.panels.open({ title: t.panels.cockpit() })
          }
        >
          <WrenchIcon aria-hidden='true' class='size-3.5!' />
          {isOpen()
            ? t.panels.close({ title: t.panels.cockpit() })
            : t.panels.cockpit()}
        </DialogPrimitive.Trigger>
      </div>
      <button
        type='button'
        onClick={(event) => {
          rememberTrigger(event);
          setIsOpen(true);
        }}
        aria-expanded={isOpen()}
        aria-label={t.panels.open({ title: t.panels.cockpit() })}
        class={`fixed left-0 ${edgeHandleClass} aria-expanded:hidden`}
      >
        <ChevronRightIcon aria-hidden='true' class='size-4' />
      </button>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          ref={contentRef}
          aria-hidden={!isOpen()}
          inert={!isOpen()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (!isOpen()) event.preventDefault();
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          class='fixed inset-y-0 left-0 z-50 flex w-80 max-w-[calc(100%-1.25rem)] flex-col border-r border-border bg-background text-foreground shadow-xl outline-hidden transition-transform duration-200 ease-out will-change-transform contain-layout data-closed:pointer-events-none data-closed:translate-x-[calc(-100%-2rem)] data-expanded:translate-x-0 motion-reduce:transition-none'
        >
          <DialogPrimitive.CloseButton
            class={`absolute left-full ${edgeHandleClass}`}
            aria-label={t.panels.close({ title: t.panels.cockpit() })}
          >
            <ChevronLeftIcon aria-hidden='true' class='size-4' />
          </DialogPrimitive.CloseButton>
          <div class='flex h-10 shrink-0 items-center border-b pr-1.5 pl-4'>
            <DialogPrimitive.Title
              data-tauri-drag-region
              class='flex h-full min-w-0 flex-1 items-center justify-end-safe gap-1.5 pr-2 text-right text-xs font-medium capitalize'
            >
              <WrenchIcon aria-hidden='true' class='size-3.5' />
              {t.panels.cockpit()}
            </DialogPrimitive.Title>
            <DialogPrimitive.CloseButton
              as={Button<'button'>}
              ref={closeButton}
              variant='ghost'
              size='icon'
              class='size-8 rounded-full text-muted-foreground'
              aria-label={t.panels.close({ title: t.panels.cockpit() })}
            >
              <XIcon class='size-3.5' />
            </DialogPrimitive.CloseButton>
          </div>
          {controlContent}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
