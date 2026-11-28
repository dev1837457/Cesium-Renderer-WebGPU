@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var<uniform> parameters: vec4f;

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let color = textureSample(colorTexture, colorSampler, uv).rgb;
    let luminance = dot(color, vec3f(0.2126, 0.7152, 0.0722));
    let averageLuminance = max(parameters.x, 0.00001);
    let key = max(0.0, 1.5 - (1.5 / (averageLuminance * 0.1 + 1.0))) + 0.1;
    let brightLum = max(key * luminance / averageLuminance - parameters.y, 0.0);
    let brightness = brightLum / max(parameters.z + brightLum, 0.00001);
    return vec4f(color * (brightness / max(luminance, 0.00001)), 1.0);
}
