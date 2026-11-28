struct ClassificationUniforms {
  inverseProjection: mat4x4f,
  inverseView: mat4x4f,
  viewport: vec4f,
  projectionInfo: vec4f,
  gamma: vec4f,
}

struct ClassificationInstance {
  southWestHigh: vec4f,
  southWestLow: vec4f,
  normalAxesEast: vec4f,
  normalAxesNorth: vec4f,
  sphericalExtents: vec4f,
  projectedHigh: vec4f,
  projectedLow: vec4f,
  uvMinAndExtents: vec4f,
  uMaxVmax: vec4f,
}

@group(1) @binding(0) var<uniform> coverage: ClassificationUniforms;
@group(1) @binding(1) var<storage, read> coverageInstances: array<ClassificationInstance>;
@group(1) @binding(2) var receiverDepth: texture_2d<f32>;
struct ClassificationSurface {
  uv: vec2f,
  positionEC: vec3f,
}

fn receiverPosition(position: vec4f) -> vec3f {
  let encoded = unpackWindowDepth(textureLoad(receiverDepth, vec2i(position.xy), 0));
  if encoded == 0.0 {
    discard;
  }
  let frustum = vec4f(uniforms.depth.x, coverage.projectionInfo.y, coverage.projectionInfo.x, uniforms.depth.w);
  return windowToEye(position.xy, encoded, coverage.inverseProjection, coverage.viewport, frustum);
}

// Use the same approximation as the CPU uses to encode the spherical bounds.
fn approximateAtan(x: f32, y: f32) -> f32 {
  let a = abs(x);
  let b = abs(y);
  let t = min(a, b) / max(max(a, b), 0.0000001);
  var angle = t * (-0.1784 * t - 0.0663 * t * t + 1.0301);
  angle = select(angle, 1.57079632679 - angle, b > a);
  angle = select(angle, 3.14159265359 - angle, x < 0.0);
  return select(angle, -angle, y < 0.0);
}

fn classificationSurface(input: VertexOutput, instance: ClassificationInstance) -> ClassificationSurface {
  let eye = receiverPosition(input.position);
  var uv: vec2f;
  if coverage.projectionInfo.z != 0.0 {
    let world = (coverage.inverseView * vec4f(eye, 1.0)).xyz;
    if instance.sphericalExtents.z != 0.0 {
      let latitude = approximateAtan(length(world.xy), world.z);
      let lon = approximateAtan(world.x, world.y) + instance.southWestHigh.w;
      let longitude = select(lon, lon - 6.28318530718, lon >= 3.14159265359);
      let extents = instance.sphericalExtents;
      uv = (vec2f(longitude, latitude) - extents.yx) * extents.wz;
    } else {
      let cornerRelative = relativeToEye(instance.southWestHigh.xyz, instance.southWestLow.xyz);
      let corner = (uniforms.modelViewRelativeToEye * vec4f(cornerRelative, 1.0)).xyz;
      let east = (uniforms.modelViewRelativeToEye * vec4f(instance.normalAxesEast.xyz, 0.0)).xyz;
      let north = (uniforms.modelViewRelativeToEye * vec4f(instance.normalAxesNorth.xyz, 0.0)).xyz;
      let delta = eye - corner;
      uv = vec2f(dot(delta, east) / dot(east, east), dot(delta, north) / dot(north, north));
    }
  } else {
    let bounds = instance.projectedHigh + instance.projectedLow;
    let map = (coverage.inverseView * vec4f(eye, 1.0)).yz;
    let crossesDateLine = bounds.x > bounds.w;
    let worldWidth = coverage.projectionInfo.w;
    let east = bounds.w + select(0.0, worldWidth, crossesDateLine);
    let x = map.x + select(0.0, worldWidth, crossesDateLine && map.x < bounds.x);
    uv = (vec2f(x, map.y) - bounds.xy) / (vec2f(east, bounds.z) - bounds.xy);
  }
  if any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) {
    discard;
  }
  return ClassificationSurface(uv, eye);
}

fn remapUv(instance: ClassificationInstance, uv: vec2f) -> vec2f {
  let origin = instance.uvMinAndExtents.xy;
  let alongU = lineDistance(origin, instance.uMaxVmax.xy, uv);
  let alongV = lineDistance(origin, instance.uMaxVmax.zw, uv);
  return vec2f(alongU, alongV) * instance.uvMinAndExtents.zw;
}

@fragment fn classifyCoveredColor(input: VertexOutput) -> FragmentOutput {
  let instance = coverageInstances[input.instanceIndex];
  let surface = classificationSurface(input, instance);
  var sampled = CLASSIFICATION_COLOR;
  if coverage.gamma.x != 0.0 {
    sampled = vec4f(pow(sampled.rgb, vec3f(coverage.gamma.x)), sampled.a);
  }
  return FragmentOutput(vec4f(sampled.rgb * sampled.a, sampled.a), classificationDepth(input));
}

@fragment fn classifyCoveredPick(input: VertexOutput) -> FragmentOutput {
  _ = classificationSurface(input, coverageInstances[input.instanceIndex]);
  return FragmentOutput(input.pickColor, classificationDepth(input));
}
