@group(0) @binding(0) var opaqueTexture: texture_2d<f32>;
@group(0) @binding(1) var accumulationTexture: texture_2d<f32>;
@group(0) @binding(2) var weightTexture: texture_2d<f32>;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let coordinate = vec2i(position.xy);
    let opaque = textureLoad(opaqueTexture, coordinate, 0);
    let accumulation = textureLoad(accumulationTexture, coordinate, 0);
    let sum = textureLoad(weightTexture, coordinate, 0).r;
    let translucency = clamp(accumulation.a, 0.0, 1.0);
    let translucentColor = accumulation.rgb / max(sum, 0.00001);
    return vec4f(
        mix(translucentColor, opaque.rgb, translucency),
        1.0 - translucency * (1.0 - opaque.a),
    );
}
