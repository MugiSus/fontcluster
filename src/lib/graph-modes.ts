import { type GraphMode } from '@/types/graph';

interface GraphModeCapabilities {
  source: 'dendrogram' | 'scatter' | 'attributes';
  canSelectMergeNodes: boolean;
}

export const GRAPH_MODE_ORDER: readonly GraphMode[] = [
  'scatter-plot',
  'attribute-profile',
  'radial-tree',
  'horizontal-tree',
];

export const GRAPH_MODE_CAPABILITIES: Record<GraphMode, GraphModeCapabilities> =
  {
    'radial-tree': {
      source: 'dendrogram',
      canSelectMergeNodes: true,
    },
    'horizontal-tree': {
      source: 'dendrogram',
      canSelectMergeNodes: true,
    },
    'attribute-profile': { source: 'attributes', canSelectMergeNodes: false },
    'scatter-plot': {
      source: 'scatter',
      canSelectMergeNodes: false,
    },
  };

export function availableGraphModes(
  hasDendrogram: boolean,
  hasScatter: boolean,
  hasAttributes = false,
): GraphMode[] {
  const sources = {
    dendrogram: hasDendrogram,
    scatter: hasScatter,
    attributes: hasAttributes,
  };
  return GRAPH_MODE_ORDER.filter(
    (mode) => sources[GRAPH_MODE_CAPABILITIES[mode].source],
  );
}
