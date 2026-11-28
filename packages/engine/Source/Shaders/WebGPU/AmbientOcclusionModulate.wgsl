@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var occlusionTexture: texture_2d<f32>;
@group(0) @binding(3) var occlusionSampler: sampler;
@group(0) @binding(4) var<uniform> options: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let color = textureSample(colorTexture, colorSampler, uv);
    let occlusion = textureSample(occlusionTexture, occlusionSampler, uv);
    return select(color * occlusion, occlusion, options.x != 0.0);
}
