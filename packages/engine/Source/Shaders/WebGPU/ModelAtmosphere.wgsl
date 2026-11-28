fn applyModelFog(positionEC: vec3f, color: vec3f) -> vec3f {
  let fog = uniforms.fog;
  if fog.x == 0.0 {
    return color;
  }

  let world = (uniforms.inverseView * vec4f(positionEC, 1.0)).xyz;
  let camera = uniforms.inverseView[3].xyz;
  let ray = world - camera;
  let rayLength = length(ray);
  let direction = ray / max(rayLength, 0.0001);
  let dynamicLighting = uniforms.atmosphereLighting.w != 0.0;
  let light = normalize(select(world, uniforms.atmosphereLighting.xyz, dynamicLighting));
  var scattering = integrateAtmosphere(
    camera, direction, rayLength, light, length(world),
    uniforms.atmosphereRayleigh, uniforms.atmosphereMie,
  );
  if any(uniforms.atmosphereShift.xyz != vec3f(0.0)) {
    scattering.rayleigh = shiftColor(scattering.rayleigh, uniforms.atmosphereShift.xyz);
    scattering.mie = shiftColor(scattering.mie, uniforms.atmosphereShift.xyz);
  }

  var fogColor = atmosphereColor(
    scattering, dot(direction, light),
    uniforms.atmosphereSettings.x, uniforms.atmosphereShift.w,
  );
  if dynamicLighting {
    fogColor *= clamp(dot(normalize(camera), light), fog.w, 1.0);
  }
  if uniforms.renderOptions.z == 0.0 {
    fogColor = pow(toneMap(fogColor), vec3f(1.0 / uniforms.renderOptions.y));
  }
  let distance = length(positionEC) * fog.y;
  let modifier = fog.z;
  let amount = 1.0 - exp(-(modifier * distance + modifier) * distance * (1.0 + modifier));
  return mix(color, fogColor, amount);
}
