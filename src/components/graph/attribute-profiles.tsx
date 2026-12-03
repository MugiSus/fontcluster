import { createMemo, For, Show } from 'solid-js';
import { useI18n } from '@/i18n';
import { PROFILE_ATTRIBUTES } from '@/lib/attribute-profiles';
import { getClusterCssColor } from '@/lib/cluster-colors';
import type { GraphPointData } from './types';
import { getGraphPointByKey } from './font-point-index';
import {
  profileVertexX,
  profileX,
  profileY,
  type AttributeProfileLayout,
} from './layouts/attribute-profile-layout';

export function AttributeProfiles(props: {
  layout: AttributeProfileLayout;
  activeKey: string | null;
  startSamples: GraphPointData[];
  endSamples: GraphPointData[];
  zoom: number;
}) {
  const { t } = useI18n();
  const active = createMemo(() => {
    const key = props.activeKey;
    const heights = key && props.layout.profiles.get(key);
    if (!key || !heights) return;
    return {
      path:
        'M' +
        Array.from(heights, (y, i) => `${profileVertexX(i)},${y}`).join(' '),
      color: getClusterCssColor(getGraphPointByKey(key)?.colorAngle),
    };
  });
  return (
    <g
      class='pointer-events-none text-muted-foreground'
      role='img'
      aria-label={t.graph.bottomToolbar.attributeProfile()}
      font-size={12 * props.zoom}
    >
      <For each={[0, 0.25, 0.5, 0.75, 1]}>
        {(tick) => (
          <g>
            <line
              x1={profileX(0)}
              x2={profileX(PROFILE_ATTRIBUTES.length - 1)}
              y1={profileY(tick)}
              y2={profileY(tick)}
              stroke='currentColor'
              opacity='.18'
              vector-effect='non-scaling-stroke'
            />
            <text
              x={profileX(0) + 6 * props.zoom}
              y={profileY(tick)}
              dominant-baseline='middle'
              text-anchor='start'
              fill='currentColor'
            >
              {tick}
            </text>
          </g>
        )}
      </For>
      <For each={PROFILE_ATTRIBUTES}>
        {(label, i) => (
          <g transform={`translate(${profileX(i())} 0)`}>
            <line
              y1={0}
              y2={props.layout.height}
              stroke='currentColor'
              opacity='.25'
              vector-effect='non-scaling-stroke'
            />
            <text
              transform={`translate(0 ${-6 * props.zoom}) rotate(-45)`}
              fill='currentColor'
            >
              {label}
            </text>
          </g>
        )}
      </For>
      <For each={[...props.startSamples, ...props.endSamples]}>
        {(point) => (
          <circle
            cx={point.x}
            cy={point.y}
            r={2 * props.zoom}
            fill={getClusterCssColor(point.colorAngle)}
          />
        )}
      </For>
      <Show when={active()}>
        {(row) => (
          <path
            d={row().path}
            fill='none'
            stroke={row().color}
            stroke-width='2'
            vector-effect='non-scaling-stroke'
          />
        )}
      </Show>
    </g>
  );
}
