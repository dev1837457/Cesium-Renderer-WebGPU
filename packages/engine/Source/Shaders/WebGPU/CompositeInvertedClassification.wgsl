struct Parameters {
  tint: vec4f,
  drawUnclassified: vec4f,
}

struct CompositeFragment {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var maskTexture: texture_2d<f32>;
@group(0) @binding(2) var depthTexture: texture_depth_2d;
@group(0) @binding(3) var<uniform> parameters: Parameters;

fn composite(position: vec4f) -> CompositeFragment {
  let pixel = vec2i(position.xy);
  var color = textureLoad(colorTexture, pixel, 0);
  let unclassified = any(textureLoad(maskTexture, pixel, 0) != vec4f(0.0));
  if color.a == 0.0 || unclassified != (parameters.drawUnclassified.x != 0.0) {
    discard;
  }
  if unclassified {
    color *= parameters.tint;
  }
  return CompositeFragment(color, textureLoad(depthTexture, pixel, 0));
}

@fragment fn main(@builtin(position) position: vec4f) -> CompositeFragment {
  return composite(position);
}

@fragment fn oit(@builtin(position) position: vec4f) -> TranslucencyOutput {
  let output = composite(position);
  return encodeTranslucency(output.color, output.depth, output.depth);
}
