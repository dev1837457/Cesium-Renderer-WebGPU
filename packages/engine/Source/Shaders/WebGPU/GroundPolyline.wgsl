struct Uniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  inverseProjection: mat4x4f,
  cameraHigh: vec4f,
  cameraLow: vec4f,
  viewport: vec4f,
  frustum: vec4f,
  pixelSizes: vec4f,
  scene: vec4f,
  material: vec4f,
  primary: vec4f,
  secondary: vec4f,
}

struct PolylineInstance {
  color: vec4f,
  pickColor: vec4f,
  widthAndShow: vec4f,
}

struct GroundVertex {
  GROUND_POLYLINE_ATTRIBUTES
}

struct Segment {
  start: vec3f,
  end: vec3f,
  startNormal: vec3f,
  endNormal: vec3f,
  right: vec3f,
  textureRange: vec2f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) start: vec3f,
  @location(1) @interpolate(flat) end: vec3f,
  @location(2) @interpolate(flat) startNormal: vec3f,
  @location(3) @interpolate(flat) endNormal: vec3f,
  @location(4) @interpolate(flat) right: vec3f,
  @location(5) @interpolate(flat) textureRangeAndWidth: vec3f,
  @location(6) @interpolate(flat) instanceId: u32,
  @location(7) transverse: f32,
}

@group(0) @binding(0) var<uniform> ground: Uniforms;
@group(0) @binding(1) var<storage, read> instances: array<PolylineInstance>;
@group(0) @binding(2) var packedDepth: texture_2d<f32>;

fn relativeToEye(high: vec3f, low: vec3f) -> vec3f {
  return translateRelativeToEye(high, low, ground.cameraHigh.xyz, ground.cameraLow.xyz);
}

fn transformPosition(position: vec3f) -> vec3f {
  return (ground.modelView * vec4f(position, 1.0)).xyz;
}

fn transformNormal(direction: vec3f) -> vec3f {
  return (ground.modelView * vec4f(direction, 0.0)).xyz;
}

fn metersPerPixel(positionEC: vec3f) -> f32 {
  let distance = select(max(0.0, -positionEC.z), 1.0, ground.projection[3].w != 0.0);
  return max(ground.pixelSizes.x, ground.pixelSizes.y) * distance;
}

fn offsetVolume(point: vec3f, segment: Segment, width: f32, is3D: bool, morphing: bool) -> vec3f {
  let fromStart = abs(dot(point - segment.start, segment.startNormal));
  let fromEnd = abs(dot(point - segment.end, segment.endNormal));
  let plane = select(segment.endNormal, segment.startNormal, fromStart < fromEnd);
  let up = normalize(cross(segment.right, plane));
  let normal = normalize(cross(plane, up));
  let forward = normalize(segment.end - segment.start);
  let bottom = segment.textureRange.y < 0.0 || segment.textureRange.y > 1.0;
  var position = point;
  var push = width * metersPerPixel(position);
  if morphing {
    if !bottom {
      position += normalize(cross(normal, forward)) * MAX_TERRAIN_HEIGHT;
    }
    push *= 0.5;
  } else {
    if is3D && bottom {
      let down = min(ground.pixelSizes.w, ground.pixelSizes.z * length(position));
      position += cross(forward, normal) * down;
    }
    push /= max(0.00001, dot(normal, segment.right));
  }
  return position + sign(segment.textureRange.x) * push * normal;
}

fn normalizedRange(range: vec2f) -> vec2f {
  return vec2f(abs(range.x), select(abs(range.y), 0.0, range.y > 1.0));
}

@vertex fn vertex(input: GroundVertex) -> VertexOutput {
  let instanceId = u32(input.batchId);
  let instance = instances[instanceId];
  let width = instance.widthAndShow.x;
  let start = transformPosition(relativeToEye(input.startHiAndForwardOffsetX.xyz, input.startLoAndForwardOffsetY.xyz));
  let segment3D = Segment(
    start,
    start + transformNormal(vec3f(input.startHiAndForwardOffsetX.w, input.startLoAndForwardOffsetY.w, input.startNormalAndForwardOffsetZ.w)),
    transformNormal(input.startNormalAndForwardOffsetZ.xyz),
    transformNormal(input.endNormalAndTextureCoordinateNormalizationX.xyz),
    transformNormal(input.rightNormalAndTextureCoordinateNormalizationY.xyz),
    vec2f(input.endNormalAndTextureCoordinateNormalizationX.w, input.rightNormalAndTextureCoordinateNormalizationY.w),
  );
  let position3D = transformPosition(relativeToEye(input.position3DHigh, input.position3DLow));
  let morphing = ground.scene.x == 0.0;
  var segment = segment3D;
  var position = offsetVolume(position3D, segment3D, width, true, morphing);
  var range = normalizedRange(segment3D.textureRange);
  var transverse = clamp(sign(segment3D.textureRange.x), 0.0, 1.0);
  PROJECTED_POLYLINE
  var clip = ground.projection * vec4f(position, 1.0);
  if morphing {
    clip.z = clamp((clip.z + clip.w) * 0.5, 0.0, max(0.0, clip.w));
  } else {
    // Draping tests the receiver's depth in the fragment stage. Keep the
    // entire volume between the GPU clip planes, including near its apex.
    clip.z = clip.w * 0.5;
  }
  if instance.widthAndShow.y == 0.0 || width <= 0.0 {
    clip = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return VertexOutput(clip, segment.start, segment.end, segment.startNormal, segment.endNormal,
    segment.right, vec3f(range, width), instanceId, transverse);
}

fn lineCoordinates(input: VertexOutput) -> vec3f {
  let depth = unpackWindowDepth(textureLoad(packedDepth, vec2i(input.position.xy), 0));
  let morphing = ground.scene.x == 0.0;
  if depth == 0.0 && !morphing {
    return vec3f(0.0);
  }
  let sampleDepth = select(depth, input.position.z, morphing);
  let frustum = select(ground.frustum, vec4f(0.0), morphing);
  let eye = windowToEye(input.position.xy, sampleDepth, ground.inverseProjection, ground.viewport, frustum);
  let fromStart = eye - input.start;
  let fromEnd = eye - input.end;
  let distance = dot(fromStart, input.right);
  let halfWidth = input.textureRangeAndWidth.z * 0.5 * metersPerPixel(eye);
  // At pixel centers on the width boundary, differencing eye-space
  // coordinates can round to either side of the mathematical edge.
  let tolerance = max(halfWidth * 0.0001, 0.0001);
  let inside = morphing || (abs(distance) <= halfWidth + tolerance &&
    dot(fromStart, input.startNormal) >= 0.0 && dot(fromEnd, input.endNormal) >= 0.0);
  let startNormal = normalize(cross(cross(input.right, input.startNormal), input.right));
  let endNormal = normalize(cross(cross(input.right, input.endNormal), input.right));
  let start = dot(startNormal, fromStart);
  let end = dot(endNormal, fromEnd);
  let t = select(distance / max(2.0 * halfWidth, 0.00001) + 0.5, input.transverse, morphing);
  let s = clamp(start / max(start + end, 0.00001), 0.0, 1.0) *
    input.textureRangeAndWidth.x + input.textureRangeAndWidth.y;
  return vec3f(s, t, select(0.0, 1.0, inside));
}

fn colorForLine(input: VertexOutput, uv: vec2f) -> vec4f {
  let primary = instances[input.instanceId].color * ground.primary;
  var color = primary;
  let s = uv.x;
  let t = uv.y;
  let transverseWidth = max(fwidth(t), 0.00001);
  let longitudinalWidth = max(fwidth(s), 0.00001);
  let lineWidth = input.textureRangeAndWidth.z;
  switch u32(ground.material.x) {
    case 1u: {
      let forward = input.end - input.start;
      let angle = atan2(forward.x, forward.y) - 1.570796327;
      let direction = floor(angle / 0.7853981634 + 0.5) * 0.7853981634;
      let along = cos(direction) * input.position.x + sin(direction) * input.position.y;
      let phase = fract(along / max(ground.material.y * ground.material.w, 0.00001));
      let bit = 1u << u32(floor(phase * 16.0));
      color = select(ground.secondary, primary, (u32(ground.material.z) & bit) != 0u);
    }
    case 2u: {
      let edge = 0.5 * (lineWidth - ground.material.y) / lineWidth;
      let opacity = 1.0 - smoothstep(edge - transverseWidth, edge + transverseWidth, abs(t - 0.5));
      color = mix(ground.secondary, primary, opacity);
    }
    case 3u: {
      let power = ground.material.y;
      let taper = ground.material.z;
      var glow = power / max(abs(t - 0.5), 0.00001) - 2.0 * power;
      if taper < 0.99999 {
        glow *= min(1.0, taper / max(0.5 - s * 0.5, 0.00001) - 2.0 * taper);
      }
      color = vec4f(max(vec3f(glow - 1.0) + primary.rgb, primary.rgb), clamp(glow, 0.0, 1.0) * primary.a);
    }
    case 4u: {
      let base = 1.0 - clamp(longitudinalWidth * 10.0 * ground.material.w, 0.0001, 1.0);
      let width = select(0.15, 0.5 * (1.0 - s) / (1.0 - base), s >= base);
      let opacity = 1.0 - smoothstep(width - transverseWidth, width + transverseWidth, abs(t - 0.5));
      color = vec4f(primary.rgb, primary.a * opacity);
    }
    default: {}
  }
  if ground.scene.z != 0.0 {
    color = vec4f(pow(max(color.rgb, vec3f(0.0)), vec3f(ground.scene.z)), color.a);
  }
  return color;
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let uv = lineCoordinates(input);
  let color = colorForLine(input, uv.xy);
  if uv.z == 0.0 {
    if ground.scene.y != 0.0 {
      return vec4f(0.5, 0.0, 0.0, 0.5);
    }
    discard;
  }
  return vec4f(color.rgb * color.a, color.a);
}

@fragment fn pick(input: VertexOutput) -> @location(0) vec4f {
  let uv = lineCoordinates(input);
  let color = colorForLine(input, uv.xy);
  if uv.z == 0.0 || color.a <= 0.0 {
    discard;
  }
  return instances[input.instanceId].pickColor;
}
