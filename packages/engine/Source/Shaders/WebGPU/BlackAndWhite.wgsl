@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
SELECTION_BINDINGS
@group(0) @binding(PARAMETER_BINDING) var<uniform> options: vec4f;

@fragment fn main(
    @location(0) uv: vec2f,
    @builtin(position) position: vec4f,
) -> @location(0) vec4f {
    let rgb = textureSample(colorTexture, colorSampler, uv).rgb;
    SELECTION_TEST
    let luminance = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
    let gradations = max(options.x, 1.0);
    let brightness = floor(luminance * gradations) / gradations;
    return vec4f(vec3f(brightness), 1.0);
}
