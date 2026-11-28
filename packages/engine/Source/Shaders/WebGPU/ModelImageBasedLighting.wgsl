fn evaluateSphericalHarmonics(direction: vec3f) -> vec3f {
  let x = direction.x;
  let y = direction.y;
  let z = direction.z;
  let coefficients = uniforms.iblCoefficients;
  return max(
    vec3f(0.0),
    coefficients[0].rgb +
    coefficients[1].rgb * y +
    coefficients[2].rgb * z +
    coefficients[3].rgb * x +
    coefficients[4].rgb * y * x +
    coefficients[5].rgb * y * z +
    coefficients[6].rgb * (3.0 * z * z - 1.0) +
    coefficients[7].rgb * z * x +
    coefficients[8].rgb * (x * x - y * y),
  );
}

// Fdez-Aguera's single and multiple scattering terms for environment lighting.
fn evaluateImageBasedLighting(
  normal: vec3f,
  view: vec3f,
  f0: vec3f,
  roughness: f32,
  diffuseColor: vec3f,
  specularWeight: f32,
) -> vec3f {
  let factor = uniforms.iblFactors;
  if all(factor.xy == vec2f(0.0)) {
    return vec3f(0.0);
  }
  let noView = clamp(dot(normal, view), 0.0, 1.0);
  let f90 = max(vec3f(1.0 - roughness), f0);
  let fresnel = f0 + (f90 - f0) * pow(1.0 - noView, 5.0);
  let brdf = textureSampleLevel(brdfLut, brdfSampler, vec2f(noView, 1.0 - roughness), 0.0).rg;
  let singleScatter = specularWeight * (fresnel * brdf.x + brdf.y);
  let averageFresnel = f0 + (1.0 - f0) / 21.0;
  let remainingEnergy = specularWeight * max(0.0, 1.0 - brdf.x - brdf.y);
  let reflectedEnergy = remainingEnergy * averageFresnel;
  let multipleScatter = singleScatter * reflectedEnergy / max(vec3f(0.0001), 1.0 - reflectedEnergy);
  let dielectricScatter = (1.0 - singleScatter - multipleScatter) * diffuseColor;
  let normalDirection = normalize((uniforms.iblReference * vec4f(normal, 0.0)).xyz);
  let irradiance = evaluateSphericalHarmonics(normalDirection);
  let diffuse = irradiance * (multipleScatter + dielectricScatter) * factor.x;
  var specular = vec3f(0.0);
  if factor.y > 0.0 && factor.w > 0.0 {
    let reflected = reflect(-view, normal);
    let direction = normalize((uniforms.iblReference * vec4f(reflected, 0.0)).xyz);
    let radiance = textureSampleLevel(environmentMap, environmentSampler, direction, roughness * factor.z).rgb;
    specular = radiance * singleScatter * factor.y;
  }
  return diffuse + specular;
}
