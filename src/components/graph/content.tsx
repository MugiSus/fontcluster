import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  Show,
  type JSX,
} from 'solid-js';
import { GraphControls } from './controls';
import { GraphFilterDock } from './filter-dock';
import { GraphViewer, type ViewportControls } from './graph-viewer';
import { appState } from '@/store';
import {
  setActiveGraphWeights,
  setGraphStyleFilter,
  setGraphMode,
  setVisibleGraphClusters,
} from '@/commands/graph';
import { type FontItem, type RenderFontPreview } from '@/types/font';
import { type CopySelectedFont, type GraphToolMode } from './types';
import { GRAPH_MODE_ORDER } from '@/lib/graph-modes';
import { effectiveRenderingWeights } from '@/constants/session';

interface GraphContentProps {
  sessionKey: string;
  sampleImageUrl: (safeName: string) => string | undefined;
  copySelectedFont: CopySelectedFont;
  applySelectedFont?: ((item: FontItem) => Promise<void>) | undefined;
  renderFontPreview?: RenderFontPreview | undefined;
  showHud: boolean;
  controlAction?: JSX.Element;
  /** Host-specific actions; the shared graph does not import desktop APIs. */
  utilityControls?: JSX.Element;
}

export function GraphContent(props: GraphContentProps) {
  const [toolMode, setToolMode] = createSignal<GraphToolMode>('drag');
  // Keep the magnet view's image toggle independent of the other views.
  const [showGraphImages, setShowGraphImages] = createSignal(true);
  const [showMagnetImages, setShowMagnetImages] = createSignal(true);
  const isMagnetMode = () => appState.ui.graphMode === 'attribute-magnets';
  const showImages = () =>
    isMagnetMode() ? showMagnetImages() : showGraphImages();
  const toggleImages = () => {
    const setImages = isMagnetMode() ? setShowMagnetImages : setShowGraphImages;
    setImages((shown) => !shown);
  };
  const [showSamples, setShowSamples] = createSignal(true);
  const [showFontNames, setShowFontNames] = createSignal(false);
  const [showGlow, setShowGlow] = createSignal(false);
  const [showList, setShowList] = createSignal(true);
  const [isAutoSelectEnabled, setAutoSelectEnabled] = createSignal(true);
  const [isFilterOpen, setIsFilterOpen] = createSignal(false);
  const [viewportControls, setViewportControls] =
    createSignal<ViewportControls | null>(null);
  const sessionWeights = () =>
    effectiveRenderingWeights(appState.session.algorithm.rendering);
  const hasBothStyles = createMemo(
    () =>
      new Set(
        Object.values(appState.fonts.displayData).map(
          ({ meta }) => meta.font_style ?? 'normal',
        ),
      ).size > 1,
  );
  createEffect(
    on([() => props.sessionKey, hasBothStyles], () =>
      setGraphStyleFilter(null),
    ),
  );

  createEffect(() => {
    const weights = sessionWeights();
    if (weights.length > 0) {
      batch(() => {
        setActiveGraphWeights(weights);
        setVisibleGraphClusters([]);
      });
    }
  });

  return (
    <div class='relative isolate size-full overflow-clip bg-background'>
      <GraphViewer
        toolMode={toolMode()}
        isAutoSelectEnabled={isAutoSelectEnabled()}
        showPoints={appState.ui.graphMode !== 'attribute-profile'}
        showImages={showImages()}
        showSamples={showSamples()}
        showFontNames={showFontNames()}
        showList={showList()}
        showGlow={showGlow()}
        showHud={props.showHud}
        sessionKey={props.sessionKey}
        sampleImageUrl={props.sampleImageUrl}
        copySelectedFont={props.copySelectedFont}
        applySelectedFont={props.applySelectedFont}
        renderFontPreview={props.renderFontPreview}
        onViewportControlsChange={setViewportControls}
      />
      <div data-tauri-drag-region class='absolute inset-x-0 top-0 z-10 h-10' />
      <Show when={props.showHud}>
        <GraphControls
          controlAction={props.controlAction}
          utilityControls={props.utilityControls}
          toolMode={toolMode()}
          isAutoSelectEnabled={isAutoSelectEnabled()}
          showImages={showImages()}
          showSamples={showSamples()}
          showFontNames={showFontNames()}
          showList={showList()}
          showGlow={showGlow()}
          graphMode={appState.ui.graphMode}
          zoomControls={viewportControls()}
          isFilterOpen={isFilterOpen()}
          onToggleFilter={() => setIsFilterOpen((open) => !open)}
          onToolModeChange={setToolMode}
          onAutoSelectChange={setAutoSelectEnabled}
          onToggleImages={toggleImages}
          onToggleSamples={() => setShowSamples((shown) => !shown)}
          onToggleFontNames={() => setShowFontNames((shown) => !shown)}
          onToggleGlow={() => setShowGlow((shown) => !shown)}
          onToggleList={() => setShowList((shown) => !shown)}
          onCycleGraphMode={() => {
            const nextMode =
              GRAPH_MODE_ORDER[
                (GRAPH_MODE_ORDER.indexOf(appState.ui.graphMode) + 1) %
                  GRAPH_MODE_ORDER.length
              ];
            if (nextMode) setGraphMode(nextMode);
          }}
        />
        <GraphFilterDock
          isOpen={isFilterOpen()}
          weights={sessionWeights()}
          hasBothStyles={hasBothStyles()}
          onWeightsChange={setActiveGraphWeights}
          onOpenChange={setIsFilterOpen}
        />
      </Show>
    </div>
  );
}
