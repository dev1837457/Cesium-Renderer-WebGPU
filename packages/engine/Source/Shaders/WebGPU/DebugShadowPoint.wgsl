@group(0) @binding(0) var shadowTexture: texture_cube<f32>;
@group(0) @binding(1) var shadowSampler: sampler;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let grid = uv * vec2f(3.0, 2.0);
  let face = u32(grid.x);
  let local = fract(grid) * 2.0 - 1.0;
  let side = select(-1.0, 1.0, grid.y < 1.0);
  var direction = vec3f(local.x, -local.y, side);
  if face == 0u {
    direction = vec3f(side, -local.x, -local.y);
  } else if face == 1u {
    direction = vec3f(local.x, side, local.y);
  }
  let packedDepth = textureSampleLevel(shadowTexture, shadowSampler, direction, 0.0);
  let depth = dot(packedDepth, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  return vec4f(vec3f(depth), 1.0);
}
