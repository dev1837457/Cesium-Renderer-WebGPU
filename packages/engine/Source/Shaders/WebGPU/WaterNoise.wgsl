fn sampleWrappedWaterNormal(normalMap: texture_2d<f32>, normalSampler: sampler, coordinate: vec2f) -> vec3f {
  let uv = fract(coordinate);
  let dx = dpdx(coordinate) * vec2f(1.0, -1.0);
  let dy = dpdy(coordinate) * vec2f(1.0, -1.0);
  return textureSampleGrad(normalMap, normalSampler, vec2f(uv.x, 1.0 - uv.y), dx, dy).rgb;
}

fn sampleWaterNormal(normalMap: texture_2d<f32>, normalSampler: sampler, uv: vec2f, time: f32) -> vec3f {
  let uv0 = uv / 103.0 + time * vec2f(1.0 / 17.0, 0.0);
  let uv1 = uv / 107.0 + time * vec2f(-1.0 / 29.0, 0.0) + 0.23;
  let uv2 = uv / vec2f(897.0, 983.0) + time * vec2f(1.0 / 101.0, 1.0 / 59.0) + 0.51;
  let uv3 = uv / vec2f(991.0, 877.0) + time * vec2f(-1.0 / 109.0, -1.0 / 57.0) + 0.71;
  let noise = (
    sampleWrappedWaterNormal(normalMap, normalSampler, uv0) + sampleWrappedWaterNormal(normalMap, normalSampler, uv1) +
    sampleWrappedWaterNormal(normalMap, normalSampler, uv2) + sampleWrappedWaterNormal(normalMap, normalSampler, uv3)
  ) * 0.5 - 1.0;
  return vec3f(noise.xy, noise.z * 0.5);
}
