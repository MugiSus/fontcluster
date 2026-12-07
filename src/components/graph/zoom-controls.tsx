import { MaximizeIcon, MinusIcon, PlusIcon } from 'lucide-solid';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface GraphZoomControlsProps {
  onZoomIn?: (() => void) | undefined;
  onZoomOut?: (() => void) | undefined;
  onResetZoom?: (() => void) | undefined;
}

export function GraphZoomControls(props: GraphZoomControlsProps) {
  const { t } = useI18n();

  return (
    <div class='flex flex-col items-center rounded-full border border-border/50 bg-background/50 text-muted-foreground shadow-inner-background backdrop-blur-md'>
      <Tooltip placement='left'>
        <TooltipTrigger
          as={Button<'button'>}
          variant='ghost'
          size='icon'
          class='size-8 rounded-full text-muted-foreground shadow-none hover:bg-accent/80 hover:text-foreground'
          aria-label={t.graph.zoomControls.zoomIn()}
          disabled={!props.onZoomIn}
          onClick={() => props.onZoomIn?.()}
        >
          <PlusIcon class='size-4' />
        </TooltipTrigger>
        <TooltipContent>{t.graph.zoomControls.zoomIn()}</TooltipContent>
      </Tooltip>

      <Tooltip placement='left'>
        <TooltipTrigger
          as={Button<'button'>}
          variant='ghost'
          size='icon'
          class='size-8 rounded-full text-muted-foreground shadow-none hover:bg-accent/80 hover:text-foreground'
          aria-label={t.graph.zoomControls.resetView()}
          disabled={!props.onResetZoom}
          onClick={() => props.onResetZoom?.()}
        >
          <MaximizeIcon class='size-4' />
        </TooltipTrigger>
        <TooltipContent>{t.graph.zoomControls.resetView()}</TooltipContent>
      </Tooltip>

      <Tooltip placement='left'>
        <TooltipTrigger
          as={Button<'button'>}
          variant='ghost'
          size='icon'
          class='size-8 rounded-full text-muted-foreground shadow-none hover:bg-accent/80 hover:text-foreground'
          aria-label={t.graph.zoomControls.zoomOut()}
          disabled={!props.onZoomOut}
          onClick={() => props.onZoomOut?.()}
        >
          <MinusIcon class='size-4' />
        </TooltipTrigger>
        <TooltipContent>{t.graph.zoomControls.zoomOut()}</TooltipContent>
      </Tooltip>
    </div>
  );
}
