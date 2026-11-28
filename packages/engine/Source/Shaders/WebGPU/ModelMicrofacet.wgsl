fn microfacetStrength(normal: vec3f, light: vec3f, view: vec3f, halfVector: vec3f, roughness: f32) -> f32 {
  let noLight = max(dot(normal, light), 0.0);
  let noView = max(dot(normal, view), 0.001);
  let noHalf = max(dot(normal, halfVector), 0.0);
  let alpha = roughness * roughness;
  let alphaSquared = alpha * alpha;
  let denominator = noHalf * noHalf * (alphaSquared - 1.0) + 1.0;
  let distribution = alphaSquared / (3.14159265 * denominator * denominator);
  let visibility = 0.5 / max(
    noLight * sqrt(noView * noView * (1.0 - alphaSquared) + alphaSquared) +
    noView * sqrt(noLight * noLight * (1.0 - alphaSquared) + alphaSquared),
    0.001,
  );
  return distribution * visibility;
}

fn anisotropicStrength(
  normal: vec3f, tangent: vec3f, light: vec3f, view: vec3f, halfway: vec3f,
  roughness: f32, anisotropy: f32,
) -> f32 {
  let bitangent = normalize(cross(normal, tangent));
  let frame = transpose(mat3x3f(tangent, bitangent, normal));
  let localLight = frame * light;
  let localView = frame * view;
  let localHalfway = frame * halfway;
  let alpha = roughness * roughness;
  let tangentRoughness = mix(alpha, 1.0, anisotropy * anisotropy);
  let roughnessScale = vec3f(tangentRoughness, alpha, 1.0);
  let visibility = 0.5 / max(
    max(localLight.z, 0.0) * length(roughnessScale * localView) +
    max(localView.z, 0.0) * length(roughnessScale * localLight),
    0.001,
  );
  let product = alpha * tangentRoughness;
  let scaled = localHalfway * vec3f(alpha, tangentRoughness, product);
  let weight = product / max(dot(scaled, scaled), 0.000000000001);
  let distribution = product * weight * weight / 3.14159265;
  return visibility * distribution;
}
