struct DrapedVectorLayer {
  color: vec4f,
  primitive: i32,
}

fn vectorOver(color: vec4f, base: vec4f) -> vec4f {
  let remainder = base.a * (1.0 - color.a);
  let alpha = color.a + remainder;
  return vec4f((color.rgb * color.a + base.rgb * remainder) / max(alpha, 0.000001), alpha);
}

fn vectorPrimitiveColor(index: i32) -> vec4f {
  return textureLoad(vectorColors, vectorTexel(index, textureDimensions(vectorColors, 0)), 0);
}

fn drapeVectorLayer(uv: vec2f, positionEC: vec3f, base: vec4f) -> DrapedVectorLayer {
  var layer = DrapedVectorLayer(base, -1);
  DRAPED_POLYGONS
  DRAPED_POLYLINES
  return layer;
}

fn drapedVectorPickColor(layer: DrapedVectorLayer, base: vec4f) -> vec4f {
  if layer.primitive < 0 {
    return base;
  }
  let size = textureDimensions(vectorPickColors, 0);
  return textureLoad(vectorPickColors, vectorTexel(layer.primitive, size), 0);
}
