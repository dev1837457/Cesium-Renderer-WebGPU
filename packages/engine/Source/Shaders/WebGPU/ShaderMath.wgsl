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
  if parameters.y == parameters.w {
    return parameters.y;
  }
  let near = parameters.x * parameters.x;
  let far = parameters.z * parameters.z;
  let fraction = pow(clamp((distanceSquared - near) / max(far - near, 0.000001), 0.0, 1.0), 0.2);
  return mix(parameters.y, parameters.w, fraction);
}

fn translateRelativeToEye(high: vec3f, low: vec3f, cameraHigh: vec3f, cameraLow: vec3f) -> vec3f {
  // EncodedCartesian3 stores the high parts as multiples of 65536.
  // Rounding their difference in those units prevents the compiler from
  // reassociating the expression into a subtraction of rounded world positions.
  let highDelta = round((high - cameraHigh) * (1.0 / 65536.0));
  return fma(highDelta, vec3f(65536.0), low - cameraLow);
}
