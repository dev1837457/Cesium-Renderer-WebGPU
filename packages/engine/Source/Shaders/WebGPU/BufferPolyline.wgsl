struct PolylineVertex {
  POSITION_ATTRIBUTES
  @location(PICK_LOCATION) pickColor: vec4f,
  @location(COLOR_LOCATION) alphaColorWidthAndDistance: vec4f,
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

fn metersPerPixel(eye: vec3f) -> f32 {
  let projection = uniforms.projection;
  let scale = 2.0 / (uniforms.viewport.xy * abs(vec2f(projection[0].x, projection[1].y)));
  let distance = select(1.0, -eye.z, projection[3].w == 0.0);
  return max(0.0000001, max(scale.x, scale.y) * distance * uniforms.viewport.z);
}

@vertex fn vertex(input: PolylineVertex, @builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  let current = (uniforms.modelView * vec4f(CURRENT_POSITION, 1.0)).xyz;
  let previous = (uniforms.modelView * vec4f(PREVIOUS_POSITION, 1.0)).xyz;
  let next = (uniforms.modelView * vec4f(NEXT_POSITION, 1.0)).xyz;
  let attributes = input.alphaColorWidthAndDistance;
  var width = abs(attributes.z);
  if attributes.z < 0.0 {
    width /= metersPerPixel(current);
  }
  let usePrevious = attributes.w == 1.0;
  let direction = select(-1.0, 1.0, (vertexIndex & 1u) != 0u);
  let join = polylineJoin(
    current, previous, next, usePrevious, direction, width,
    uniforms.projection, uniforms.viewport.xyz, uniforms.depth.x,
  );
  var clip = join.clip;
  if uniforms.depth.w != 0.0 {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  if !join.visible || attributes.x < 0.005 || width <= 0.0 {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  let color = vec4f(unpackRgb(attributes.y), attributes.x);
  return VertexOutput(clip, color, input.pickColor, -join.eye.z - uniforms.depth.x + 1.0);
}

fn fragmentColor(input: VertexOutput) -> vec4f {
  return vec4f(pow(input.color.rgb, vec3f(uniforms.styleOptions.w)), input.color.a);
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(fragmentColor(input), bufferPrimitiveDepth(input.position, input.logDepth));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(input.pickColor, bufferPrimitiveDepth(input.position, input.logDepth));
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
  return encodeTranslucency(fragmentColor(input), bufferPrimitiveDepth(input.position, input.logDepth), input.position.z);
}
