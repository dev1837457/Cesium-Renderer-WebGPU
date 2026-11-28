@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;

const lumaWeights = vec3f(0.299, 0.587, 0.114);

fn sampleColor(uv: vec2f) -> vec4f {
  return textureSampleLevel(colorTexture, colorSampler, uv, 0.0);
}

fn luma(uv: vec2f) -> f32 {
  return dot(sampleColor(uv).rgb, lumaWeights);
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let inverseSize = 1.0 / vec2f(textureDimensions(colorTexture));
  let center = sampleColor(uv);
  let current = dot(center.rgb, lumaWeights);
  let nw = luma(uv + vec2f(-1.0, -1.0) * inverseSize);
  let ne = luma(uv + vec2f(1.0, -1.0) * inverseSize);
  let sw = luma(uv + vec2f(-1.0, 1.0) * inverseSize);
  let se = luma(uv + inverseSize);
  let minimum = min(current, min(min(nw, ne), min(sw, se)));
  let maximum = max(current, max(max(nw, ne), max(sw, se)));
  if (maximum - minimum < max(0.0833, maximum * 0.125)) {
    return center;
  }

  var direction = vec2f(-(nw + ne - sw - se), nw + sw - ne - se);
  let reduction = max((nw + ne + sw + se) * (0.25 * 0.125), 1.0 / 128.0);
  let inverseMinimum = 1.0 / (min(abs(direction.x), abs(direction.y)) + reduction);
  direction = clamp(direction * inverseMinimum, vec2f(-8.0), vec2f(8.0)) * inverseSize;
  let inner = 0.5 * (sampleColor(uv - direction / 6.0).rgb + sampleColor(uv + direction / 6.0).rgb);
  let outer = 0.5 * inner + 0.25 *
    (sampleColor(uv - direction * 0.5).rgb + sampleColor(uv + direction * 0.5).rgb);
  let outerLuma = dot(outer, lumaWeights);
  return vec4f(select(outer, inner, outerLuma < minimum || outerLuma > maximum), center.a);
}
