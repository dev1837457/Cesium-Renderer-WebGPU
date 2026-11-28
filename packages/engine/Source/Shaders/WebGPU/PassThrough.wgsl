@group(0) @binding(0) var colorTexture: texture_2d<f32>;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(colorTexture));
  let texel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
  return textureLoad(colorTexture, texel, 0);
}
