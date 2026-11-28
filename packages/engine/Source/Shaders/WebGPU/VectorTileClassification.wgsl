struct Uniforms {
  modelViewProjection: mat4x4f,
  depth: vec4f,
  highlight: vec4f,
  featureCount: vec4f,
}

struct MeshVertex {
  @location(0) position: vec3f,
  @location(1) feature: u32,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) windowDepth: f32,
  @location(1) logarithmicDepth: f32,
  @location(2) @interpolate(flat) feature: u32,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var featureStyles: texture_2d<f32>;
@group(0) @binding(2) var featurePicks: texture_2d<f32>;

@vertex fn vertex(input: MeshVertex) -> VertexOutput {
  var clip = uniforms.modelViewProjection * vec4f(input.position, 1.0);
  let windowDepth = (clip.z + clip.w) * 0.5;
  clip.z = clamp(windowDepth, 0.0, abs(clip.w));
  return VertexOutput(clip, windowDepth, clip.w - uniforms.depth.x + 1.0, input.feature);
}

fn classificationDepth(input: VertexOutput) -> f32 {
  if uniforms.depth.w == 0.0 {
    return clamp(input.windowDepth * input.position.w, 0.0, 1.0);
  }
  return clamp(log2(max(input.logarithmicDepth, 1.0)) * uniforms.depth.z, 0.0, 1.0);
}

fn tileColor(input: VertexOutput) -> vec4f {
  let tint = vectorFeatureColor(input.feature, u32(uniforms.featureCount.x), featureStyles) * uniforms.highlight;
  if tint.a <= 0.0 {
    discard;
  }
  let color = pow(tint.rgb, vec3f(uniforms.featureCount.y));
  return vec4f(color * tint.a, tint.a);
}

@fragment fn color(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(tileColor(input), classificationDepth(input));
}

@fragment fn stencil(input: VertexOutput) -> FragmentOutput {
  return FragmentOutput(vec4f(0.0), classificationDepth(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  tileColor(input);
  let value = vectorFeaturePickColor(input.feature, u32(uniforms.featureCount.x), featurePicks);
  return FragmentOutput(value, classificationDepth(input));
}
