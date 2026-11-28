@group(0) @binding(0) var depthTexture: texture_depth_2d;

fn packDepth(depth: f32) -> vec4f {
  let encoded = fract(vec4f(1.0, 255.0, 65025.0, 16581375.0) * depth);
  return encoded - encoded.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(depthTexture));
  let texel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
  return packDepth(textureLoad(depthTexture, texel, 0));
}
