fn insideClippingPolygon(
  coordinate: vec2f,
  edges: texture_2d<f32>,
  indices: texture_2d<f32>,
  grid: texture_2d<f32>,
) -> bool {
  // Bound interpolation errors at tile boundaries.
  let uv = clamp(coordinate, vec2f(0.0), vec2f(1.0));
  let range = vectorCellRange(uv, grid);
  let size = textureDimensions(edges, 0);
  var currentPrimitive = -1;
  var inside = false;
  for (var index = range.x; index < range.y; index++) {
    let texel = vectorTexel(index, size);
    let primitive = i32(textureLoad(indices, texel, 0).r);
    if primitive != currentPrimitive {
      if inside {
        return true;
      }
      currentPrimitive = primitive;
    }
    if vectorEdgeCrossesRay(textureLoad(edges, texel, 0), uv) {
      inside = !inside;
    }
  }
  return inside;
}
