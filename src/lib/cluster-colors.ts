import {
  clampChroma,
  formatCss,
  p3,
  rgb,
  type Jch,
  type P3,
  type Rgb,
} from 'culori';
import { type ClusteringData } from '@/types/font';

// JzCzhz (polar JzAzBz, Safdar et al. 2017): designed for wide-gamut Display P3
// perceptual uniformity, keeping reds and greens vivid without pale washout.
// In culori's SDR scale, white sits at Jz ≈ 0.222.
const CLUSTER_JZ = 0.155;
const CLUSTER_CZ = 0.135;
const CLUSTER_LABEL_JZ_DARK = 0.145;
const CLUSTER_LABEL_JZ_LIGHT = 0.1;
const CLUSTER_LABEL_CZ = 0.135;
const UNCLUSTERED_CSS = 'rgb(113 113 122)';

export type RgbColorSpace = 'srgb' | 'display-p3';

export function getClusterColorAngle(
  clustering: ClusteringData | null | undefined,
): number | undefined {
  return clustering
    ? clustering.cluster_angle +
        (clustering.leaf_angle - clustering.cluster_angle) * 0.1
    : undefined;
}

function jch(angle: number, j = CLUSTER_JZ, c = CLUSTER_CZ): Jch {
  return {
    mode: 'jch',
    j,
    c,
    h: (angle * 180) / Math.PI,
  };
}

function mapJchToColorSpace(color: Jch, colorSpace: RgbColorSpace): Rgb | P3 {
  if (colorSpace === 'display-p3') {
    return p3(clampChroma(color, 'jch', 'p3'));
  }
  return rgb(clampChroma(color, 'jch', 'rgb'));
}

/** CSS color for a font's backend-owned circular dendrogram angle. */
export function getClusterCssColor(angle: number | undefined): string {
  if (angle === undefined) return UNCLUSTERED_CSS;
  return formatCss(mapJchToColorSpace(jch(angle), 'display-p3'));
}

export function getClusteringCssColor(
  clustering: ClusteringData | null | undefined,
): string {
  return getClusterCssColor(getClusterColorAngle(clustering));
}

/** Encoded RGB channels gamut-mapped to the selected output color space. */
export function getClusterRgb(
  angle: number,
  colorSpace: RgbColorSpace,
): Rgb | P3 {
  return mapJchToColorSpace(jch(angle), colorSpace);
}

/** Deeper JzCzhz tint for font-name labels so samples stay primary. */
export function getClusterLabelRgb(
  angle: number,
  colorSpace: RgbColorSpace,
  isDark: boolean,
): Rgb | P3 {
  return mapJchToColorSpace(
    jch(
      angle,
      isDark ? CLUSTER_LABEL_JZ_DARK : CLUSTER_LABEL_JZ_LIGHT,
      CLUSTER_LABEL_CZ,
    ),
    colorSpace,
  );
}
