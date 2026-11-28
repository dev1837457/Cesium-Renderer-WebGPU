fn packDepth(depth: f32) -> vec4f {
  let encoded = fract(vec4f(1.0, 255.0, 65025.0, 16581375.0) * depth);
  return encoded - encoded.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
