struct ImageryLayer {
  translationAndScale: vec4f,
  rectangle: vec4f,
  color: vec4f,
  options: vec4f,
  cutout: vec4f,
  colorToAlpha: vec4f,
  dayNightAlpha: vec4f,
}

fn insideRectangle(uv: vec2f, rectangle: vec4f) -> bool {
  return all(uv >= rectangle.xy) && all(uv <= rectangle.zw);
}

fn applyHue(color: vec3f, amount: f32) -> vec3f {
  let toYiq = mat3x3f(
    vec3f(0.299, 0.587, 0.114),
    vec3f(0.595716, -0.274453, -0.321263),
    vec3f(0.211456, -0.522591, 0.311135),
  );
  let toRgb = mat3x3f(
    vec3f(1.0, 0.9563, 0.6210),
    vec3f(1.0, -0.2721, -0.6474),
    vec3f(1.0, -1.107, 1.7046),
  );
  let yiq = toYiq * color;
  let cosine = cos(amount);
  let sine = sin(amount);
  return toRgb * vec3f(yiq.x, yiq.y * cosine - yiq.z * sine, yiq.y * sine + yiq.z * cosine);
}

fn compositeImagery(previous: vec4f, color: vec3f, sourceAlpha: f32) -> vec4f {
  if sourceAlpha >= 1.0 {
    return vec4f(color, 1.0);
  }
  let outAlpha = mix(previous.a, 1.0, sourceAlpha);
  if outAlpha <= 0.0 {
    return vec4f(0.0);
  }
  let outColor = mix(previous.rgb * previous.a, color, sourceAlpha) / outAlpha;
  return vec4f(outColor, outAlpha);
}

fn sampleUnadjustedImageryLayer(
  previous: vec4f, image: texture_2d<f32>, imageSampler: sampler,
  layer: ImageryLayer, texCoords: vec3f, dayNightAlpha: f32,
) -> vec4f {
  let uv = vec2f(texCoords.x, select(texCoords.y, texCoords.z, layer.options.x != 0.0));
  let imageUV = uv * layer.translationAndScale.zw + layer.translationAndScale.xy;
  let texel = textureSample(image, imageSampler, vec2f(imageUV.x, 1.0 - imageUV.y));
  if !insideRectangle(uv, layer.rectangle) {
    return previous;
  }
  var color = texel.rgb;
  if layer.options.z != 1.0 {
    color = pow(max(color, vec3f(0.0)), vec3f(layer.options.z));
  }
  return compositeImagery(previous, color, texel.a * layer.color.x * dayNightAlpha);
}

fn sampleImageryLayer(
  previous: vec4f, image: texture_2d<f32>, imageSampler: sampler,
  layer: ImageryLayer, texCoords: vec3f, fragmentX: f32, splitPosition: f32, dayNightAlpha: f32,
) -> vec4f {
  let uv = vec2f(texCoords.x, select(texCoords.y, texCoords.z, layer.options.x != 0.0));
  let imageUV = uv * layer.translationAndScale.zw + layer.translationAndScale.xy;
  let texel = textureSample(image, imageSampler, vec2f(imageUV.x, 1.0 - imageUV.y));
  let cutout = layer.cutout;
  let hasCutout = all(cutout.zw > cutout.xy);
  let split = layer.options.w;
  let splitOut = (split < 0.0 && fragmentX > splitPosition) || (split > 0.0 && fragmentX < splitPosition);
  let colorDiff = abs(texel.rgb - layer.colorToAlpha.xyz);
  let transparent = max(max(colorDiff.r, colorDiff.g), colorDiff.b) < layer.colorToAlpha.w;
  if (transparent || splitOut || !insideRectangle(uv, layer.rectangle) ||
      (hasCutout && insideRectangle(texCoords.xy, cutout))) {
    return previous;
  }

  var color = pow(max(texel.rgb, vec3f(0.0)), vec3f(layer.options.z));
  color = mix(vec3f(0.5), color * layer.color.y, layer.color.z);
  if layer.options.y != 0.0 {
    color = applyHue(color, layer.options.y);
  }
  let intensity = dot(color, vec3f(0.2125, 0.7154, 0.0721));
  color = mix(vec3f(intensity), color, layer.color.w);

  return compositeImagery(previous, color, texel.a * layer.color.x * dayNightAlpha);
}
