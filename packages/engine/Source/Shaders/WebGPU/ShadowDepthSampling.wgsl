@group(1) @binding(0) var shadowTexture: texture_depth_2d;

fn sampleShadow(positionEC: vec3f, offset: vec3f, cascade: u32, bias: f32) -> f32 {
  let projected = shadow.matrices[cascade] * vec4f(positionEC + offset, 1.0);
  let coordinates = projected.xyz / projected.w;
  if any(coordinates < vec3f(0.0)) || any(coordinates > vec3f(1.0)) {
    return 1.0;
  }
  let dimensions = vec2i(textureDimensions(shadowTexture));
  let uv = vec2f(coordinates.x, 1.0 - coordinates.y);
  let pixel = clamp(vec2i(uv * vec2f(dimensions)), vec2i(0), dimensions - 1);
  let comparison = coordinates.z - bias;
  if shadow.flags.x == 0.0 {
    return select(0.0, 1.0, comparison <= textureLoad(shadowTexture, pixel, 0));
  }
  var visibility = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let tap = clamp(pixel + vec2i(x, y), vec2i(0), dimensions - 1);
      visibility += select(0.0, 1.0, comparison <= textureLoad(shadowTexture, tap, 0));
    }
  }
  return visibility / 9.0;
}
