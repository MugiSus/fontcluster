import * as ListboxPrimitive from '@kobalte/core/listbox';
import {
  closestCenter,
  createSortable,
  DragDropProvider,
  DragDropSensors,
  DragOverlay,
  SortableProvider,
  maybeTransformStyle,
  type DragEvent,
} from '@thisbeyond/solid-dnd';
import {
  GripHorizontalIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
} from 'lucide-solid';
import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { Button } from '@/components/ui/button';
import { Switch, SwitchControl, SwitchThumb } from '@/components/ui/switch';
import {
  createDefaultAnalysisAttributes,
  DEFAULT_PROFILE_ATTRIBUTES,
  type EmphasisAttribute,
} from '@/constants/session';
import { useI18n } from '@/i18n';
import type { AttributeAxisConfig } from '@/types/session';

const BUILTIN_ATTRIBUTE_SET: ReadonlySet<string> = new Set(
  DEFAULT_PROFILE_ATTRIBUTES,
);

function isDefaultAttributeOrder(
  attributes: readonly AttributeAxisConfig[],
): boolean {
  if (attributes.length !== DEFAULT_PROFILE_ATTRIBUTES.length) return false;
  return attributes.every(
    (item, index) =>
      item.enabled && item.id === DEFAULT_PROFILE_ATTRIBUTES[index],
  );
}

interface SortableAttributeRowProps {
  item: ListboxPrimitive.ListboxItemProps['item'];
  id: string;
  translation: string | undefined;
  isCustom: boolean;
  isEnabled: boolean;
  isDisabled: boolean;
  onToggle: (id: string, isEnabled: boolean) => void;
  onRemove: (id: string) => void;
}

function SortableAttributeRow(props: SortableAttributeRowProps) {
  const { t } = useI18n();
  // `id` comes from `<Listbox.Root options={ids()}>` keyed by value.
  // eslint-disable-next-line solid/reactivity
  const sortable = createSortable(props.id);

  return (
    <ListboxPrimitive.Item
      item={props.item}
      ref={sortable.ref}
      style={maybeTransformStyle(sortable.transform)}
      class='flex h-7 items-center gap-1.5 rounded-sm px-1 text-xs transition-colors outline-none data-selected:bg-muted'
      classList={{
        'opacity-30': sortable.isActiveDraggable,
      }}
    >
      <div
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type='button'
          disabled={props.isDisabled}
          aria-label={t.controlPanel.attributes.dragHandle({
            name: props.translation ?? props.id,
          })}
          class='flex size-5 shrink-0 cursor-grab items-center justify-center rounded-sm text-muted-foreground hover:text-foreground active:cursor-grabbing disabled:cursor-default disabled:opacity-40'
          {...(props.isDisabled ? {} : sortable.dragActivators)}
        >
          <GripHorizontalIcon class='size-3.5' aria-hidden='true' />
        </button>
      </div>
      <ListboxPrimitive.ItemLabel
        class='flex min-w-0 flex-1 cursor-default items-baseline gap-1.5 overflow-hidden select-none'
        classList={{
          'text-foreground': props.isEnabled,
          'text-muted-foreground': !props.isEnabled,
        }}
        title={
          props.translation ? `${props.id} (${props.translation})` : props.id
        }
      >
        <span class='truncate text-xs'>{props.id}</span>
        <Show when={props.translation}>
          {(translation) => (
            <span class='shrink-0 text-xxs text-muted-foreground'>
              {translation()}
            </span>
          )}
        </Show>
      </ListboxPrimitive.ItemLabel>
      <Show when={props.isCustom}>
        <div
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type='button'
            disabled={props.isDisabled}
            aria-label={t.controlPanel.attributes.removeCustom({
              name: props.translation ?? props.id,
            })}
            class='flex size-4 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-opacity hover:opacity-85 disabled:pointer-events-none disabled:opacity-40'
            onClick={() => props.onRemove(props.id)}
          >
            <MinusIcon
              class='size-2.5'
              stroke-width={2.75}
              aria-hidden='true'
            />
          </button>
        </div>
      </Show>
      <div
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <Switch
          disabled={props.isDisabled}
          checked={props.isEnabled}
          onChange={(checked) => props.onToggle(props.id, checked)}
        >
          <SwitchControl size='sm'>
            <SwitchThumb size='sm' />
          </SwitchControl>
        </Switch>
      </div>
    </ListboxPrimitive.Item>
  );
}

interface AttributeListProps {
  attributes: readonly AttributeAxisConfig[];
  isDisabled: boolean;
  onChange: (next: AttributeAxisConfig[]) => void;
}

export function AttributeList(props: AttributeListProps) {
  const { t, locale } = useI18n();
  const [activeId, setActiveId] = createSignal<string | null>(null);
  const [customDraft, setCustomDraft] = createSignal('');
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());

  const ids = createMemo(() => props.attributes.map((item) => item.id));
  const enabledById = createMemo(
    () => new Map(props.attributes.map((item) => [item.id, item.enabled])),
  );
  const activeCount = createMemo(
    () => props.attributes.filter((item) => item.enabled).length,
  );
  const isAllEnabled = createMemo(
    () =>
      props.attributes.length > 0 &&
      props.attributes.every((item) => item.enabled),
  );
  const isDefault = createMemo(() => isDefaultAttributeOrder(props.attributes));

  createEffect(() => {
    if (props.isDisabled) {
      setSelectedIds(new Set<string>());
      setCustomDraft('');
      return;
    }
    const existing = new Set(ids());
    setSelectedIds((prev) => {
      let hasStale = false;
      for (const id of prev) {
        if (!existing.has(id)) {
          hasStale = true;
          break;
        }
      }
      if (!hasStale) return prev;
      return new Set([...prev].filter((id) => existing.has(id)));
    });
  });

  const translationFor = (id: string) =>
    locale() !== 'en' && BUILTIN_ATTRIBUTE_SET.has(id)
      ? t.controlPanel.equalizer.attributes[id as EmphasisAttribute]()
      : undefined;

  const handleToggle = (id: string, isEnabled: boolean) => {
    const selected = selectedIds();
    // Toggling a switch on any selected row applies to the whole selection.
    const targets = selected.has(id) ? selected : new Set([id]);
    props.onChange(
      props.attributes.map((item) =>
        targets.has(item.id) ? { ...item, enabled: isEnabled } : item,
      ),
    );
  };

  const handleToggleAll = (isEnabled: boolean) => {
    props.onChange(
      props.attributes.map((item) => ({ ...item, enabled: isEnabled })),
    );
  };

  const handleRemoveCustom = (id: string) => {
    if (BUILTIN_ATTRIBUTE_SET.has(id)) return;
    props.onChange(props.attributes.filter((item) => item.id !== id));
  };

  const handleAddCustom = () => {
    const trimmed = customDraft().trim();
    if (!trimmed) return;
    const normalizedLower = trimmed.toLowerCase();
    const existingIndex = props.attributes.findIndex(
      (item) =>
        item.id === trimmed ||
        (BUILTIN_ATTRIBUTE_SET.has(item.id) && item.id === normalizedLower),
    );
    if (existingIndex !== -1) {
      const existing = props.attributes[existingIndex]!;
      if (!existing.enabled) {
        props.onChange(
          props.attributes.map((item, idx) =>
            idx === existingIndex ? { ...item, enabled: true } : item,
          ),
        );
      }
      setCustomDraft('');
      return;
    }
    props.onChange([...props.attributes, { id: trimmed, enabled: true }]);
    setCustomDraft('');
  };

  const handleReset = () => {
    setSelectedIds(new Set<string>());
    props.onChange(createDefaultAnalysisAttributes());
  };

  const handleDragStart = ({ draggable }: DragEvent) => {
    setActiveId(String(draggable.id));
  };

  const handleDragEnd = ({ draggable, droppable }: DragEvent) => {
    setActiveId(null);
    if (!draggable || !droppable || draggable.id === droppable.id) return;
    const fromIndex = props.attributes.findIndex(
      (item) => item.id === String(draggable.id),
    );
    const toIndex = props.attributes.findIndex(
      (item) => item.id === String(droppable.id),
    );
    if (fromIndex === -1 || toIndex === -1) return;
    const next = props.attributes.slice();
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    props.onChange(next);
  };

  return (
    <div class='flex flex-col gap-1.5 pt-1'>
      <div class='flex items-center justify-between gap-2 text-xs text-muted-foreground'>
        <span class='tabular-nums'>
          {activeCount()} / {props.attributes.length}
        </span>
        <Button
          type='button'
          variant='link'
          size='sm'
          disabled={props.isDisabled || isDefault()}
          class='h-6 cursor-pointer gap-1 p-0 text-xs'
          onClick={handleReset}
        >
          <RotateCcwIcon class='size-2.5!' aria-hidden='true' />
          {t.controlPanel.attributes.reset()}
        </Button>
      </div>
      <DragDropProvider
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        collisionDetector={closestCenter}
      >
        <DragDropSensors />
        <div class='-mx-1'>
          <div class='mb-0.5 flex h-7 items-center gap-1.5 rounded-sm px-1 text-xs'>
            <span class='size-5 shrink-0' aria-hidden='true' />
            <span class='min-w-0 flex-1 truncate font-medium text-muted-foreground select-none'>
              {t.controlPanel.attributes.all()}
            </span>
            <Switch
              disabled={props.isDisabled || props.attributes.length === 0}
              checked={isAllEnabled()}
              onChange={handleToggleAll}
            >
              <SwitchControl size='sm'>
                <SwitchThumb size='sm' />
              </SwitchControl>
            </Switch>
          </div>
          <SortableProvider ids={ids()}>
            <ListboxPrimitive.Root<string>
              options={ids()}
              optionValue={(id) => id}
              optionTextValue={(id) => {
                const translation = translationFor(id);
                return translation ? `${id} ${translation}` : id;
              }}
              optionDisabled={() => props.isDisabled}
              selectionMode='multiple'
              selectionBehavior='replace'
              shouldFocusOnHover={false}
              disallowTypeAhead
              value={selectedIds()}
              onChange={setSelectedIds}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && selectedIds().size > 0) {
                  event.preventDefault();
                  setSelectedIds(new Set<string>());
                }
              }}
              class='outline-none'
              renderItem={(item) => (
                <SortableAttributeRow
                  item={item}
                  id={item.rawValue}
                  translation={translationFor(item.rawValue)}
                  isCustom={!BUILTIN_ATTRIBUTE_SET.has(item.rawValue)}
                  isEnabled={enabledById().get(item.rawValue) ?? true}
                  isDisabled={props.isDisabled}
                  onToggle={handleToggle}
                  onRemove={handleRemoveCustom}
                />
              )}
            />
          </SortableProvider>
          <div class='flex h-7 items-center gap-1.5 rounded-sm px-1 text-xs'>
            <button
              type='button'
              disabled={props.isDisabled || !customDraft().trim()}
              aria-label={t.controlPanel.attributes.addButton()}
              class='flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-40'
              onClick={handleAddCustom}
            >
              <PlusIcon class='size-3.5' aria-hidden='true' />
            </button>
            <input
              type='text'
              disabled={props.isDisabled}
              value={customDraft()}
              onInput={(event) => setCustomDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  handleAddCustom();
                }
              }}
              placeholder={t.controlPanel.attributes.addPlaceholder()}
              spellcheck={false}
              class='h-full min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'
            />
          </div>
        </div>
        <DragOverlay>
          <Show when={activeId()}>
            {(id) => (
              <div class='flex h-7 items-center gap-1.5 rounded-sm border border-border bg-background/95 px-1 text-xs shadow-md'>
                <span class='flex size-5 shrink-0 items-center justify-center text-foreground'>
                  <GripHorizontalIcon class='size-3.5' aria-hidden='true' />
                </span>
                <span class='flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden text-foreground'>
                  <span class='truncate text-xs'>{id()}</span>
                  <Show when={translationFor(id())}>
                    {(translation) => (
                      <span class='shrink-0 text-xxs text-muted-foreground'>
                        {translation()}
                      </span>
                    )}
                  </Show>
                </span>
              </div>
            )}
          </Show>
        </DragOverlay>
      </DragDropProvider>
    </div>
  );
}
