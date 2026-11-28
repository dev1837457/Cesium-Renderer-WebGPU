struct GaussianSplatUniforms {
  modelView: mat4x4f,
  projection: mat4x4f,
  inverseView: mat4x4f,
  inverseModelRotation: mat4x4f,
  viewport: vec4f,
  cameraPosition: vec4f,
  frustum: vec4f,
  split: vec4f,
  textureLayout: vec4u,
  inverseModelView: mat4x4f,
}

struct SplatVertexOutput {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) corner: vec2f,
  @location(2) logDepth: f32,
  SPLAT_CUSTOM_VARYINGS
}

struct SplatFragmentOutput {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: GaussianSplatUniforms;
@group(0) @binding(1) var splatTexture: texture_2d<u32>;

SPHERICAL_HARMONICS
SPLAT_CUSTOM_SHADER

fn covarianceAxes(position: vec3f, covariance: mat3x3f) -> mat2x2f {
  let focal = vec2f(uniforms.projection[0].x, uniforms.projection[1].y) * uniforms.viewport.zw;
  let diagonal = focal / position.z;
  let perspective = -focal * position.xy / (position.z * position.z);
  let jacobian = mat3x3f(
    vec3f(diagonal.x, 0.0, perspective.x),
    vec3f(0.0, diagonal.y, perspective.y),
    vec3f(0.0),
  );
  let rotation = mat3x3f(uniforms.modelView[0].xyz, uniforms.modelView[1].xyz, uniforms.modelView[2].xyz);
  let viewCovariance = rotation * covariance * transpose(rotation);
  let projected = transpose(jacobian) * viewCovariance * jacobian;
  let first = projected[0].x + 0.3;
  let second = projected[1].y + 0.3;
  let offDiagonal = projected[0].y;
  let mean = 0.5 * (first + second);
  let radius = length(vec2f(0.5 * (first - second), offDiagonal));
  let major = mean + radius;
  let minor = max(mean - radius, 0.1);
  let eigenvector = vec2f(offDiagonal, major - first);
  var direction = vec2f(1.0, 0.0);
  if (dot(eigenvector, eigenvector) > 0.0) {
    direction = normalize(eigenvector);
  }
  return mat2x2f(
    min(sqrt(max(major, 0.0) * 2.0), 1024.0) * direction,
    min(sqrt(minor * 2.0), 1024.0) * vec2f(direction.y, -direction.x),
  );
}

@vertex fn vertex(@builtin(vertex_index) vertexIndex: u32, @location(0) splatIndex: u32) -> SplatVertexOutput {
  let packedColumn = (splatIndex & uniforms.textureLayout.x) * 2u;
  let row = splatIndex >> uniforms.textureLayout.y;
  let coordinate = vec2i(i32(packedColumn), i32(row));
  let position = bitcast<vec4f>(textureLoad(splatTexture, coordinate, 0)).xyz;
  let viewPosition = uniforms.modelView * vec4f(position, 1.0);
  var clip = uniforms.projection * viewPosition;
  let extent = 1.2 * clip.w;
  let rejected = SplatVertexOutput(vec4f(2.0, 2.0, 2.0, 1.0), vec4f(0.0), vec2f(0.0), 0.0 SPLAT_REJECTED_VALUES);
  if (clip.w <= 0.0 || clip.z < -extent || any(abs(clip.xy) > vec2f(extent))) {
    return rejected;
  }
  let packed = textureLoad(splatTexture, coordinate + vec2i(1, 0), 0);
  let p0 = unpack2x16float(packed.x);
  let p1 = unpack2x16float(packed.y);
  let p2 = unpack2x16float(packed.z);
  let covariance = mat3x3f(vec3f(p0, p1.x), vec3f(p0.y, p1.y, p2.x), vec3f(p1.x, p2));
  let axes = covarianceAxes(viewPosition.xyz, covariance);
  if (dot(axes[0], axes[0]) < 4.0 && dot(axes[1], axes[1]) < 4.0) {
    return rejected;
  }
  let corner = vec2f(f32((vertexIndex << 1u) & 2u), f32(vertexIndex & 2u)) - 1.0;
  let offset = axes * corner * clip.w / uniforms.viewport.zw;
  clip = vec4f(clip.xy + offset, (clamp(clip.z, -clip.w, clip.w) + clip.w) * 0.5, clip.w);
  var color = unpack4x8unorm(packed.w);
  APPLY_SPHERICAL_HARMONICS
  return SplatVertexOutput(clip, color, corner, clip.w - uniforms.frustum.x + 1.0 SPLAT_CUSTOM_VALUES);
}

@fragment fn fragment(input: SplatVertexOutput) -> SplatFragmentOutput {
  let direction = uniforms.split.x;
  let splitPosition = uniforms.split.y;
  if ((direction < 0.0 && input.position.x > splitPosition) ||
      (direction > 0.0 && input.position.x < splitPosition)) {
    discard;
  }
  let distanceSquared = dot(input.corner, input.corner);
  if (distanceSquared > 4.0) {
    discard;
  }
  let alpha = exp(-4.0 * distanceSquared) * input.color.a;
  var depth = input.position.z;
  if (uniforms.frustum.w != 0.0) {
    if (input.logDepth < 1.0 || input.logDepth > uniforms.frustum.y) {
      discard;
    }
    depth = log2(input.logDepth) * uniforms.frustum.z;
  }
  return SplatFragmentOutput(SPLAT_OUTPUT_COLOR, depth);
}
