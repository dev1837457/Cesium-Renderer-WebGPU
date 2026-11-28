fn featureTexel(id: u32, size: vec2u) -> vec2i {
  return vec2i(i32(id % size.x), i32(size.y - 1u - id / size.x));
}

fn vectorFeatureColor(id: u32, count: u32, styles: texture_2d<f32>) -> vec4f {
  let size = textureDimensions(styles);
  if id >= count || size.x * size.y < count {
    return vec4f(1.0);
  }
  return textureLoad(styles, featureTexel(id, size), 0);
}

fn vectorFeaturePickColor(id: u32, count: u32, pickColors: texture_2d<f32>) -> vec4f {
  let size = textureDimensions(pickColors);
  if id >= count || size.x * size.y < count {
    discard;
  }
  let color = textureLoad(pickColors, featureTexel(id, size), 0);
  if all(color == vec4f(0.0)) {
    discard;
  }
  return color;
}
