@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var globeDepthTexture: texture_2d<f32>;

fn texelAt(uv: vec2f, dimensions: vec2u) -> vec2i {
  let size = vec2i(dimensions);
  return clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
}

fn selectPickDepth(uv: vec2f, depth: f32) -> f32 {
  let globePacked = textureLoad(globeDepthTexture, texelAt(uv, textureDimensions(globeDepthTexture)), 0);
  let globeDepth = dot(globePacked, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  if (globeDepth <= 0.0 || globeDepth >= 1.0 || (depth > 0.0 && depth < globeDepth)) {
    return depth;
  }
  return globeDepth;
}


@fragment fn main(@location(0) uv: vec2f) -> @location(0) f32 {
  let texel = texelAt(uv, textureDimensions(depthTexture));
  return selectPickDepth(uv, textureLoad(depthTexture, texel, 0));
}
