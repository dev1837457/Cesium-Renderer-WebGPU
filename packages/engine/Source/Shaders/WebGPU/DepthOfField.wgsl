struct Uniforms {
    inverseProjection: mat4x4f,
    frustum: vec4f,
    focus: vec4f,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var blurTexture: texture_2d<f32>;
@group(0) @binding(3) var blurSampler: sampler;
@group(0) @binding(4) var depthTexture: texture_depth_2d;
@group(0) @binding(5) var<uniform> uniforms: Uniforms;

@fragment fn main(
    @location(0) uv: vec2f,
    @builtin(position) position: vec4f,
) -> @location(0) vec4f {
    let storedDepth = textureLoad(depthTexture, vec2i(position.xy), 0);
    let eye = toEye(uniforms.inverseProjection, uniforms.frustum, uv, storedDepth);
    let focalDistance = uniforms.focus.x;
    let depth = -eye.z;
    let nearBlur = (focalDistance - depth) / max(focalDistance - uniforms.frustum.x, 0.00001);
    let farBlur = pow(clamp((depth - focalDistance) / max(uniforms.frustum.y - focalDistance, 0.00001), 0.0, 1.0), 0.1);
    let blur = clamp(select(farBlur, nearBlur, depth < focalDistance), 0.0, 1.0);
    return mix(textureSample(colorTexture, colorSampler, uv), textureSample(blurTexture, blurSampler, uv), blur);
}
