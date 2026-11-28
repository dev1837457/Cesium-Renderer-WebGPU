struct BufferPoint {
  POSITION_ATTRIBUTES
  @location(PICK_LOCATION) pickColor: vec4f,
  @location(COLOR_LOCATION) showSizeColorAlpha: vec4f,
  @location(OUTLINE_LOCATION) outlineWidthColorAlpha: vec3f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) offset: vec2f,
  @location(1) @interpolate(flat) color: vec4f,
  @location(2) @interpolate(flat) outlineColor: vec4f,
  @location(3) @interpolate(flat) pickColor: vec4f,
  @location(4) @interpolate(flat) shape: vec2f,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@vertex fn vertex(input: BufferPoint, @builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );
  let corner = corners[vertexIndex];
  let position = POINT_POSITION;
  var clip = uniforms.projection * uniforms.modelView * vec4f(position, 1.0);
  let logDepth = clip.w - uniforms.depth.x + 1.0;
  let hasStyle = uniforms.styleOptions.z != 0.0;
  let radius = select(input.showSizeColorAlpha.y * 0.5, uniforms.styleOptions.x, hasStyle);
  let outlineWidth = select(input.outlineWidthColorAlpha.x, uniforms.styleOptions.y, hasStyle);
  let color = select(
    vec4f(unpackRgb(input.showSizeColorAlpha.z), input.showSizeColorAlpha.w),
    uniforms.styleColor,
    hasStyle,
  );
  let outline = select(
    vec4f(unpackRgb(input.outlineWidthColorAlpha.y), input.outlineWidthColorAlpha.z),
    uniforms.styleOutline,
    hasStyle,
  );
  let outerRadius = radius + outlineWidth;
  let diameter = outerRadius * 2.0 * uniforms.viewport.z;
  if uniforms.depth.w != 0.0 {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip = vec4f(clip.xy + corner * diameter / uniforms.viewport.xy * clip.w, (clip.z + clip.w) * 0.5, clip.w);
  if input.showSizeColorAlpha.x == 0.0 || diameter <= 0.0 {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return VertexOutput(
    clip, corner * 0.5, color, outline, input.pickColor,
    vec2f(radius / max(outerRadius, 0.00001), logDepth),
  );
}

fn fragmentColor(input: VertexOutput) -> vec4f {
  let distance = length(input.offset);
  let feather = max(0.000001, fwidth(distance));
  let outer = 1.0 - smoothstep(max(0.0, 0.5 - feather), 0.5, distance);
  let innerRadius = 0.5 * input.shape.x;
  let inner = 1.0 - smoothstep(innerRadius - feather, innerRadius, distance);
  let color = mix(input.outlineColor, input.color, inner);
  let alpha = color.a * outer;
  if alpha < 0.005 {
    discard;
  }
  let rgb = pow(color.rgb, vec3f(uniforms.styleOptions.w));
  return vec4f(rgb, alpha);
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(fragmentColor(input), bufferPrimitiveDepth(input.position, input.shape.y));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  fragmentColor(input);
  return FragmentOutput(input.pickColor, bufferPrimitiveDepth(input.position, input.shape.y));
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
  return encodeTranslucency(fragmentColor(input), bufferPrimitiveDepth(input.position, input.shape.y), input.position.z);
}
