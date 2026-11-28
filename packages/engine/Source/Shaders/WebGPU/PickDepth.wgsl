@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var globeDepthTexture: texture_2d<f32>;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) f32 {
  let texel = texelAt(uv, textureDimensions(depthTexture));
  return selectPickDepth(uv, textureLoad(depthTexture, texel, 0));
}
