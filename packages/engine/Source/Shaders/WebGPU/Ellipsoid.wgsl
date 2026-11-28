struct Uniforms {
  modelView: mat4x4f,
  inverseModelView: mat4x4f,
  projection: mat4x4f,
  normal: mat4x4f,
  radii: vec4f,
  color: vec4f,
  pickColor: vec4f,
  light: vec4f,
  depth: vec4f,
  surface: vec4f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) positionEC: vec3f,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
ELLIPSOID_SURFACE_BINDINGS

@vertex fn vertex(@location(0) position: vec3f) -> VertexOutput {
  let eye = uniforms.modelView * vec4f(position * uniforms.radii.xyz, 1.0);
  var clip = uniforms.projection * eye;
  clip.z = clamp((clip.z + clip.w) * 0.5, 0.0, max(0.0, clip.w));
  return VertexOutput(clip, eye.xyz);
}

fn surfaceColor(position: vec3f, unitSphere: vec3f, side: f32) -> vec4f {
  let sphericalNormal = normalize(unitSphere);
  let uv = vec2f(
    atan2(sphericalNormal.y, sphericalNormal.x) * 0.159154943 + 0.5,
    asin(clamp(sphericalNormal.z, -1.0, 1.0)) * 0.318309886 + 0.5,
  );
  let base = SAMPLE_ELLIPSOID_MATERIAL;
  let geodeticNormal = normalize(unitSphere / uniforms.radii.xyz) * side;
  let normal = normalize((uniforms.normal * vec4f(geodeticNormal, 0.0)).xyz);
  let light = normalize(uniforms.light.xyz);
  let toEye = normalize(-position);
  let diffuse = max(dot(normal, light), 0.0);
  let specular = max(dot(reflect(-light, normal), toEye), 0.0);
  return SHADE_ELLIPSOID_MATERIAL;
}

fn evaluate(input: VertexOutput) -> FragmentOutput {
  let orthographic = uniforms.projection[3].w == 1.0;
  let eyeOrigin = select(vec3f(), vec3f(input.positionEC.xy, 0.0), orthographic);
  let eyeDirection = select(normalize(input.positionEC), vec3f(0.0, 0.0, -1.0), orthographic);
  let scaledOrigin = (uniforms.inverseModelView * vec4f(eyeOrigin, 1.0)).xyz / uniforms.radii.xyz;
  let scaledDirection = (uniforms.inverseModelView * vec4f(eyeDirection, 0.0)).xyz / uniforms.radii.xyz;
  let scale = length(scaledDirection);
  let direction = scaledDirection / scale;
  let projection = -dot(scaledOrigin, direction);
  let closest = scaledOrigin + projection * direction;
  let discriminant = 1.0 - dot(closest, closest);
  if (discriminant < 0.0) {
    discard;
  }

  let radius = sqrt(discriminant);
  let near = projection - radius;
  let far = projection + radius;
  if (far <= 0.0) {
    discard;
  }

  var outside = vec4f(0.0);
  if (near > 0.0) {
    outside = surfaceColor(eyeOrigin + eyeDirection * (near / scale), closest - radius * direction, 1.0);
  }
  var inside = vec4f(0.0);
  if (outside.a < 1.0) {
    inside = surfaceColor(eyeOrigin + eyeDirection * (far / scale), closest + radius * direction, -1.0);
  }
  let blended = mix(inside.rgb, outside.rgb, outside.a);
  let alpha = 1.0 - (1.0 - inside.a) * (1.0 - outside.a);
  let eyeHit = eyeOrigin + eyeDirection * (select(far, near, near > 0.0) / scale);
  let clip = uniforms.projection * vec4f(eyeHit, 1.0);
  var depth = clamp((clip.z / clip.w + 1.0) * 0.5, 0.0, 1.0);
  if (uniforms.depth.w != 0.0) {
    let eyeDepth = clip.w - uniforms.depth.x + 1.0;
    if (eyeDepth > uniforms.depth.y) {
      discard;
    }
    depth = log2(max(1.0, eyeDepth)) * uniforms.depth.z;
  }
  return FragmentOutput(vec4f(blended, alpha), depth);
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
  return evaluate(input);
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
  let fragment = evaluate(input);
  if (fragment.color.a == 0.0) {
    discard;
  }
  return FragmentOutput(uniforms.pickColor, fragment.depth);
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
  let fragment = evaluate(input);
  return encodeTranslucency(fragment.color, fragment.depth, input.position.z);
}
