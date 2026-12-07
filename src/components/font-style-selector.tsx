import { For } from 'solid-js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { FONT_STYLES, type FontStyle } from '@/types/font';
import { useI18n } from '@/i18n';

interface FontStyleSelectorProps {
  value: FontStyle[];
  isSingleSelect?: boolean;
  /** Clearing the last selection emits this array, or [] when omitted. */
  emptySelectionFallback?: readonly FontStyle[];
  onChange: (styles: FontStyle[]) => void;
  hasUprightFallback?: boolean;
}

export function FontStyleSelector(props: FontStyleSelectorProps) {
  const { t } = useI18n();
  const handleChange = (value: string | string[] | null) => {
    const styles = FONT_STYLES.filter((style) =>
      Array.isArray(value) ? value.includes(style) : value === style,
    );
    props.onChange(
      styles.length ? styles : [...(props.emptySelectionFallback ?? [])],
    );
  };
  return (
    <ToggleGroup
      {...(props.isSingleSelect
        ? { multiple: false as const, value: props.value[0] ?? null }
        : { multiple: true as const, value: props.value })}
      showDot
      aria-label={t.controlPanel.fontStyle()}
      aria-description={
        props.hasUprightFallback ? t.controlPanel.uprightFallback() : undefined
      }
      onChange={handleChange}
      class='gap-0.5'
    >
      <For each={FONT_STYLES}>
        {(style) => (
          <ToggleGroupItem
            type='button'
            value={style}
            class='h-8 min-w-14 rounded px-2 text-xs disabled:text-muted-foreground disabled:opacity-100 disabled:data-pressed:bg-accent/50 disabled:data-pressed:text-muted-foreground'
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
