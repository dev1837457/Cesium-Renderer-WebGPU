struct Uniforms {
  center: vec4f,
  parameters: vec4f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

@vertex fn vertex(@builtin(vertex_index) index: u32) -> VertexOutput {
  let vertices = array(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0),
  );
  let uv = vertices[index];
  let clip = uniforms.center;
  let offset = (uv * 2.0 - 1.0) * uniforms.parameters.xy * clip.w;
  return VertexOutput(
    vec4f(clip.xy + offset, (clip.z + clip.w) * 0.5, clip.w), uv,
  );
}

fn burst(position: vec2f, direction: vec2f) -> f32 {
  let rotated = vec2f(
    position.x * direction.x - position.y * direction.y,
    position.x * direction.y + position.y * direction.x,
  );
  let radius = length(rotated * vec2f(25.0, 0.75)) * sqrt(2.0);
  return 1.0 - smoothstep(0.0, 0.55, radius);
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let position = input.uv - vec2f(0.5);
  let radius = length(position) * sqrt(2.0);
  let surface = step(radius, uniforms.parameters.z);
  let glow = 1.0 - smoothstep(0.0, 0.55, radius);
  var color = vec4f(1.0, 1.0, surface + 0.2 + glow * 0.75, surface + glow * 0.75);
  let flare =
    0.4 * burst(position, vec2f(0.38942, 0.92106)) +
    0.4 * burst(position, vec2f(0.99235, 0.12348)) +
    0.4 * burst(position, vec2f(0.60327, -0.79754)) +
    0.3 * burst(position, vec2f(0.31457, 0.94924)) +
    0.3 * burst(position, vec2f(0.97931, 0.20239)) +
    0.3 * burst(position, vec2f(0.66507, -0.74678));
  color = clamp(color + vec4f(clamp(flare, 0.0, 1.0) * 0.15), vec4f(0.0), vec4f(1.0));
  return vec4f(pow(color.rgb, vec3f(uniforms.parameters.w)), color.a);
}
