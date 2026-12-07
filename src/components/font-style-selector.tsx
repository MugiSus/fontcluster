import { For } from 'solid-js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { FONT_STYLES, type FontStyle } from '@/types/font';
import { useI18n } from '@/i18n';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface FontStyleSelectorProps {
  value: FontStyle[];
  isSingleSelect?: boolean;
  /** With no explicit selection, only the dots for these styles light up. */
  emptySelectionFallback?: readonly FontStyle[];
  onChange: (styles: FontStyle[]) => void;
}

export function FontStyleSelector(props: FontStyleSelectorProps) {
  const { t } = useI18n();
  const handleChange = (value: string | string[] | null) => {
    const styles = FONT_STYLES.filter((style) =>
      Array.isArray(value) ? value.includes(style) : value === style,
    );
    props.onChange(styles);
  };
  return (
    <ToggleGroup
      {...(props.isSingleSelect
        ? { multiple: false as const, value: props.value[0] ?? null }
        : { multiple: true as const, value: props.value })}
      showDot
      aria-label={t.controlPanel.fontStyle()}
      emptySelectionFallback={props.emptySelectionFallback}
      onChange={handleChange}
      class='gap-0.5'
    >
      <For each={FONT_STYLES}>
        {(style) => {
          const isItalic = style === 'italic';
          const label = isItalic ? 'Italic' : 'Normal';
          return (
            <Tooltip placement='bottom'>
              <TooltipTrigger
                as={ToggleGroupItem<'button'>}
                type='button'
                value={style}
                aria-label={label}
                class='size-8 rounded p-0 text-xs'
                classList={{ 'italic-style-initial': isItalic }}
              >
                {isItalic ? 'I' : 'U'}
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          );
        }}
      </For>
    </ToggleGroup>
  );
}
