struct Blur {
    delta: f32,
    sigma: f32,
    direction: f32,
    padding: f32,
    step: vec2f,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var<uniform> blur: Blur;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let step = vec2f(1.0 - blur.direction, blur.direction) * blur.step;
    let sigma = max(blur.sigma, 0.00001);
    let ratio = exp(-0.5 * blur.delta * blur.delta / (sigma * sigma));
    var weight = 1.0 / (2.50662827 * sigma);
    var multiplier = ratio;
    var result = textureSample(colorTexture, colorSampler, uv) * weight;
    for (var sample = 1; sample < 8; sample++) {
        weight *= multiplier;
        multiplier *= ratio * ratio;
        let offset = f32(sample) * step;
        result += weight * (textureSample(colorTexture, colorSampler, uv - offset) +
                            textureSample(colorTexture, colorSampler, uv + offset));
    }
    return result;
}
