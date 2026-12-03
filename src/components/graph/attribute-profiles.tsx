import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import { useI18n } from '@/i18n';
import { PROFILE_ATTRIBUTES } from '@/lib/attribute-profiles';
import { getClusterCssColor } from '@/lib/cluster-colors';
import type { GraphPointData, GraphViewBox } from './types';
import { getGraphPointByKey } from './font-point-index';
import {
  profilePath,
  profileX,
  type AttributeProfileLayout,
} from './layouts/attribute-profile-layout';

const EDGE_INSET_PX = 16;
const LABEL_GAP_PX = 6;

function ProfileAxisLabel(props: {
  label: string;
  isUpper: boolean;
  axisEnd: number;
  screenEdge: number;
  zoom: number;
}) {
  let contents!: SVGGElement;
  const [outerEdge, setOuterEdge] = createSignal(0);
  onMount(() => {
    // Measure in the label's fixed 12px coordinate system, including rotation.
    // Panning and zooming then only change the outer transform.
    const measure = () => {
      if (!contents.isConnected) return;
      const bounds = contents.getBBox();
      setOuterEdge(props.isUpper ? bounds.y : bounds.y + bounds.height);
    };
    measure();
    if (document.fonts.status === 'loading')
      void document.fonts.ready.then(measure);
  });
  const y = () => {
    const direction = props.isUpper ? -1 : 1;
    const natural = props.axisEnd + direction * LABEL_GAP_PX * props.zoom;
    const pinned =
      props.screenEdge - (direction * EDGE_INSET_PX + outerEdge()) * props.zoom;
    return props.isUpper
      ? Math.max(natural, pinned)
      : Math.min(natural, pinned);
  };
  return (
    <g transform={`translate(0 ${y()}) scale(${props.zoom})`}>
      <g ref={contents} font-size={12}>
        <text
          transform={props.isUpper ? 'rotate(-45)' : 'rotate(45)'}
          dominant-baseline='central'
        >
          {props.label}
          {props.isUpper ? '+' : '-'}
        </text>
      </g>
    </g>
  );
}

export function AttributeProfiles(props: {
  layout: AttributeProfileLayout;
  viewBox: GraphViewBox;
  size: { width: number; height: number };
  activeKey: string | null;
  startSamples: GraphPointData[];
  endSamples: GraphPointData[];
  zoom: number;
}) {
  const { t } = useI18n();
  // The SVG centers its viewBox when the window and graph aspect ratios differ.
  const edges = createMemo(() => {
    const { x, y, width, height } = props.viewBox;
    const halfHeight = (props.size.height * props.zoom) / 2;
    return {
      left: x + (width - props.size.width * props.zoom) / 2,
      top: y + height / 2 - halfHeight,
      bottom: y + height / 2 + halfHeight,
    };
  });
  const lastAxis = profileX(PROFILE_ATTRIBUTES.length - 1);
  const scaleX = createMemo(() =>
    Math.min(
      lastAxis,
      Math.max(profileX(0), edges().left + EDGE_INSET_PX * props.zoom),
    ),
  );
  const active = createMemo(() => {
    const key = props.activeKey;
    const heights = key && props.layout.profiles.get(key);
    if (!key || !heights) return;
    return {
      path: profilePath(heights),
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
      <For each={props.layout.ticks}>
        {(tick) => (
          <line
            x1={profileX(0)}
            x2={lastAxis}
            y1={tick.y}
            y2={tick.y}
            stroke='currentColor'
            opacity={tick.value === 0 ? 0.65 : 0.18}
            vector-effect='non-scaling-stroke'
          />
        )}
      </For>
      <For each={PROFILE_ATTRIBUTES}>
        {(_, i) => (
          <line
            x1={profileX(i())}
            x2={profileX(i())}
            y1={0}
            y2={props.layout.height}
            stroke='currentColor'
            opacity='.25'
            vector-effect='non-scaling-stroke'
          />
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
      <g
        fill='currentColor'
        stroke='hsl(var(--background))'
        stroke-width={2}
        stroke-linejoin='round'
        style={{ 'paint-order': 'stroke' }}
      >
        <g transform={`translate(${scaleX()} 0)`}>
          <Show when={scaleX() > profileX(0)}>
            <line
              y1={0}
              y2={props.layout.height}
              stroke='currentColor'
              opacity='.5'
              stroke-width={1}
              vector-effect='non-scaling-stroke'
            />
          </Show>
          <For each={props.layout.ticks}>
            {(tick) => (
              <text
                x={LABEL_GAP_PX * props.zoom}
                y={tick.y}
                dominant-baseline='middle'
                vector-effect='non-scaling-stroke'
              >
                {tick.value >= 0 ? '+' : ''}
                {tick.value}
              </text>
            )}
          </For>
        </g>
        <For each={PROFILE_ATTRIBUTES}>
          {(label, i) => (
            <g transform={`translate(${profileX(i())} 0)`}>
              <ProfileAxisLabel
                label={label}
                isUpper={true}
                axisEnd={0}
                screenEdge={edges().top}
                zoom={props.zoom}
              />
              <ProfileAxisLabel
                label={label}
                isUpper={false}
                axisEnd={props.layout.height}
                screenEdge={edges().bottom}
                zoom={props.zoom}
              />
            </g>
          )}
        </For>
      </g>
    </g>
  );
}
