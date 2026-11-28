fn unpackUV(encoding: f32) -> vec2f {
  let packed = u32(encoding);
  return vec2f(f32(packed >> 12u), f32(packed & 4095u)) / 4095.0;
}

fn unpackFloat(texel: vec4f) -> f32 {
  let bytes = vec4u(round(texel * 255.0));
  let bits = bytes.x | (bytes.y << 8u) | (bytes.z << 16u) | (bytes.w << 24u);
  return bitcast<f32>(bits);
}

fn lineDistance(start: vec2f, end: vec2f, point: vec2f) -> f32 {
  let delta = end - start;
  let offset = point - start;
  return abs(delta.y * offset.x - delta.x * offset.y) / length(delta);
}

fn octDecode(encoded: vec2f) -> vec3f {
  let xy = encoded * (2.0 / 255.0) - 1.0;
  let z = 1.0 - abs(xy.x) - abs(xy.y);
  let folded = (1.0 - abs(xy.yx)) * select(vec2f(-1.0), vec2f(1.0), xy >= vec2f(0.0));
  return normalize(vec3f(select(folded, xy, z >= 0.0), z));
}

fn octDecodePacked(encoding: u32) -> vec3f {
  return octDecode(vec2f(f32(encoding >> 8u), f32(encoding & 255u)));
}

fn distanceScale(parameters: vec4f, distanceSquared: f32) -> f32 {
  let near = parameters.x * parameters.x;
  let far = parameters.z * parameters.z;
  let fraction = pow(clamp((distanceSquared - near) / max(far - near, 0.000001), 0.0, 1.0), 0.2);
  return mix(parameters.y, parameters.w, fraction);
}

fn translateRelativeToEye(high: vec3f, low: vec3f, cameraHigh: vec3f, cameraLow: vec3f) -> vec3f {
  return (high - cameraHigh) + (low - cameraLow);
}
