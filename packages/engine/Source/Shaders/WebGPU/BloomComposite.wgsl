@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var bloomTexture: texture_2d<f32>;
@group(0) @binding(3) var bloomSampler: sampler;
@group(0) @binding(4) var<uniform> config: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let bloom = textureSample(bloomTexture, bloomSampler, uv);
    let color = textureSample(colorTexture, colorSampler, uv);
    return select(bloom + color, bloom, config.x != 0.0);
}
