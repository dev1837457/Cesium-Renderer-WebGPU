struct Uniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  inverseProjection: mat4x4f,
  viewport: vec4f,
  frustum: vec4f,
  scaleAndHeights: vec4f,
  options: vec4f,
  highlight: vec4f,
}

struct VolumeVertex {
  @location(0) startNormal: vec3f,
  @location(1) endNormal: vec3f,
  @location(2) start: vec4f,
  @location(3) end: vec4f,
  @location(4) startPlaneAndCorner: vec4f,
  @location(5) endPlaneAndWidth: vec4f,
  @location(6) feature: u32,
}

struct VolumeOutput {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) startPlane: vec4f,
  @location(1) @interpolate(flat) endPlane: vec4f,
  @location(2) @interpolate(flat) rightPlane: vec4f,
  @location(3) @interpolate(flat) upAndWidth: vec4f,
  @location(4) @interpolate(flat) feature: u32,
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var featureStyles: texture_2d<f32>;
@group(0) @binding(2) var featurePicks: texture_2d<f32>;
@group(0) @binding(3) var globeDepth: texture_2d<f32>;

fn eyePosition(point: vec3f) -> vec3f {
  return (uniforms.modelView * vec4f(point, 1.0)).xyz;
}

fn eyeNormal(normal: vec3f) -> vec3f {
  return (uniforms.modelView * vec4f(normal, 0.0)).xyz;
}

fn metersPerPixel(position: vec3f) -> f32 {
  return uniforms.scaleAndHeights.x * select(1.0, -position.z, uniforms.scaleAndHeights.w != 0.0);
}

@vertex fn vertex(input: VolumeVertex) -> VolumeOutput {
  let corner = u32(input.startPlaneAndCorner.w);
  let useEnd = corner >= 4u;
  let isTop = (corner & 2u) != 0u;
  let forward = input.end.xyz - input.start.xyz;
  let right = normalize(cross(forward, input.startNormal));
  let up = eyeNormal(normalize(cross(right, forward)));
  let rightEC = eyeNormal(right);
  let anchor = select(input.start, input.end, useEnd);
  let normal = select(input.startNormal, input.endNormal, useEnd);
  let height = select(uniforms.scaleAndHeights.z, uniforms.scaleAndHeights.y, isTop) - anchor.w;
  var eye = eyePosition(anchor.xyz + normal * height);

  let face = select(-input.startPlaneAndCorner.xyz, input.endPlaneAndWidth.xyz, useEnd);
  let miter = eyeNormal(normalize(cross(face, normal)));
  let cosine = dot(miter, rightEC);
  let safeCosine = select(-1.0, 1.0, cosine >= 0.0) * max(abs(cosine), 0.00001);
  let side = select(1.0, -1.0, (corner & 1u) != 0u);
  let width = input.endPlaneAndWidth.w;
  eye += miter * (2.0 * width * max(0.0, metersPerPixel(eye)) * side / safeCosine);

  var clip = uniforms.projection * vec4f(eye, 1.0);
  // The fragment shader tests the actual receiving surface. Keep the
  // shadow volume in the clip range even when the camera is close to it.
  clip.z = 0.5 * clip.w;
  let startFace = eyeNormal(input.startPlaneAndCorner.xyz);
  let endFace = eyeNormal(input.endPlaneAndWidth.xyz);
  let start = eyePosition(input.start.xyz);
  let end = eyePosition(input.end.xyz);
  return VolumeOutput(
    clip, vec4f(startFace, -dot(startFace, start)),
    vec4f(endFace, -dot(endFace, end)), vec4f(rightEC, -dot(rightEC, start)),
    vec4f(up, width), input.feature,
  );
}

fn coveredDepth(input: VolumeOutput) -> f32 {
  let depth = unpackWindowDepth(textureLoad(globeDepth, vec2i(input.position.xy), 0));
  if depth <= 0.0 {
    discard;
  }
  let eye = windowToEye(input.position.xy, depth, uniforms.inverseProjection, uniforms.viewport, uniforms.frustum);
  let height = input.upAndWidth;
  let halfWidth = height.w * metersPerPixel(eye) * (2.0 + dot(normalize(eye), height.xyz));
  let point = vec4f(eye, 1.0);
  if abs(dot(input.rightPlane, point)) > halfWidth ||
    dot(input.startPlane, point) < 0.0 || dot(input.endPlane, point) < 0.0 {
    discard;
  }
  return depth;
}

fn lineColor(input: VolumeOutput) -> vec4f {
  let color = vectorFeatureColor(input.feature, u32(uniforms.options.x), featureStyles) * uniforms.highlight;
  if color.a <= 0.0 {
    discard;
  }
  return vec4f(color.rgb * color.a, color.a);
}

@fragment fn fragment(input: VolumeOutput) -> FragmentOutput {
  return FragmentOutput(lineColor(input), coveredDepth(input));
}

@fragment fn pick(input: VolumeOutput) -> FragmentOutput {
  lineColor(input);
  let color = vectorFeaturePickColor(input.feature, u32(uniforms.options.x), featurePicks);
  return FragmentOutput(color, coveredDepth(input));
}
