@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var globeDepthTexture: texture_2d<f32>;

fn packDepth(depth: f32) -> vec4f {
  let encoded = fract(vec4f(1.0, 255.0, 65025.0, 16581375.0) * depth);
  return encoded - encoded.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}

fn texelAt(uv: vec2f, dimensions: vec2u) -> vec2i {
  let size = vec2i(dimensions);
  return clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let depth = textureLoad(depthTexture, texelAt(uv, textureDimensions(depthTexture)), 0);
  let globePacked = textureLoad(globeDepthTexture, texelAt(uv, textureDimensions(globeDepthTexture)), 0);
  let globeDepth = dot(globePacked, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  if (globeDepth <= 0.0 || globeDepth >= 1.0 || (depth > 0.0 && depth < globeDepth)) {
    return packDepth(depth);
  }
  return globePacked;
}
