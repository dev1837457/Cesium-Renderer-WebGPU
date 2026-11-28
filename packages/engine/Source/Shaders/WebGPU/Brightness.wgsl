@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var<uniform> options: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    return vec4f(textureSample(colorTexture, colorSampler, uv).rgb * options.x, 1.0);
}
