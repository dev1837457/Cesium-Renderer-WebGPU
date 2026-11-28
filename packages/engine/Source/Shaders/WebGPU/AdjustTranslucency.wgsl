struct Output {
    @location(0) accumulation: vec4f,
    @location(1) weight: vec4f,
}
@group(0) @binding(0) var depthTexture: texture_depth_2d;

@fragment fn main(@builtin(position) position: vec4f) -> Output {
    if textureLoad(depthTexture, vec2i(position.xy), 0) >= 1.0 {
        discard;
    }
    return Output(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
}
