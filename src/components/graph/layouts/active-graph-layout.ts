import { createMemo, createRoot } from 'solid-js';
import { appState } from '@/store';
import { createDendrogramTopology } from '@/components/graph/dendrogram-topology';
import {
  createRadialTreeLayout,
  type RadialTreeLayout,
} from './radial-tree-layout';
import {
  createScatterPlotLayout,
  type ScatterPlotLayout,
} from './scatter-plot-layout';
import {
  createShuffleSnapLayout,
  type ShuffleSnapLayout,
} from './shufflesnap-layout';
import {
  createHorizontalTreeLayout,
  type HorizontalTreeLayout,
} from './horizontal-tree-layout';
import {
  createAttributeMagnetsLayout,
  type AttributeMagnetsLayout,
} from './attribute-magnets-layout';
import {
  createAttributeProfileLayout,
  type AttributeProfileLayout,
} from './attribute-profile-layout';

export type GraphLayout =
  | AttributeMagnetsLayout
  | AttributeProfileLayout
  | RadialTreeLayout
  | HorizontalTreeLayout
  | ScatterPlotLayout
  | ShuffleSnapLayout;

const layoutState = createRoot(() => {
  const filteredFonts = () => {
    const fonts = appState.fonts.displayData;
    return Array.from(appState.fonts.filteredKeys, (key) => fonts[key]!);
  };

  const topology = createMemo(() => {
    const dendrogram = appState.dendrogram;
    return dendrogram
      ? createDendrogramTopology(dendrogram, appState.fonts.displayData)
      : null;
  });

  const layout = createMemo<GraphLayout | null>(() => {
    switch (appState.ui.graphMode) {
      case 'attribute-magnets':
        return createAttributeMagnetsLayout(
          appState.fonts.displayData,
          filteredFonts,
        );
      case 'attribute-profile': {
        const clustering = appState.session.algorithm.clustering;
        const isStandardized =
          clustering.source !== 'analyzed_attributes' ||
          clustering.enable_z_scoring;
        return createAttributeProfileLayout(
          // Raw scores keep the session-wide scale and highlight threshold.
          isStandardized
            ? filteredFonts
            : () => Object.values(appState.fonts.displayData),
          appState.session.algorithm.analysis?.attributes,
          isStandardized,
        );
      }
      case 'radial-tree': {
        const currentTopology = topology();
        return currentTopology ? createRadialTreeLayout(currentTopology) : null;
      }
      case 'horizontal-tree': {
        const currentTopology = topology();
        return currentTopology
          ? createHorizontalTreeLayout(currentTopology)
          : null;
      }
      case 'shufflesnap':
        return createShuffleSnapLayout(appState.fonts.displayData);
      case 'scatter-plot': {
        const clustering = appState.session.algorithm.clustering;
        const enabledAttributes =
          clustering.source === 'analyzed_attributes'
            ? (appState.session.algorithm.analysis?.attributes ?? [])
                .filter((item) => item.enabled)
                .map((item) => item.id)
            : [];
        const axisLabels =
          enabledAttributes.length === 1
            ? { x: enabledAttributes[0]! }
            : enabledAttributes.length === 2
              ? { x: enabledAttributes[0]!, y: enabledAttributes[1]! }
              : undefined;
        return createScatterPlotLayout(appState.fonts.displayData, axisLabels);
      }
    }
  });
  return layout;
});

export const activeGraphLayout = layoutState;

export const dendrogramTreeLayout = ():
  RadialTreeLayout | HorizontalTreeLayout | null => {
  const layout = layoutState();
  return layout?.mode === 'radial-tree' || layout?.mode === 'horizontal-tree'
    ? layout
    : null;
};
