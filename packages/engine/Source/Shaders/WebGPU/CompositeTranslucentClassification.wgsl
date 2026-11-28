@group(0) @binding(0) var colorTexture: texture_2d<f32>;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let color = textureLoad(colorTexture, vec2i(position.xy), 0);
  if color.a == 0.0 {
    discard;
  }
  return vec4f(color.rgb / color.a, color.a);
}

@fragment fn pick(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let color = textureLoad(colorTexture, vec2i(position.xy), 0);
  if all(color == vec4f(0.0)) {
    discard;
  }
  return color;
}
