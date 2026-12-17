import { type GraphMode } from '@/types/graph';

interface GraphModeCapabilities {
  source: 'dendrogram' | 'scatter' | 'attributes';
  canSelectMergeNodes: boolean;
}

export const GRAPH_MODE_ORDER: readonly GraphMode[] = [
  'scatter-plot',
  'shufflesnap',
  'radial-tree',
  'horizontal-tree',
  'attribute-profile',
  'attribute-magnets',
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
    'attribute-magnets': { source: 'attributes', canSelectMergeNodes: false },
    'scatter-plot': {
      source: 'scatter',
      canSelectMergeNodes: false,
    },
    'shufflesnap': { source: 'scatter', canSelectMergeNodes: false },
  };
