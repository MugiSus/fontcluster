import Drawer from '@corvu/drawer';
import { createFocusScope } from '@kobalte/core/primitives/create-focus-scope';
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from 'lucide-solid';
import { createSignal } from 'solid-js';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { ControlContent } from './content';

const edgeHandleClass =
  'top-1/2 flex h-12 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-r-md border border-l-0 border-border/50 bg-background text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden';

/** Solid UI's Solid 1 drawer, styled for the left edge of the graph. */
export function ControlDrawer() {
  const { t } = useI18n();
  let closeButton!: HTMLButtonElement;
  let trigger!: HTMLButtonElement;
  const rememberTrigger = (
    event: MouseEvent & { currentTarget: HTMLButtonElement },
  ) => {
    trigger = event.currentTarget;
  };
  const [isPopupOpen, setIsPopupOpen] = createSignal(false);
  // Keep ControlContent mounted under the drawer's owner so closing the drawer
  // detaches the form without discarding unsaved stage edits.
  const controlContent = <ControlContent onPopupOpenChange={setIsPopupOpen} />;
  return (
    <Drawer
      side='left'
      modal={false}
      trapFocus={false}
      closeOnEscapeKeyDown={!isPopupOpen()}
      closeOnOutsidePointer={false}
      closeOnOutsideFocus={false}
    >
      <div class='rounded-full border border-border/50 bg-background/50 shadow-inner-background backdrop-blur-md'>
        <Drawer.Trigger
          as={Button<'button'>}
          onClick={rememberTrigger}
          variant='ghost'
          size='sm'
          class='h-8 rounded-full px-3 text-xs text-muted-foreground capitalize hover:bg-accent/80 hover:text-foreground'
          aria-label={t.panels.open({ title: t.panels.control() })}
        >
          {t.panels.control()}
        </Drawer.Trigger>
      </div>
      <Drawer.Trigger
        onClick={rememberTrigger}
        aria-label={t.panels.open({ title: t.panels.control() })}
        class={`fixed left-0 ${edgeHandleClass} aria-expanded:hidden`}
      >
        <ChevronRightIcon aria-hidden='true' class='size-4' />
      </Drawer.Trigger>
      <Drawer.Portal>
        <Drawer.Content
          ref={(panel: HTMLDivElement) => {
            // Share the focus stack with the form's portalled Kobalte menus.
            createFocusScope(
              {
                onMountAutoFocus: (event) => {
                  event.preventDefault();
                  closeButton.focus({ preventScroll: true });
                },
                onUnmountAutoFocus: (event) => {
                  if (event.defaultPrevented) return;
                  event.preventDefault();
                  trigger.focus({ preventScroll: true });
                },
              },
              () => panel,
            );
          }}
          inert={Drawer.useContext().transitionState() === 'closing'}
          class='fixed inset-y-0 left-0 z-50 flex w-80 max-w-[calc(100%-1.25rem)] flex-col border-r border-border/50 bg-background text-foreground shadow-xl outline-hidden contain-layout after:pointer-events-none after:absolute after:inset-y-0 after:right-full after:w-1/2 after:bg-inherit data-transitioning:transition-transform data-transitioning:duration-200 motion-reduce:duration-0'
        >
          <Drawer.Close
            class={`absolute left-full ${edgeHandleClass}`}
            aria-label={t.panels.close({ title: t.panels.control() })}
          >
            <ChevronLeftIcon aria-hidden='true' class='size-4' />
          </Drawer.Close>
          <div class='flex h-10 shrink-0 items-center border-b pr-1.5 pl-4'>
            <Drawer.Label
              data-tauri-drag-region
              class='flex h-full min-w-0 flex-1 items-center justify-end-safe pr-2 text-right text-xs font-medium capitalize'
            >
              {t.panels.control()}
            </Drawer.Label>
            <Drawer.Close
              as={Button<'button'>}
              ref={closeButton}
              variant='ghost'
              size='icon'
              class='size-8 rounded-full text-muted-foreground'
              aria-label={t.panels.close({ title: t.panels.control() })}
            >
              <XIcon class='size-3.5' />
            </Drawer.Close>
          </div>
          {controlContent}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer>
  );
}
