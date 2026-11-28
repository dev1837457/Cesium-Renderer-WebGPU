@group(0) @binding(0) var depthTexture: texture_depth_2d;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(depthTexture));
  let texel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
  return packDepth(textureLoad(depthTexture, texel, 0));
}
