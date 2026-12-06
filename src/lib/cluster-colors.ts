import { toGamut, type Oklch, type P3, type Rgb } from 'culori';
import { type ClusteringData } from '@/types/font';

const CLUSTER_LIGHTNESS = 0.7193;
const CLUSTER_CHROMA = 0.157;
const CLUSTER_LABEL_LIGHTNESS_DARK = 0.62;
const CLUSTER_LABEL_LIGHTNESS_LIGHT = 0.55;
const CLUSTER_LABEL_CHROMA = 0.21;
const UNCLUSTERED_CSS = 'rgb(113 113 122)';
const mapToSrgb = toGamut('rgb', 'oklch');
const mapToDisplayP3 = toGamut('p3', 'oklch');

export type RgbColorSpace = 'srgb' | 'display-p3';

export function getClusterColorAngle(
  clustering: ClusteringData | null | undefined,
): number | undefined {
  return clustering
    ? clustering.cluster_angle +
        (clustering.leaf_angle - clustering.cluster_angle) * 0.1
    : undefined;
}

function oklch(
  angle: number,
  lightness = CLUSTER_LIGHTNESS,
  chroma = CLUSTER_CHROMA,
): Oklch {
  return {
    mode: 'oklch',
    l: lightness,
    c: chroma,
    h: (angle * 180) / Math.PI,
  };
}

/** CSS color for a font's backend-owned circular dendrogram angle. */
export function getClusterCssColor(angle: number | undefined): string {
  if (angle === undefined) return UNCLUSTERED_CSS;
  return `oklch(${CLUSTER_LIGHTNESS} ${CLUSTER_CHROMA} ${(angle * 180) / Math.PI})`;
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
  return colorSpace === 'display-p3'
    ? mapToDisplayP3(oklch(angle))
    : mapToSrgb(oklch(angle));
}

/** Deeper, higher-chroma OKLCH tint for font-name labels so samples stay primary. */
export function getClusterLabelRgb(
  angle: number,
  colorSpace: RgbColorSpace,
  isDark: boolean,
): Rgb | P3 {
  const color = oklch(
    angle,
    isDark ? CLUSTER_LABEL_LIGHTNESS_DARK : CLUSTER_LABEL_LIGHTNESS_LIGHT,
    CLUSTER_LABEL_CHROMA,
  );
  return colorSpace === 'display-p3' ? mapToDisplayP3(color) : mapToSrgb(color);
}
