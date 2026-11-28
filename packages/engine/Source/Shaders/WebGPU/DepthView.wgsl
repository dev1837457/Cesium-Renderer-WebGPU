@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var<uniform> frustum: vec4f;

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
    var depth = textureLoad(depthTexture, vec2i(position.xy), 0);
    if frustum.w != 0.0 && depth < 1.0 {
        let eyeDepth = exp2(depth * frustum.z) - 1.0 + frustum.x;
        depth = frustum.y * (1.0 - frustum.x / eyeDepth) / (frustum.y - frustum.x);
    }
    return vec4f(vec3f(depth), 1.0);
}
