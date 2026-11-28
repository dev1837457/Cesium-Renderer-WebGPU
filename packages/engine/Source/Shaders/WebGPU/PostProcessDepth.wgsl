fn toEye(
    inverseProjection: mat4x4f,
    frustum: vec4f,
    uv: vec2f,
    recordedDepth: f32,
) -> vec3f {
    var depth = recordedDepth;
    if frustum.w != 0.0 && depth < 1.0 {
        let distance = exp2(depth * frustum.z) - 1.0 + frustum.x;
        depth = frustum.y * (1.0 - frustum.x / distance) / (frustum.y - frustum.x);
    }
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let eye = inverseProjection * vec4f(ndc, depth * 2.0 - 1.0, 1.0);
    if depth >= 1.0 && abs(eye.w) < 0.00000001 {
        return vec3f(eye.xy, -frustum.y);
    }
    return eye.xyz / eye.w;
}
