fn modelClippingUv(positionEC: vec3f) -> vec2f {
  let transform = uniforms.clippingUvTransform;
  let geodetic = eyeToGeodeticDelta(positionEC, uniforms.geodeticEyeToEnu, uniforms.geodeticEye.xyz, uniforms.geodeticCurvature.xy);
  return transform.xy + geodetic.xy * transform.zw;
}

fn clipModelPolygon(input: VertexOutput) {
  let inside = insideClippingPolygon(input.clippingUv, polygonEdges, polygonIndices, polygonGrid);
  if inside != (uniforms.geodeticEye.w != 0.0) {
    discard;
  }
}
