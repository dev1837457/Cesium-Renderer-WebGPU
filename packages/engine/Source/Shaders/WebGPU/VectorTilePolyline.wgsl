struct Uniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  viewport: vec4f,
  depth: vec4f,
  highlight: vec4f,
}

struct LineVertex {
  @location(0) previous: vec3f,
  @location(1) current: vec3f,
  @location(2) next: vec3f,
  @location(3) expandAndWidth: vec2f,
  @location(4) feature: u32,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) logarithmicDepth: f32,
  @location(1) @interpolate(flat) feature: u32,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var featureStyles: texture_2d<f32>;
@group(0) @binding(2) var featurePicks: texture_2d<f32>;

@vertex fn vertex(input: LineVertex) -> VertexOutput {
  let current = (uniforms.modelView * vec4f(input.current, 1.0)).xyz;
  let previous = (uniforms.modelView * vec4f(input.previous, 1.0)).xyz;
  let next = (uniforms.modelView * vec4f(input.next, 1.0)).xyz;
  let signedWidth = input.expandAndWidth.y;
  let join = polylineJoin(
    current, previous, next, signedWidth < 0.0, input.expandAndWidth.x,
    abs(signedWidth) + 0.5, uniforms.projection, uniforms.viewport.xyz, uniforms.depth.x,
  );
  var clip = join.clip;
  if uniforms.depth.w != 0.0 {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  if !join.visible {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return VertexOutput(clip, -join.eye.z - uniforms.depth.x + 1.0, input.feature);
}

fn lineDepth(input: VertexOutput) -> f32 {
  if uniforms.depth.w == 0.0 {
    return input.position.z;
  }
  if input.logarithmicDepth <= 0.9999999 || input.logarithmicDepth > uniforms.depth.y {
    discard;
  }
  return log2(input.logarithmicDepth) * uniforms.depth.z;
}

fn lineColor(input: VertexOutput) -> vec4f {
  let color = vectorFeatureColor(input.feature, u32(uniforms.viewport.w), featureStyles) * uniforms.highlight;
  if color.a <= 0.0 {
    discard;
  }
  return color;
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(lineColor(input), lineDepth(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  lineColor(input);
  let color = vectorFeaturePickColor(input.feature, u32(uniforms.viewport.w), featurePicks);
  return FragmentOutput(color, lineDepth(input));
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
  return encodeTranslucency(lineColor(input), lineDepth(input), input.position.z);
}
