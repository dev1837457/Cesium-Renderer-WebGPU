fn oceanWaves(normal: vec3f, distance: f32, intensity: f32) -> vec3f {
  let blend = uniforms.geometry.z * smoothstep(0.9, 0.95, normal.z);
  let uv = mix(oceanTextureCoordinates(normal), oceanTextureCoordinates(normal.zyx), blend);
  let time = uniforms.oceanOptions.y;
  let high = sampleWaterNormal(oceanNormalMap, oceanNormalSampler, uv * 125000.0, time * 0.008);
  let low = sampleWaterNormal(oceanNormalMap, oceanNormalSampler, uv * 825000.0, time * 0.004);
  let highFade = clamp(distance / 60000.0, 0.0, 1.0);
  let lowFade = 1.0 - clamp((distance - 20000.0) / 40000.0, 0.0, 1.0);
  let waves = high * highFade + low * lowFade;
  let faded = vec3f(waves.xy * intensity, waves.z);
  return normalize(select(vec3f(0.0, 0.0, 1.0), faded, dot(faded, faded) > 0.0000001));
}
