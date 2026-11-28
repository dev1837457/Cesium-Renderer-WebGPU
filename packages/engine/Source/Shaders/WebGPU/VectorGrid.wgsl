// Packed vector textures keep their first logical row at the bottom.
fn vectorTexel(index: i32, size: vec2u) -> vec2i {
  let width = i32(size.x);
  return vec2i(index % width, i32(size.y) - 1 - index / width);
}

fn vectorCellRange(uv: vec2f, grid: texture_2d<f32>) -> vec2i {
  let size = textureDimensions(grid, 0);
  if size.x * size.y < 3u {
    return vec2i(0);
  }
  let width = i32(textureLoad(grid, vectorTexel(0, size), 0).r);
  let height = i32(textureLoad(grid, vectorTexel(1, size), 0).r);
  let dimensions = vec2i(width, height);
  if any(dimensions <= vec2i(0)) {
    return vec2i(0);
  }
  let cell = clamp(vec2i(uv * vec2f(dimensions)), vec2i(0), dimensions - 1);
  let index = cell.x + cell.y * width;
  let end = i32(textureLoad(grid, vectorTexel(index + 2, size), 0).r);
  let start = select(0, i32(textureLoad(grid, vectorTexel(index + 1, size), 0).r), index != 0);
  return vec2i(start, end);
}

fn vectorEdgeCrossesRay(edge: vec4f, point: vec2f) -> bool {
  if (edge.y > point.y) == (edge.w > point.y) {
    return false;
  }
  let fraction = (point.y - edge.y) / (edge.w - edge.y);
  return point.x < mix(edge.x, edge.z, fraction);
}
