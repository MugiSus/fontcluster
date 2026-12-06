import * as Dialog from '@kobalte/core/dialog';
import { XIcon } from 'lucide-solid';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { ControlContent } from './content';

/** Kobalte owns open state, focus trapping/restoration and dismissal. */
export function ControlDrawer(props: {
  onBackdropWheel: (event: WheelEvent) => void;
}) {
  const { t } = useI18n();
  let closeButton: HTMLButtonElement | undefined;
  // Keep ControlContent mounted under the drawer's owner so closing the drawer
  // detaches the form without discarding unsaved stage edits.
  const controlContent = <ControlContent />;
  // The app shell already locks document scrolling; only the form scrolls.
  return (
    <Dialog.Root preventScroll={false}>
      <div class='rounded-full border border-border/50 bg-background/50 shadow-inner-background backdrop-blur-md'>
        <Dialog.Trigger
          as={Button<'button'>}
          variant='ghost'
          size='sm'
          class='h-8 rounded-full px-3 text-xs text-muted-foreground capitalize hover:bg-accent/80 hover:text-foreground'
          aria-label={t.panels.open({ title: t.panels.control() })}
        >
          {t.panels.control()}
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay
          class='fixed inset-0 z-50 bg-black/20 duration-200 data-closed:animate-out data-closed:fade-out-0 data-expanded:animate-in data-expanded:fade-in-0 motion-reduce:animate-none'
          onWheel={props.onBackdropWheel}
        />
        <Dialog.Content
          class='fixed inset-y-0 left-0 z-50 flex w-80 max-w-full flex-col border-r bg-background text-foreground shadow-xl outline-hidden duration-200 contain-content data-closed:animate-out data-closed:slide-out-to-left data-expanded:animate-in data-expanded:slide-in-from-left motion-reduce:animate-none'
          onOpenAutoFocus={(event) => {
            if (closeButton) {
              event.preventDefault();
              closeButton.focus({ preventScroll: true });
            }
          }}
        >
          <div class='flex h-10 shrink-0 items-center border-b pr-1.5 pl-4'>
            <Dialog.Title
              data-tauri-drag-region
              class='flex h-full min-w-0 flex-1 items-center justify-end-safe pr-2 text-right text-xs font-medium capitalize'
            >
              {t.panels.control()}
            </Dialog.Title>
            <Dialog.CloseButton
              as={Button<'button'>}
              ref={closeButton}
              variant='ghost'
              size='icon'
              class='size-8 rounded-full text-muted-foreground'
              aria-label={t.panels.close({ title: t.panels.control() })}
            >
              <XIcon class='size-3.5' />
            </Dialog.CloseButton>
          </div>
          {controlContent}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
