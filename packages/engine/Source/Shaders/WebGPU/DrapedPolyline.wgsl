fn drapedSegmentDistance(point: vec2f, segment: vec4f, metersPerUv: vec2f) -> f32 {
  let delta = segment.zw - segment.xy;
  let lengthSquared = dot(delta, delta);
  let offset = point - segment.xy;
  let t = clamp(dot(offset, delta) / max(lengthSquared, 1.0e-8), 0.0, 1.0);
  return length((offset - t * delta) * metersPerUv);
}

fn drapePolylines(uv: vec2f, positionEC: vec3f, base: DrapedVectorLayer) -> DrapedVectorLayer {
  let options = uniforms.vectorOptions;
  let range = vectorCellRange(uv, vectorPolylineGrid);
  let segmentSize = textureDimensions(vectorPolylineSegments, 0);
  let primitiveSize = textureDimensions(vectorWidths, 0);
  let metersPerPixel = max(0.0000001, uniforms.vectorProjection.x *
    select(1.0, -positionEC.z, uniforms.vectorProjection.y != 0.0));
  let coverageRadius = options.w;
  var nearestPrimitive = -1;
  var nearestDistance = 1.0e30;
  for (var i = range.x; i < range.y; i++) {
    let texel = vectorTexel(i, segmentSize);
    let segment = textureLoad(vectorPolylineSegments, texel, 0);
    let primitive = i32(textureLoad(vectorPolylineIndices, texel, 0).r);
    let width = textureLoad(vectorWidths, vectorTexel(primitive, primitiveSize), 0).r;
    let halfWidth = abs(width) * 0.5 * select(metersPerPixel, 1.0, width < 0.0);
    let distance = (drapedSegmentDistance(uv, segment, options.xy) - halfWidth) / metersPerPixel;
    if distance < nearestDistance {
      nearestDistance = distance;
      nearestPrimitive = primitive;
    }
    if nearestDistance <= -coverageRadius {
      break;
    }
  }
  if nearestPrimitive < 0 || nearestDistance > coverageRadius {
    return base;
  }
  let coverage = 1.0 - smoothstep(-max(0.0001, coverageRadius), max(0.0001, coverageRadius), nearestDistance);
  let tint = vectorPrimitiveColor(nearestPrimitive);
  let alpha = select(tint.a, tint.a * coverage, coverageRadius > 0.0);
  return DrapedVectorLayer(vectorOver(vec4f(tint.rgb, alpha), base.color), nearestPrimitive);
}
