@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var silhouetteTexture: texture_2d<f32>;
@group(0) @binding(3) var silhouetteSampler: sampler;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let silhouette = textureSample(silhouetteTexture, silhouetteSampler, uv);
  let color = textureSample(colorTexture, colorSampler, uv);
  return mix(color, silhouette, silhouette.a);
}
