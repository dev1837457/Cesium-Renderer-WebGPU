@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var<uniform> tint: vec4f;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return textureLoad(colorTexture, vec2i(position.xy), 0) * tint;
}
