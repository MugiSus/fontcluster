// The strip bounds the cubic. Only the fragment shader defines the visible edge,
// so the number of strip cells does not set the smoothness of the stroke.
export const profileVertexShader = /* glsl */ `
  uniform float spanWidth;
  uniform float unitsPerPixel;
  uniform float lineWidth;
  uniform float glowRadius;
  attribute vec3 span; // left x, starting y, change in y
  attribute vec2 endCaps; // x: extend left cap past axis 0, y: extend right cap past last axis
  attribute vec3 curveColor;
  varying vec3 vColor;
  varying float vT;
  varying float vY;
  varying float vDelta;

  void main() {
    float capPadPx = glowRadius > 0.0 ? (1.0 + lineWidth * 0.5 + glowRadius) : 0.0;
    float capPadT = (capPadPx * unitsPerPixel) / max(spanWidth, 0.0001);
    float t = position.x;
    if (t < 0.0) {
      t = endCaps.x > 0.5 ? -capPadT : 0.0;
    } else if (t > 1.0) {
      t = endCaps.y > 0.5 ? 1.0 + capPadT : 1.0;
    }
    float clampedT = clamp(t, 0.0, 1.0);
    float maxSlope = 1.5 * abs(span.z) / spanWidth;
    // Chord error <= max second derivative / (8 * cells²).
    float error = 0.75 * abs(span.z) / (STRIP_CELLS * STRIP_CELLS);
    float pad = error + (1.0 + lineWidth * 0.5 + glowRadius) * unitsPerPixel * length(vec2(1.0, maxSlope));
    vT = t;
    vDelta = span.z;
    vY = span.z * smoothstep(0.0, 1.0, clampedT) + position.y * pad;
    vColor = curveColor;
    vec2 point = vec2(span.x + t * spanWidth, -(span.y + vY));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 0.0, 1.0);
  }
`;

export const profileFragmentShader = /* glsl */ `
  uniform float spanWidth;
  uniform float unitsPerPixel;
  uniform float lineWidth;
  uniform float glowRadius;
  varying vec3 vColor;
  varying float vT;
  varying float vY;
  varying float vDelta;

  uniform float opacity;

  void main() {
    float coverage;
    if (glowRadius > 0.0) {
      // Project onto y(t) = vDelta * (3t^2 - 2t^3), t in [0, 1], with Gauss-Newton
      // iterations. Clamping t to [0, 1] yields circular round caps at outer axes
      // and avoids first-order bow-tie pinching on steep S-curves.
      float px = vT * spanWidth;
      float py = vY;
      float t = clamp(vT, 0.0, 1.0);
      for (int i = 0; i < 3; i++) {
        float y = vDelta * t * t * (3.0 - 2.0 * t);
        float dy = 6.0 * vDelta * t * (1.0 - t);
        float f = spanWidth * (t * spanWidth - px) + dy * (y - py);
        float denom = spanWidth * spanWidth + dy * dy;
        t = clamp(t - f / max(denom, 0.0001), 0.0, 1.0);
      }
      float cy = vDelta * t * t * (3.0 - 2.0 * t);
      float distancePx = length(vec2(px - t * spanWidth, py - cy)) / unitsPerPixel;
      float halo = 1.0 - smoothstep(0.0, glowRadius, max(0.0, distancePx - 0.5 * lineWidth));
      coverage = 0.16 * halo * halo;
    } else {
      float offset = vY - vDelta * smoothstep(0.0, 1.0, vT);
      float slope = 6.0 * vDelta * vT * (1.0 - vT) / spanWidth;
      float normalLength = length(vec2(1.0, slope));
      float aa = max(fwidth(offset), 0.000001);
      coverage = clamp(0.5 + (0.5 * lineWidth * unitsPerPixel * normalLength - abs(offset)) / aa, 0.0, 1.0);
    }
    if (coverage == 0.0) discard;
    gl_FragColor = vec4(vColor, opacity * coverage);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
