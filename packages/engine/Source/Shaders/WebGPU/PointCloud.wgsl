struct PointUniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  normalTransform: mat4x4f,
  clippingTransform: mat4x4f,
  highlight: vec4f,
  pickColor: vec4f,
  edgeStyle: vec4f,
  lightDirection: vec4f,
  lightColor: vec4f,
  viewport: vec4f,
  pointSize: vec4f,
  depth: vec4f,
  clipping: vec4f,
  viewportOrigin: vec4f,
}

@group(0) @binding(0) var<uniform> points: PointUniforms;
@group(0) @binding(1) var clippingPlanes: texture_2d<f32>;

struct PointVertex {
  @location(0) positionMC: vec3f,
  @location(1) normalMC: vec3f,
  @location(2) color: vec4f,
  @location(3) size: f32,
}

struct PointFragment {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) positionEC: vec3f,
  @location(1) @interpolate(flat) normalEC: vec3f,
  @location(2) @interpolate(flat) color: vec4f,
  @location(3) @interpolate(flat) logDepth: f32,
}

struct PointOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@vertex fn vertex(input: PointVertex, @builtin(vertex_index) corner: u32) -> PointFragment {
  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let eye = points.modelView * vec4f(input.positionMC, 1.0);
  let normalEC = (points.normalTransform * vec4f(input.normalMC, 0.0)).xyz;
  var clip = points.projection * eye;
  var size = input.size;
  if size < 0.0 {
    size = points.pointSize.x;
    if points.pointSize.z > 0.0 {
      size = min(size, points.pointSize.z / max(-eye.z, 0.00001));
    }
  }
  var color = input.color * points.highlight;
  if points.lightDirection.w != 0.0 {
    let diffuse = max(dot(normalize(normalEC), points.lightDirection.xyz), 0.4);
    color = vec4f(color.rgb * diffuse * points.lightColor.rgb, color.a);
  }
  let logDepth = clip.w - points.depth.x + 1.0;
  clip = vec4f(clip.xy + corners[corner] * size * points.pointSize.y * points.viewport.xy * clip.w, clip.zw);
  if points.depth.w != 0.0 {
    clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
  }
  clip.z = (clip.z + clip.w) * 0.5;
  if size <= 0.0 || color.a <= 0.0 || (points.lightColor.w != 0.0 && normalEC.z < 0.0) {
    clip = vec4f(2.0, 2.0, 2.0, 1.0);
  }
  return PointFragment(clip, eye.xyz, normalEC, color, logDepth);
}

fn pointDepth(input: PointFragment) -> f32 {
  if points.depth.w == 0.0 {
    return input.position.z;
  }
  if input.logDepth <= 0.9999999 || input.logDepth > points.depth.y {
    discard;
  }
  return log2(input.logDepth) * points.depth.z;
}

fn checkVisibility(input: PointFragment) -> f32 {
  if points.viewport.w * (input.position.x - points.viewport.z) < 0.0 {
    discard;
  }
  if points.clipping.x == 0.0 {
    return 0.0;
  }
  // A point sprite spans multiple screen rays. Intersect the fragment's ray
  // with the point's eye-space depth before evaluating the clipping planes.
  let window = (input.position.xy - points.viewportOrigin.xy) * points.viewport.xy;
  let ndc = window * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let projected = points.projection * vec4f(0.0, 0.0, input.positionEC.z, 1.0);
  let position = (ndc * projected.w - projected.xy) /
    vec2f(points.projection[0].x, points.projection[1].y);
  return clipAgainstPlanes(
    clippingPlanes, points.clippingTransform, u32(points.clipping.x),
    points.clipping.y != 0.0, vec3f(position, input.positionEC.z),
  );
}

fn shadePoint(input: PointFragment) -> PointOutput {
  let distance = checkVisibility(input);
  let perspective = points.projection[3].w == 0.0;
  let scale = select(1.0, -input.positionEC.z, perspective);
  var color = input.color;
  if distance > 0.0 && distance < scale * max(points.clipping.z, points.clipping.w) * points.edgeStyle.a {
    color = vec4f(points.edgeStyle.rgb, 1.0);
  }
  if points.pointSize.w != 0.0 {
    color = vec4f(pow(max(color.rgb, vec3f(0.0)), vec3f(points.pointSize.w)), color.a);
  }
  return PointOutput(color, pointDepth(input));
}

@fragment fn fragment(input: PointFragment) -> PointOutput {
  return shadePoint(input);
}

@fragment fn pick(input: PointFragment) -> PointOutput {
  _ = checkVisibility(input);
  return PointOutput(points.pickColor, pointDepth(input));
}

@fragment fn oit(input: PointFragment) -> TranslucencyOutput {
  let output = shadePoint(input);
  return encodeTranslucency(output.color, output.depth, input.position.z);
}

@fragment fn castShadow(input: PointFragment) {
  _ = checkVisibility(input);
}
