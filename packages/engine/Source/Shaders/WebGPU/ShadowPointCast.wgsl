@group(1) @binding(0) var<uniform> lightRadius: vec4f;

fn encodePointShadow(positionEC: vec3f) -> vec4f {
  let depth = length(positionEC) / lightRadius.x;
  if depth >= 1.0 {
    discard;
  }
  let encoded = fract(depth * vec4f(1.0, 255.0, 65025.0, 16581375.0));
  return encoded - encoded.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
