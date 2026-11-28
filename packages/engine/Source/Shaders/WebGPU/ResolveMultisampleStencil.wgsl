@group(0) @binding(0) var sourceDepth: texture_depth_multisampled_2d;
@group(0) @binding(1) var sourceStencil: texture_multisampled_2d<u32>;
@group(0) @binding(2) var<uniform> mask: vec4u;

@fragment fn main(@builtin(position) position: vec4f) {
    let pixel = vec2i(position.xy);
    var nearestSample = 0;
    var nearestDepth = textureLoad(sourceDepth, pixel, 0);
    for (var sample = 1; sample < 4; sample++) {
        let depth = textureLoad(sourceDepth, pixel, sample);
        if depth < nearestDepth {
            nearestDepth = depth;
            nearestSample = sample;
        }
    }
    if (textureLoad(sourceStencil, pixel, nearestSample).r & mask.x) == 0u {
        discard;
    }
}
