struct Uniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  inverseModelView: mat4x4f,
  inverseRadii: vec4f,
  viewport: vec4f,
  frustumPlanes: vec4f,
  depthParameters: vec4f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) positionEC: vec3f,
  @location(1) depthFromNearPlusOne: f32,
}

struct FragmentOutput {
  @builtin(frag_depth) depth: f32,
  @location(0) color: vec4f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

@vertex fn vertex(@location(0) position: vec3f) -> VertexOutput {
  let positionEC = uniforms.modelView * vec4f(position, 1.0);
  var clip = uniforms.projection * positionEC;
  if (uniforms.depthParameters.w != 0.0) {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  return VertexOutput(clip, positionEC.xyz, clip.w - uniforms.depthParameters.x + 1.0);
}

@fragment fn fragment(vertexOutput: VertexOutput) -> FragmentOutput {
  var origin = vec3f(0.0);
  var direction = normalize(vertexOutput.positionEC);
  if (uniforms.inverseRadii.w != 0.0) {
    let viewport = uniforms.viewport;
    let uv = (vertexOutput.position.xy - viewport.xy) / viewport.zw;
    let frustum = uniforms.frustumPlanes;
    origin = vec3f(mix(frustum.zy, frustum.wx, vec2f(uv.x, 1.0 - uv.y)), 0.0);
    direction = vec3f(0.0, 0.0, -1.0);
  }

  let inverseRadii = uniforms.inverseRadii.xyz;
  let q = inverseRadii * (uniforms.inverseModelView * vec4f(origin, 1.0)).xyz;
  let w = inverseRadii * (uniforms.inverseModelView * vec4f(direction, 0.0)).xyz;
  let q2 = dot(q, q);
  let qw = dot(q, w);
  if (q2 >= 1.0 && (qw >= 0.0 || qw * qw < dot(w, w) * (q2 - 1.0))) {
    discard;
  }

  var depth = vertexOutput.position.z;
  if (uniforms.depthParameters.w != 0.0) {
    let eyeDepth = vertexOutput.depthFromNearPlusOne;
    if (eyeDepth <= 0.9999999 || eyeDepth > uniforms.depthParameters.y) {
      discard;
    }
    depth = log2(eyeDepth) * uniforms.depthParameters.z;
  }
  return FragmentOutput(depth, vec4f(1.0, 1.0, 0.0, 1.0));
}
