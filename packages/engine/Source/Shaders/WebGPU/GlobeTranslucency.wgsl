struct TranslucencyUniforms {
  frontAlpha: vec4f,
  backAlpha: vec4f,
  rectangle: vec4f,
  manualDepthTest: vec4f,
}

@group(1) @binding(0) var<uniform> translucency: TranslucencyUniforms;
@group(1) @binding(1) var classification: texture_2d<f32>;
@group(1) @binding(2) var packedSceneDepth: texture_2d<f32>;

fn readClassification(position: vec4f) -> vec4f {
  let size = vec2i(textureDimensions(classification));
  return textureLoad(classification, clamp(vec2i(position.xy), vec2i(0), size - vec2i(1)), 0);
}

fn translucentColor(input: SurfaceVertex, frontFacing: bool) -> SurfaceFragment {
  let surface = fragmentColorOutput(input, frontFacing);
  if translucency.manualDepthTest.x != 0.0 {
    let pixel = vec2i(input.position.xy);
    let packedDepth = textureLoad(packedSceneDepth, pixel, 0);
    let depth = dot(packedDepth, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
    if depth > 0.0 && surface.depth > depth + 0.000001 {
      discard;
    }
  }
  var color = surface.color;
  if insideRectangle(input.uv.xy, translucency.rectangle) {
    let range = select(translucency.backAlpha, translucency.frontAlpha, frontFacing);
    let distance = length(input.positionEC);
    let t = clamp((distance - range.x) / max(range.z - range.x, 0.000001), 0.0, 1.0);
    color.a *= mix(range.y, range.w, t);
  }

  // The classification framebuffer already contains premultiplied color.
  let overlay = readClassification(input.position);
  let alpha = overlay.a + color.a * (1.0 - overlay.a);
  let premultiplied = overlay.rgb + color.rgb * color.a * (1.0 - overlay.a);
  return SurfaceFragment(vec4f(premultiplied / max(alpha, 0.000001), alpha), surface.depth);
}

@fragment fn translucentSurface(input: SurfaceVertex, @builtin(front_facing) frontFacing: bool) -> SurfaceFragment {
  return translucentColor(input, frontFacing);
}

@fragment fn translucentOit(input: SurfaceVertex, @builtin(front_facing) frontFacing: bool) -> TranslucencyOutput {
  let surface = translucentColor(input, frontFacing);
  return encodeTranslucency(surface.color, surface.depth, input.position.z);
}

@fragment fn pickClassification(input: SurfaceVertex, @builtin(front_facing) frontFacing: bool) -> SurfaceFragment {
  let surface = translucentColor(input, frontFacing);
  let color = readClassification(input.position);
  if all(color == vec4f(0.0)) {
    discard;
  }
  return SurfaceFragment(color, surface.depth);
}
