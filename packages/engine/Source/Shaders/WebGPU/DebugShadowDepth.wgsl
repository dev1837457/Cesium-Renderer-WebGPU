@group(0) @binding(0) var shadowTexture: texture_depth_2d;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(shadowTexture));
  let pixel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
  let depth = textureLoad(shadowTexture, pixel, 0);
  return vec4f(vec3f(depth), 1.0);
}
