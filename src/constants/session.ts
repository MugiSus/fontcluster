import type {
  AlgorithmConfig,
  AnalysisOptions,
  AttributeAxisConfig,
  ClusteringOptions,
  RenderingOptions,
  SessionConfig,
  VectorizingOptions,
} from '@/types/session';
import type { FontWeight } from '@/types/font';

export const FALLBACK_WEIGHTS: FontWeight[] = [400];
export const FALLBACK_STYLES = ['normal'] as const;

export function effectiveRenderingWeights(
  rendering: RenderingOptions,
): FontWeight[] {
  return rendering.weights.length ? rendering.weights : FALLBACK_WEIGHTS;
}

export const DEFAULT_RENDERING_CONFIG: RenderingOptions = {
  text: 'A',
  weights: [],
  styles: [],
  font_set: 'google_fonts_popular300',
  font_size: 224,
};

export const DEFAULT_CLUSTERING_CONFIG: ClusteringOptions = {
  source: 'raw_vector',
  enable_z_scoring: true,
  method: 'complete',
  enable_preprocess_pca: true,
  preprocessing_dimensions: 64,
  distance_threshold: 0.25,
  target_cluster_count: 0,
  enable_attribute_emphasis: false,
  emphasis: {},
};

/**
 * The 37 O'Donovan crowdsourced font attributes (the set FontCLIP adopts),
 * as offered in the clustering emphasis controls. The eight most typographically
 * telling ones lead; the remaining 29 follow in the dataset's own order. Each
 * name must match a key in the model's `attribute_directions.json`.
 */
export const EMPHASIS_ATTRIBUTES = [
  'serif',
  'cursive',
  'italic',
  'formal',
  'delicate',
  'playful',
  'legible',
  'thin',
  'angular',
  'artistic',
  'attention-grabbing',
  'attractive',
  'bad',
  'boring',
  'calm',
  'capitals',
  'charming',
  'clumsy',
  'complex',
  'disorderly',
  'display',
  'dramatic',
  'fresh',
  'friendly',
  'gentle',
  'graceful',
  'happy',
  'modern',
  'monospace',
  'pretentious',
  'sharp',
  'sloppy',
  'soft',
  'strong',
  'technical',
  'warm',
  'wide',
] as const;

export type EmphasisAttribute = (typeof EMPHASIS_ATTRIBUTES)[number];

const FONTCLIP_EXCLUDED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'capitals',
  'monospace',
]);

/** The 35 FontCLIP-trained attributes in canonical alphabetical order. */
export const DEFAULT_PROFILE_ATTRIBUTES: readonly EmphasisAttribute[] =
  EMPHASIS_ATTRIBUTES.filter(
    (attribute) => !FONTCLIP_EXCLUDED_ATTRIBUTES.has(attribute),
  ).sort();

export function createDefaultAnalysisAttributes(): AttributeAxisConfig[] {
  return DEFAULT_PROFILE_ATTRIBUTES.map((id) => ({ id, enabled: true }));
}

export const FONTCLIP_PRECISION_MODELS = [
  'fontclip-vit-b32-fp32-v2',
  'fontclip-vit-b32-fp16-v2',
  'fontclip-vit-b32-int8-v2',
];

export const DEFAULT_VECTORIZING_CONFIG: VectorizingOptions = {
  model_id: 'fontclip-vit-b32-int8-v2',
};

export const DEFAULT_ANALYSIS_CONFIG: AnalysisOptions = {
  attributes: createDefaultAnalysisAttributes(),
};

export const DEFAULT_ALGORITHM_CONFIG: AlgorithmConfig = {
  rendering: DEFAULT_RENDERING_CONFIG,
  vectorizing: DEFAULT_VECTORIZING_CONFIG,
  analysis: DEFAULT_ANALYSIS_CONFIG,
  clustering: DEFAULT_CLUSTERING_CONFIG,
};

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  app_version: '0.5.0',
  modified_app_version: '0.5.0',
  session_id: '',
  title: '',
  created_at: new Date().toISOString(),
  modified_at: new Date().toISOString(),
  status: {
    process_status: 'empty',
    clusters_amount: 0,
    samples_amount: 0,
    clustering_stats: { clusters: [], cut_height: 0, merge_heights: [] },
    progress: {
      rendering: { numerator: 0, denominator: 1 },
      vectorizing: { numerator: 0, denominator: 1 },
      analysis: { numerator: 0, denominator: 1 },
      clustering: { numerator: 0, denominator: 1 },
    },
  },
  discovered_fonts: {},
  algorithm: DEFAULT_ALGORITHM_CONFIG,
};
