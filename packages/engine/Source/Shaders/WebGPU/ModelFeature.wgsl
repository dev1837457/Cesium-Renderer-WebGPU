fn getFeatureId(input: VertexOutput) -> u32 {
  MODEL_FEATURE_ID
}

fn hasFeature(feature: u32) -> bool {
  return feature < uniforms.featureOptions.x && feature != uniforms.featureOptions.y;
}

fn featureTexel(feature: u32, size: vec2u) -> vec2i {
  return vec2i(i32(feature % size.x), i32(size.y - 1u - feature / size.x));
}

fn getFeatureStyle(input: VertexOutput) -> vec4f {
  let feature = getFeatureId(input);
  let size = textureDimensions(featureStyles);
  if !hasFeature(feature) || size.x * size.y < uniforms.featureOptions.x {
    return vec4f(1.0);
  }
  return textureLoad(featureStyles, featureTexel(feature, size), 0);
}

fn getFeaturePickColor(input: VertexOutput) -> vec4f {
  let feature = getFeatureId(input);
  let size = textureDimensions(featurePickColors);
  if !hasFeature(feature) || size.x * size.y < uniforms.featureOptions.x {
    return vec4f(0.0);
  }
  return textureLoad(featurePickColors, featureTexel(feature, size), 0);
}

fn matchFeaturePass(color: vec4f) {
  let translucent = uniforms.featureOptions.z != 0u;
  let originalTranslucent = uniforms.featureOptions.w != 0u;
  if color.a <= 0.0 ||
    (!translucent && color.a < 1.0) ||
    (translucent && !originalTranslucent && color.a == 1.0) {
    discard;
  }
}
