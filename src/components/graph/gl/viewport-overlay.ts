import { createEffect, onCleanup, type Accessor } from 'solid-js';
import {
  Color,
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
  const horizontal = new Mesh(plane, crossMaterial);
  const vertical = new Mesh(plane, crossMaterial);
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
  scene.add(frame, horizontal, vertical);
  createEffect(() => {
    const isDark = props.isDark();
    crossMaterial.color.setHex(isDark ? 0xa1a1aa : 0x52525b);
    frameMaterial.uniforms['ink']!.value.setHex(isDark ? 0xfafafa : 0x18181b);
    horizontal.visible = vertical.visible = props.showCrosshair();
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
    if (!horizontal.visible && !frame.visible) return;
    if (horizontal.visible) {
      horizontal.position.set(
        (camera.left + camera.right) / 2,
        (camera.top + camera.bottom) / 2,
        0,
      );
      vertical.position.copy(horizontal.position);
      horizontal.scale.set(32 * zoom, zoom, 1);
      vertical.scale.set(zoom, 32 * zoom, 1);
    }
    // Preserve the completed graph and list when drawing the interaction overlay.
    const shouldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = shouldAutoClear;
  };
}
