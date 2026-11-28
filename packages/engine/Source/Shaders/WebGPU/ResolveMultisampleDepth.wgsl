@group(0) @binding(0) var depthTexture: texture_depth_multisampled_2d;

@fragment fn main(@builtin(position) position: vec4f) -> @builtin(frag_depth) f32 {
    let coordinates = vec2i(position.xy);
    var depth = 1.0;
    for (var sample = 0; sample < 4; sample++) {
        depth = min(depth, textureLoad(depthTexture, coordinates, sample));
    }
    return depth;
}
