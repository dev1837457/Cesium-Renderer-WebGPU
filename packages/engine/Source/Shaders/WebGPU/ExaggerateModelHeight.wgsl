fn exaggerateModelHeight(
  positionEC: vec3f, eyeToEnu: mat4x4f, curvature: vec2f,
  eyeHeight: f32, exaggeration: vec2f,
) -> vec3f {
  let enu = (eyeToEnu * vec4f(positionEC, 0.0)).xyz;
  let eyeNormal = vec3f(eyeToEnu[0].z, eyeToEnu[1].z, eyeToEnu[2].z);
  let horizontal = dot(enu.xy, enu.xy);
  if (min(curvature.x, curvature.y) <= 0.0) {
    return positionEC;
  }
  let azimuthalCurvature = select(curvature.x, dot(enu.xy * enu.xy, curvature) / horizontal, horizontal > 0.0);
  let eyeToCenter = 1.0 / azimuthalCurvature + eyeHeight;
  let centerToVertex = eyeToCenter * eyeNormal + positionEC;
  if (dot(centerToVertex, centerToVertex) == 0.0) {
    return positionEC;
  }
  let vertexNormal = normalize(centerToVertex);
  let sinTheta = sqrt(horizontal) / (eyeToCenter + enu.z);
  let versine = select(1.0 - dot(eyeNormal, vertexNormal), 0.5 * sinTheta * sinTheta, sinTheta >= 0.0 && sinTheta <= 0.05);
  let height = eyeHeight + dot(positionEC, vertexNormal) - eyeToCenter * versine;
  let stretch = exaggeration.x;
  let reference = exaggeration.y;
  return positionEC + vertexNormal * (height - reference) * (stretch - 1.0);
}
