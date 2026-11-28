@group(0) @binding(0) var glowTexture: texture_2d<f32>;
@group(0) @binding(1) var glowSampler: sampler;
@group(0) @binding(2) var sceneTexture: texture_2d<f32>;
@group(0) @binding(3) var sceneSampler: sampler;
@group(0) @binding(4) var<uniform> glow: vec4f;

@fragment fn main(
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
) -> @location(0) vec4f {
    let color = textureSample(sceneTexture, sceneSampler, uv);
    let bloom = textureSample(glowTexture, glowSampler, uv);
    let bottomLeftPosition = vec2f(position.x, f32(textureDimensions(sceneTexture).y) - position.y);
    let distance = length(bottomLeftPosition - glow.xy) / max(glow.z, 1.0);
    return color + bloom * (1.0 - smoothstep(0.5, 0.8, distance));
}
