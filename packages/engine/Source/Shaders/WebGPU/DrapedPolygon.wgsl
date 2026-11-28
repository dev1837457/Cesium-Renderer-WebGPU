fn compositePolygon(layer: DrapedVectorLayer, primitive: i32, inside: bool) -> DrapedVectorLayer {
  if !inside || primitive < 0 {
    return layer;
  }
  return DrapedVectorLayer(vectorOver(vectorPrimitiveColor(primitive), layer.color), primitive);
}

fn drapePolygons(uv: vec2f, base: DrapedVectorLayer) -> DrapedVectorLayer {
  let range = vectorCellRange(uv, vectorPolygonGrid);
  let size = textureDimensions(vectorPolygonEdges, 0);
  var layer = base;
  var currentPrimitive = -1;
  var inside = false;
  for (var index = range.x; index < range.y; index++) {
    let texel = vectorTexel(index, size);
    let primitive = i32(textureLoad(vectorPolygonIndices, texel, 0).r);
    if primitive != currentPrimitive {
      layer = compositePolygon(layer, currentPrimitive, inside);
      currentPrimitive = primitive;
      inside = false;
    }
    if vectorEdgeCrossesRay(textureLoad(vectorPolygonEdges, texel, 0), uv) {
      inside = !inside;
    }
  }
  return compositePolygon(layer, currentPrimitive, inside);
}
