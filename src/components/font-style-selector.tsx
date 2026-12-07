import { For } from 'solid-js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { FONT_STYLES, type FontStyle } from '@/types/font';
import { useI18n } from '@/i18n';

interface FontStyleSelectorProps {
  value: FontStyle[];
  emptySelectionFallback?: readonly FontStyle[];
  onChange: (styles: FontStyle[]) => void;
  hasUprightFallback?: boolean;
}

export function FontStyleSelector(props: FontStyleSelectorProps) {
  const { t } = useI18n();
  return (
    <ToggleGroup
      multiple
      showDot
      aria-label={t.controlPanel.italic()}
      value={props.value}
      onChange={(values) => {
        const styles = FONT_STYLES.filter((style) => values.includes(style));
        props.onChange(
          styles.length ? styles : [...(props.emptySelectionFallback ?? [])],
        );
      }}
      class='gap-0.5'
    >
      <For each={FONT_STYLES}>
        {(style) => (
          <ToggleGroupItem
            type='button'
            value={style}
            class='h-8 min-w-14 rounded px-2 text-xs'
            classList={{ italic: style === 'italic' }}
            isDotDimmed={style === 'normal' && !!props.hasUprightFallback}
          >
            {style === 'normal' ? 'Upright' : 'Italic'}
          </ToggleGroupItem>
        )}
      </For>
    </ToggleGroup>
  );
}
