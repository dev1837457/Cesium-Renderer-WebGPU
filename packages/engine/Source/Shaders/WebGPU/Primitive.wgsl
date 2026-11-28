struct Uniforms {
  viewProjection: mat4x4f,
  cameraHigh: vec4f,
  cameraLow: vec4f,
  materialColor: vec4f,
  depth: vec4f,
  scene: vec4f,
  modelViewRelativeToEye: mat4x4f,
  extrusion: vec4f,
  projection: mat4x4f,
  viewport: vec4f,
  lineOptions: vec4f,
  lineColor: vec4f,
  lineSecondaryColor: vec4f,
}

struct Instance {
  color: vec4f,
  pickColor: vec4f,
  offsetAndShow: vec4f,
}

struct GeometryVertex {
  GEOMETRY_ATTRIBUTES
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) @interpolate(flat) pickColor: vec4f,
  @location(2) logDepth: f32,
  @location(3) uv: vec2f,
  @location(4) positionEC: vec3f,
  @location(5) windowDepth: f32,
  @location(6) @interpolate(flat) instanceIndex: u32,
  POLYLINE_VARYING
  APPEARANCE_VARYING
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;

fn relativeToEye(high: vec3f, low: vec3f) -> vec3f {
  return translateRelativeToEye(high, low, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
}

@vertex fn vertex(input: GeometryVertex) -> VertexOutput {
  let instanceIndex = INSTANCE_INDEX;
  let instance = instances[instanceIndex];
  let position3D = WORLD_POSITION;
  var position = mix(PLANAR_POSITION, position3D, uniforms.scene.x) + instance.offsetAndShow.xyz * OFFSET_MASK;
  APPEARANCE_POSITION
  let extrudedPosition = position + EXTRUSION;
  PROJECT_POSITION
  let windowDepth = (clip.z + clip.w) * 0.5;
  if (uniforms.extrusion.z != 0.0) {
    // Classification writes its clamped depth in the fragment stage.
    clip.z = 0.0;
  } else if (uniforms.depth.w != 0.0) {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  if (!visible || (instance.offsetAndShow.w == 0.0 && uniforms.extrusion.w == 0.0)) {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return VertexOutput(clip, INSTANCE_COLOR, instance.pickColor, clip.w - uniforms.depth.x + 1.0, TEXTURE_COORDINATE, positionEC, windowDepth, instanceIndex POLYLINE_VALUE APPEARANCE_VALUE);
}

fn depthAt(input: VertexOutput) -> f32 {
  if (uniforms.depth.w == 0.0) {
    return input.position.z;
  }
  if (input.logDepth <= 0.9999999 || input.logDepth > uniforms.depth.y) {
    discard;
  }
  return log2(input.logDepth) * uniforms.depth.z;
}

fn sampleMaterial(input: VertexOutput) -> vec4f {
  MATERIAL_COLOR
}

fn fragmentColorOutput(input: VertexOutput) -> FragmentOutput {
  let color = sampleMaterial(input);
  if (color.a <= 0.0) {
    discard;
  }
  let rgb = select(color.rgb, pow(max(color.rgb, vec3f(0.0)), vec3f(uniforms.scene.w)), uniforms.scene.z != 0.0);
  return FragmentOutput(vec4f(rgb, color.a), depthAt(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  if (sampleMaterial(input).a <= 0.0) {
    discard;
  }
  return FragmentOutput(input.pickColor, depthAt(input));
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
    return fragmentColorOutput(input);
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
    let output = fragmentColorOutput(input);
    return encodeTranslucency(output.color, output.depth, input.position.z);
}


@fragment fn castShadow(input: VertexOutput) {
  if (sampleMaterial(input).a <= 0.0) { discard; }
}
