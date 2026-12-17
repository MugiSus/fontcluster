import { type GraphPointData } from './types';

/** Visual emphasis applied to one ordinary font point. Merge aliases keep
 * their separate dendrogram-node presentation because they use another key
 * space and topology. */
export type GraphPointEmphasis =
  'none' | 'family' | 'alias-source' | 'selected';

/**
 * The complete primitive presentation of one ordinary font point. Rendering
 * layers consume these values without consulting graph mode, toolbar toggles,
 * filtering, selection, or thinning state themselves.
 */
export interface GraphPointPresentation {
  readonly point: GraphPointData;
  readonly showSample: boolean;
  readonly showLabel: boolean;
  readonly showCore: boolean;
  /** Available side length for samples and labels, unbounded on free layouts. */
  readonly maxDetailSizePx: number;
  readonly isActive: boolean;
  readonly emphasis: GraphPointEmphasis;
}

interface GraphPointPresentationOptions {
  points: readonly GraphPointData[];
  sampleAxisX: number | null;
  activeKeys: ReadonlySet<string>;
  visibleDetailKeys: ReadonlySet<string>;
  selectedKey: string | null;
  selectedAliasSourceKey: string | null;
  selectedFamilyName: string | null;
  showSamples: boolean;
  showLabels: boolean;
  maxDetailSizePx: number;
}

/** Derives the single presentation source consumed by every font-point layer. */
export function deriveGraphPointPresentations(
  options: GraphPointPresentationOptions,
): GraphPointPresentation[] {
  return options.points.map((point) => {
    const isOnDetailAxis =
      options.sampleAxisX === null || point.x === options.sampleAxisX;
    const isVisibleDetail =
      isOnDetailAxis && options.visibleDetailKeys.has(point.key);
    const showSample = options.showSamples && isVisibleDetail;
    let emphasis: GraphPointEmphasis =
      options.selectedFamilyName === point.item.meta.family_name
        ? 'family'
        : 'none';
    if (options.selectedAliasSourceKey === point.key) {
      emphasis = 'alias-source';
    } else if (options.selectedKey === point.key) {
      emphasis = 'selected';
    }

    return {
      point,
      showSample,
      showLabel:
        options.showLabels &&
        isVisibleDetail &&
        (!showSample || options.maxDetailSizePx >= 40),
      showCore: !showSample,
      maxDetailSizePx: options.maxDetailSizePx,
      isActive: options.activeKeys.has(point.item.meta.safe_name),
      emphasis,
    };
  });
}
