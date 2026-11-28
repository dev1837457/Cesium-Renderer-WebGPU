struct Uniforms {
  projectionRotation: mat4x4f,
  parameters: vec4f,
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) direction: vec3f,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var panorama: texture_cube<f32>;
@group(0) @binding(2) var panoramaSampler: sampler;

@vertex fn vertex(@location(0) position: vec3f) -> VertexOutput {
  var clip = uniforms.projectionRotation * vec4f(position * uniforms.parameters.x, 1.0);
  clip.z = (clip.z + clip.w) * 0.5;
  return VertexOutput(clip, position);
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let color = textureSample(panorama, panoramaSampler, normalize(input.direction));
  return vec4f(pow(color.rgb, vec3f(uniforms.parameters.z)), uniforms.parameters.y);
}
