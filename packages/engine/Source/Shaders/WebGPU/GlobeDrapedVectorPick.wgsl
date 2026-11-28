@fragment fn pickDrapedVector(input: SurfaceVertex) -> SurfaceFragment {
  clipGlobePolygon(input.uv.xy);
  _ = clippingDistance(input.positionEC);
  if uniforms.imagery.y != 0.0 && !insideRectangle(input.uv.xy, uniforms.tileLimit) {
    discard;
  }
  let layer = drapeVectorLayer(input.uv.xy, input.positionEC, vec4f(0.0));
  let color = drapedVectorPickColor(layer, vec4f(0.0));
  if all(color == vec4f(0.0)) {
    discard;
  }
  return SurfaceFragment(color, surfaceDepth(input));
}
