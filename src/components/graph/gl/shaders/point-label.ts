// Base shaders for Troika's batched text. Troika's BatchedText already decodes
// its per-member sRGB color into linear space in `troikaFloatToColor` when
// Three's ColorManagement is enabled, so the fragment shader passes `diffuse`
// straight through to tone mapping and output color-space encoding.

export const pointLabelVertexShader = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const pointLabelFragmentShader = /* glsl */ `
uniform vec3 diffuse;
uniform float opacity;

void main() {
  gl_FragColor = vec4(diffuse, opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
