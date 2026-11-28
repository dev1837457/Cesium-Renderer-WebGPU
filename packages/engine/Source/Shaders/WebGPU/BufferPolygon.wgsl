struct PolygonVertex {
  POSITION_ATTRIBUTES
  @location(PICK_LOCATION) pickColor: vec4f,
  @location(COLOR_LOCATION) showColorAlpha: vec3f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) color: vec4f,
  @location(1) @interpolate(flat) pickColor: vec4f,
  @location(2) logDepth: f32,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@vertex fn vertex(input: PolygonVertex) -> VertexOutput {
  let position = POLYGON_POSITION;
  var clip = uniforms.projection * uniforms.modelView * vec4f(position, 1.0);
  let logDepth = clip.w - uniforms.depth.x + 1.0;
  if uniforms.depth.w != 0.0 {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  let color = vec4f(unpackRgb(input.showColorAlpha.y), input.showColorAlpha.z);
  if input.showColorAlpha.x == 0.0 {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return VertexOutput(clip, color, input.pickColor, logDepth);
}

fn fragmentColor(input: VertexOutput) -> vec4f {
  if input.color.a < 0.005 {
    discard;
  }
  return vec4f(pow(input.color.rgb, vec3f(uniforms.styleOptions.w)), input.color.a);
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(fragmentColor(input), bufferPrimitiveDepth(input.position, input.logDepth));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  fragmentColor(input);
  return FragmentOutput(input.pickColor, bufferPrimitiveDepth(input.position, input.logDepth));
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
  return encodeTranslucency(fragmentColor(input), bufferPrimitiveDepth(input.position, input.logDepth), input.position.z);
}
