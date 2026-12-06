// The strip bounds the cubic. Only the fragment shader defines the visible edge,
// so the number of strip cells does not set the smoothness of the stroke.
export const profileVertexShader = /* glsl */ `
  uniform float spanWidth;
  uniform float unitsPerPixel;
  uniform float lineWidth;
  attribute vec3 span; // left x, starting y, change in y
  attribute vec3 curveColor;
  varying vec3 vColor;
  varying float vT;
  varying float vY;
  varying float vDelta;

  void main() {
    float t = position.x;
    float maxSlope = 1.5 * abs(span.z) / spanWidth;
    // Chord error <= max second derivative / (8 * cells²).
    float error = 0.75 * abs(span.z) / (STRIP_CELLS * STRIP_CELLS);
    float pad = error + (1.0 + lineWidth * 0.5) * unitsPerPixel * length(vec2(1.0, maxSlope));
    vT = t;
    vDelta = span.z;
    vY = span.z * smoothstep(0.0, 1.0, t) + position.y * pad;
    vColor = curveColor;
    vec2 point = vec2(span.x + t * spanWidth, -(span.y + vY));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 0.0, 1.0);
  }
`;

export const profileFragmentShader = /* glsl */ `
  uniform float spanWidth;
  uniform float unitsPerPixel;
  uniform float lineWidth;
  varying vec3 vColor;
  varying float vT;
  varying float vY;
  varying float vDelta;

  uniform float opacity;

  void main() {
    float offset = vY - vDelta * smoothstep(0.0, 1.0, vT);
    float slope = 6.0 * vDelta * vT * (1.0 - vT) / spanWidth;
    float normalLength = length(vec2(1.0, slope));
    float aa = max(fwidth(offset), 0.000001);
    float coverage = clamp(0.5 + (0.5 * lineWidth * unitsPerPixel * normalLength - abs(offset)) / aa, 0.0, 1.0);
    if (coverage == 0.0) discard;
    gl_FragColor = vec4(vColor, opacity * coverage);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
