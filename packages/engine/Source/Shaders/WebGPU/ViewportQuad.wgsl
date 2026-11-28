@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let st = vec2f(uv.x, 1.0 - uv.y);
  return MATERIAL_FUNCTION(MATERIAL_ARGUMENTS);
}
