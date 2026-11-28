struct Uniforms {
    frustum: vec4f,
    parameters: vec4f,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var depthTexture: texture_depth_2d;
@group(0) @binding(2) var<uniform> uniforms: Uniforms;

fn eyeDistance(depth: f32) -> f32 {
    let near = uniforms.frustum.x;
    let far = uniforms.frustum.y;
    if uniforms.frustum.w != 0.0 {
        return near + exp2(depth * uniforms.frustum.z) - 1.0;
    }
    if uniforms.parameters.z != 0.0 {
        return mix(near, far, depth);
    }
    return near * far / max(far - depth * (far - near), 0.000001);
}

fn neighborContribution(pixel: vec2i, direction: vec2i, center: f32) -> vec2f {
    let radius = max(uniforms.parameters.x, 0.0);
    let limit = vec2i(textureDimensions(depthTexture)) - vec2i(1);
    let nearPixel = clamp(pixel + direction * i32(floor(radius)), vec2i(0), limit);
    let farPixel = clamp(pixel + direction * i32(ceil(radius)), vec2i(0), limit);
    let nearDepth = textureLoad(depthTexture, nearPixel, 0);
    let farDepth = textureLoad(depthTexture, farPixel, 0);
    if nearDepth >= 1.0 || farDepth >= 1.0 {
        return vec2f(0.0);
    }
    let distance = eyeDistance(mix(nearDepth, farDepth, fract(radius)));
    return vec2f(max(0.0, center - log2(max(distance, 0.000001))), 1.0);
}

struct Output {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

@fragment fn main(@builtin(position) position: vec4f) -> Output {
    let pixel = vec2i(position.xy);
    let depth = textureLoad(depthTexture, pixel, 0);
    if depth >= 1.0 {
        discard;
    }
    let color = textureLoad(colorTexture, pixel, 0);
    let center = log2(max(eyeDistance(depth), 0.000001));
    let response =
        neighborContribution(pixel, vec2i(-1, 0), center) +
        neighborContribution(pixel, vec2i(1, 0), center) +
        neighborContribution(pixel, vec2i(0, -1), center) +
        neighborContribution(pixel, vec2i(0, 1), center);
    let shade = exp(-response.x / max(1.0, response.y) * 300.0 * uniforms.parameters.y);
    return Output(vec4f(color.rgb * shade, color.a), depth);
}
