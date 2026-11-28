@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var<uniform> options: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let offset = uv + vec2f(sin(options.x));
    let noise = fract(sin(dot(offset, vec2f(12.9898, 78.233))) * 43758.5453);
    let green = textureSample(colorTexture, colorSampler, uv).g;
    return vec4f(0.0, green + max(noise, 0.025) * 0.1, 0.0, 1.0);
}
