import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  type OrthographicCamera,
  type WebGLRenderer,
} from 'three';
import type { GraphVisibleBounds } from '@/components/graph/types';

const CROSSHAIR_CENTER_SIZE_PX = 24;
const CROSSHAIR_FRAME_SIZE_PX = 64;
const CROSSHAIR_CORNER_LENGTH_PX = 12;
const CROSSHAIR_STROKE_PX = 1;

function createCrosshairGroup(
  plane: PlaneGeometry,
  material: MeshBasicMaterial,
): Group {
  const group = new Group();
  const addBar = (x: number, y: number, width: number, height: number) => {
    const bar = new Mesh(plane, material);
    bar.position.set(x, y, 0);
    bar.scale.set(width, height, 1);
    group.add(bar);
  };

  addBar(0, 0, CROSSHAIR_CENTER_SIZE_PX, CROSSHAIR_STROKE_PX);
  addBar(0, 0, CROSSHAIR_STROKE_PX, CROSSHAIR_CENTER_SIZE_PX);

  const halfFrame = CROSSHAIR_FRAME_SIZE_PX / 2;
  const edgeOffset = halfFrame - CROSSHAIR_STROKE_PX / 2;
  const legCenter = halfFrame - CROSSHAIR_CORNER_LENGTH_PX / 2;
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      addBar(
        sx * legCenter,
        sy * edgeOffset,
        CROSSHAIR_CORNER_LENGTH_PX,
        CROSSHAIR_STROKE_PX,
      );
      addBar(
        sx * edgeOffset,
        sy * legCenter,
        CROSSHAIR_STROKE_PX,
        CROSSHAIR_CORNER_LENGTH_PX,
      );
    }
  }

  return group;
}

export function createViewportOverlay(props: {
  zoomBounds: Accessor<GraphVisibleBounds | null>;
  showCrosshair: Accessor<boolean>;
  isDark: Accessor<boolean>;
  zoom: Accessor<number>;
  requestRender: () => void;
}) {
  const scene = new Scene();
  const plane = new PlaneGeometry();
  const crossMaterial = new MeshBasicMaterial({
    depthTest: false,
    depthWrite: false,
  });
  const crosshair = createCrosshairGroup(plane, crossMaterial);
  const frameMaterial = new ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { extent: { value: new Vector2() }, ink: { value: new Color() } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec2 extent;
      uniform vec3 ink;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * extent;
        vec2 edge = min(p, extent - p);
        float along = edge.x < edge.y ? p.y : p.x;
        float distanceToEdge = min(edge.x, edge.y);
        float border = 1.0 - smoothstep(0.5, 1.5, distanceToEdge);
        float dash = 1.0 - smoothstep(5.5, 6.5, mod(along, 11.0));
        gl_FragColor = vec4(ink, mix(0.05, 1.0, border * dash));
        #include <colorspace_fragment>
      }
    `,
  });
  const frame = new Mesh(plane, frameMaterial);
  scene.add(frame, crosshair);
  createEffect(() => {
    const isDark = props.isDark();
    crossMaterial.color.setHex(isDark ? 0xa1a1aa : 0x52525b);
    frameMaterial.uniforms['ink']!.value.setHex(isDark ? 0xfafafa : 0x18181b);
    crosshair.visible = props.showCrosshair();
    const bounds = props.zoomBounds();
    frame.visible = !!bounds;
    if (bounds) {
      const w = bounds.maxX - bounds.minX;
      const h = bounds.maxY - bounds.minY;
      frame.position.set(bounds.minX + w / 2, -(bounds.minY + h / 2), 0);
      frame.scale.set(w, h, 1);
      frameMaterial.uniforms['extent']!.value.set(w, h).divideScalar(
        props.zoom(),
      );
    }
    props.requestRender();
  });
  onCleanup(() => {
    plane.dispose();
    crossMaterial.dispose();
    frameMaterial.dispose();
  });
  return (
    renderer: WebGLRenderer,
    camera: OrthographicCamera,
    zoom: number,
  ) => {
    if (!crosshair.visible && !frame.visible) return;
    if (crosshair.visible) {
      crosshair.position.set(
        (camera.left + camera.right) / 2,
        (camera.top + camera.bottom) / 2,
        0,
      );
      crosshair.scale.set(zoom, zoom, 1);
    }
    // Preserve the completed graph and list when drawing the interaction overlay.
    const shouldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = shouldAutoClear;
  };
}
