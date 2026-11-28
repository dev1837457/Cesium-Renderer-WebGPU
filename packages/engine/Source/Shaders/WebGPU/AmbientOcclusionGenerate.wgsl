struct Uniforms {
    inverseProjection: mat4x4f,
    frustum: vec4f,
    occlusion: vec4f,
    steps: vec4f,
}

@group(0) @binding(0) var depthTexture: texture_depth_2d;
@group(0) @binding(1) var randomTexture: texture_2d<f32>;
@group(0) @binding(2) var<uniform> uniforms: Uniforms;

fn eyeAt(coordinate: vec2i, dimensions: vec2i) -> vec3f {
    let texel = clamp(coordinate, vec2i(0), dimensions - 1);
    let uv = (vec2f(texel) + 0.5) / vec2f(dimensions);
    return toEye(
        uniforms.inverseProjection,
        uniforms.frustum,
        uv,
        textureLoad(depthTexture, texel, 0),
    );
}

@fragment fn main(@builtin(position) fragment: vec4f) -> @location(0) vec4f {
    let dimensions = vec2i(textureDimensions(depthTexture));
    let coordinate = vec2i(fragment.xy);
    let center = eyeAt(coordinate, dimensions);
    let lengthCap = uniforms.occlusion.z;
    let maxDepth = uniforms.frustum.y - lengthCap;
    if -center.z > maxDepth || center.z >= 0.0 {
        return vec4f(1.0);
    }

    let left = center - eyeAt(coordinate - vec2i(1, 0), dimensions);
    let right = eyeAt(coordinate + vec2i(1, 0), dimensions) - center;
    let down = center - eyeAt(coordinate + vec2i(0, 1), dimensions);
    let up = eyeAt(coordinate - vec2i(0, 1), dimensions) - center;
    let dx = select(right, left, length(left) < length(right));
    let dy = select(up, down, length(down) < length(up));
    let normal = cross(dx, dy);
    if length(normal) == 0.0 {
        return vec4f(1.0);
    }
    let directionToNormal = normalize(normal);
    let variance = max(lengthCap * sqrt(-center.z), 0.00001);
    let stepCount = max(1u, u32(uniforms.steps.x));
    let directionCount = max(1u, u32(uniforms.occlusion.w));
    let metersPerPixel = max(min(length(dx), length(dy)), 0.00001);
    let pixelsPerStep = max(1.0, 3.0 * variance / (f32(stepCount) + 1.0) / metersPerPixel);
    let stepLength = pixelsPerStep * metersPerPixel;

    let angleStep = 6.283185307 / f32(directionCount);
    let randomDimensions = vec2i(textureDimensions(randomTexture));
    let noise = textureLoad(randomTexture, coordinate % randomDimensions, 0).r;
    var obscured = 0.0;
    for (var direction = 0u; direction < directionCount; direction++) {
        let angle = (f32(direction) + noise) * angleStep;
        let step = vec2f(cos(angle), sin(angle)) * pixelsPerStep;
        for (var sample = 1u; sample <= stepCount; sample++) {
            let texel = vec2i(floor(fragment.xy + f32(sample) * step));
            if any(texel < vec2i(0)) || any(texel >= dimensions) {
                break;
            }
            let position = eyeAt(texel, dimensions);
            let offset = position - center;
            let distance = length(offset);
            let cosine = dot(directionToNormal, offset / max(distance, 0.00001));
            if cosine > uniforms.occlusion.y && -position.z <= maxDepth {
                let relativeDistance = distance / variance;
                let weight = exp(-0.5 * relativeDistance * relativeDistance) / (2.50662827 * variance);
                obscured += weight * cosine;
            }
        }
    }
    let visibility = 1.0 - clamp(obscured * stepLength / f32(directionCount), 0.0, 1.0);
    return vec4f(vec3f(pow(visibility, uniforms.occlusion.x)), 1.0);
}
