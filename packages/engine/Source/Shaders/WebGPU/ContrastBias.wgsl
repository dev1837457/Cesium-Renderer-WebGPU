@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var<uniform> config: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let color = textureSample(colorTexture, colorSampler, uv).rgb;
    let value = max(max(color.r, color.g), color.b);
    let brighter = select(vec3f(config.y), color * (1.0 + config.y / max(value, 0.00001)), value > 0.0);
    let contrast = config.x;
    let factor = 259.0 * (contrast + 255.0) / (255.0 * (259.0 - contrast));
    return vec4f(factor * (brighter - vec3f(0.5)) + vec3f(0.5), 1.0);
}
