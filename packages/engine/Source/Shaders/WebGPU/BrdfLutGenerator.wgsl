const pi = 3.141592653589793;

fn hammersley(index: u32, count: u32) -> vec2f {
  return vec2f(f32(index) / f32(count), f32(reverseBits(index)) * 2.3283064365386963e-10);
}

fn sampleGgx(xi: vec2f, alpha: f32) -> vec3f {
  let theta = 2.0 * pi * xi.x;
  let cosPhi = sqrt((1.0 - xi.y) / (1.0 + (alpha * alpha - 1.0) * xi.y));
  let sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi));
  return vec3f(sinPhi * sin(theta), -sinPhi * cos(theta), cosPhi);
}

fn smithVisibility(alpha: f32, normalLight: f32, normalView: f32) -> f32 {
  let alphaSquared = alpha * alpha;
  let ggxView = normalLight * sqrt(normalView * normalView * (1.0 - alphaSquared) + alphaSquared);
  let ggxLight = normalView * sqrt(normalLight * normalLight * (1.0 - alphaSquared) + alphaSquared);
  let ggx = ggxView + ggxLight;
  return 0.5 / max(ggx, 1.0e-10);
}

fn integrateBrdf(roughness: f32, normalView: f32) -> vec2f {
  let view = vec3f(sqrt(1.0 - normalView * normalView), 0.0, normalView);
  var integral = vec2f(0.0);
  let count = 1024u;
  let alpha = roughness * roughness;
  for (var index = 0u; index < count; index++) {
    let half = sampleGgx(hammersley(index, count), alpha);
    let light = 2.0 * dot(view, half) * half - view;
    let normalLight = clamp(light.z, 0.0, 1.0);
    if (normalLight > 0.0) {
      let normalHalf = clamp(half.z, 0.0, 1.0);
      let viewHalf = clamp(dot(view, half), 0.0, 1.0);
      let visibility = smithVisibility(alpha, normalLight, normalView);
      let weight = 4.0 * visibility * viewHalf * normalLight / max(normalHalf, 1.0e-10);
      let fresnel = pow(1.0 - viewHalf, 5.0);
      integral += vec2f(1.0 - fresnel, fresnel) * weight;
    }
  }
  return integral / f32(count);
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return vec4f(integrateBrdf(1.0 - uv.y, uv.x), 0.0, 1.0);
}
