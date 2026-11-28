struct EdgeUniforms {
  color: vec4f,
  options: vec4f,
}

@group(0) @binding(0) var depthTexture: texture_depth_2d;
SELECTION_BINDINGS
@group(0) @binding(PARAMETER_BINDING) var<uniform> uniforms: EdgeUniforms;

fn depthAt(position: vec2i) -> f32 {
  let maximum = vec2i(textureDimensions(depthTexture)) - 1;
  return textureLoad(depthTexture, clamp(position, vec2i(0), maximum), 0);
}

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy);
  let step = max(1, i32(round(uniforms.options.y)));
  let weights = array<f32, 3>(3.0, 10.0, 3.0);
  var gradient = vec2f(0.0);
  SELECTION_INITIALIZE
  for (var index = 0; index < 3; index++) {
    let offset = (index - 1) * step;
    let west = pixel + vec2i(-step, offset);
    let east = pixel + vec2i(step, offset);
    let north = pixel + vec2i(offset, -step);
    let south = pixel + vec2i(offset, step);
    gradient += vec2f(depthAt(east) - depthAt(west), depthAt(south) - depthAt(north)) * weights[index];
    SELECTION_SAMPLE
  }
  let visible = length(gradient) > uniforms.options.x SELECTION_RESULT;
  return vec4f(uniforms.color.rgb, select(0.0, uniforms.color.a, visible));
}
