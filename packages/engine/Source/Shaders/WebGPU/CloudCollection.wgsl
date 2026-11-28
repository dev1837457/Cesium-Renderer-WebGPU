struct CloudUniforms {
    projection: mat4x4f,
    modelViewRelativeToEye: mat4x4f,
    cameraHigh: vec4f,
    cameraLow: vec4f,
    noiseDimensions: vec4f,
    logDepth: vec4f,
    debug: vec4f,
}

@group(0) @binding(0) var<uniform> uniforms: CloudUniforms;
@group(0) @binding(1) var noiseTexture: texture_2d<f32>;

struct CloudVertex {
    @builtin(position) position: vec4f,
    @location(0) offset: vec2f,
    @location(1) maximumSize: vec3f,
    @location(2) color: vec4f,
    @location(3) sliceBrightness: vec2f,
    @location(4) depthFromNear: f32,
}

fn projectCloud(high: vec4f, low: vec4f, packed: vec4f, sizeSlice: vec4f, color: vec4f, direction: vec2f) -> CloudVertex {
    let offset = direction - vec2f(0.5);
    let relative = translateRelativeToEye(high.xyz, low.xyz, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
    var eye = uniforms.modelViewRelativeToEye * vec4f(relative, 1.0);
    eye = vec4f(eye.xy + vec2f(high.w, low.w) * offset, eye.zw);
    var clip = uniforms.projection * eye;
    let depthFromNear = clip.w - uniforms.logDepth.x + 1.0;
    clip.z = (clip.z + clip.w) * 0.5;
    if packed.x == 0.0 {
        clip = vec4f(2.0, 2.0, 0.0, 1.0);
    }
    return CloudVertex(clip, offset, sizeSlice.xyz, color, vec2f(sizeSlice.w, packed.y), depthFromNear);
}

@vertex fn instanced(
    @location(0) direction: vec2f,
    @location(1) high: vec4f,
    @location(2) low: vec4f,
    @location(3) packed: vec4f,
    @location(4) sizeSlice: vec4f,
    @location(5) color: vec4f,
) -> CloudVertex {
    return projectCloud(high, low, packed, sizeSlice, color, direction);
}

@vertex fn batched(
    @location(0) high: vec4f,
    @location(1) low: vec4f,
    @location(2) packed: vec4f,
    @location(3) sizeSlice: vec4f,
    @location(4) color: vec4f,
) -> CloudVertex {
    return projectCloud(high, low, packed, sizeSlice, color, packed.wz);
}

fn loadVoxel(index: vec3i) -> vec3f {
    let width = i32(uniforms.noiseDimensions.x);
    let slicesPerRow = width / i32(uniforms.noiseDimensions.y);
    let wrapped = ((index % width) + width) % width;
    let pixel = wrapped.xy + width * vec2i(wrapped.z % slicesPerRow, wrapped.z / slicesPerRow);
    return textureLoad(noiseTexture, pixel, 0).rgb;
}

fn sampleNoise(position: vec3f) -> vec3f {
    let centered = position + vec3f(uniforms.noiseDimensions.x * 0.5);
    let interpolation = fract(centered);
    let index = vec3i(floor(centered));
    let x00 = mix(loadVoxel(index), loadVoxel(index + vec3i(1, 0, 0)), interpolation.x);
    let x10 = mix(loadVoxel(index + vec3i(0, 1, 0)), loadVoxel(index + vec3i(1, 1, 0)), interpolation.x);
    let x01 = mix(loadVoxel(index + vec3i(0, 0, 1)), loadVoxel(index + vec3i(1, 0, 1)), interpolation.x);
    let x11 = mix(loadVoxel(index + vec3i(0, 1, 1)), loadVoxel(index + vec3i(1, 1, 1)), interpolation.x);
    return mix(mix(x00, x10, interpolation.y), mix(x01, x11, interpolation.y), interpolation.z);
}

struct CloudIntersection {
    point: vec3f,
    normal: vec3f,
    hit: bool,
}

fn intersectEllipsoid(origin: vec3f, ray: vec3f, scale: vec3f, slice: f32) -> CloudIntersection {
    if any(scale < vec3f(0.01)) {
        return CloudIntersection(vec3f(0.0), vec3f(0.0), false);
    }
    let offset = origin / scale;
    let direction = ray / scale;
    let a = dot(direction, direction);
    let b = dot(offset, direction);
    let c = dot(offset, offset) - 0.25;
    let discriminant = b * b - a * c;
    if discriminant < 0.0 {
        return CloudIntersection(vec3f(0.0), vec3f(0.0), false);
    }
    let root = sqrt(discriminant);
    var distance = (-b - root) / a;
    if distance < 0.0 {
        distance = (-b + root) / a;
    }
    var point = offset + distance * direction;
    if slice >= 0.0 {
        point.z = slice * 0.5 - 0.5;
        if length(point) > 0.5 {
            return CloudIntersection(vec3f(0.0), vec3f(0.0), false);
        }
    }
    let normal = normalize(point);
    return CloudIntersection((point - 0.01 * normal) * scale, normal, true);
}

// Gardner's cloud texture function uses five phase-shifted sine octaves.
fn cloudTexture(point: vec3f) -> f32 {
    var sum = vec2f(0.0);
    var frequency = vec2f(0.6);
    var amplitude = 0.8;
    for (var i = 0; i < 5; i++) {
        let phase = 1.5707963 * sin(frequency.yx * point.yx) + vec2f(3.1415927 * sin(frequency.x * point.z));
        amplitude *= 0.707;
        frequency *= 2.0;
        sum += amplitude * sin(frequency * point.xy + phase) + vec2f(0.6);
    }
    return 0.1 * sum.x * sum.y;
}

fn cloudColor(input: CloudVertex) -> vec4f {
    let debugBillboards = uniforms.debug.x != 0.0;
    let debugEllipsoids = uniforms.debug.y != 0.0;
    if debugBillboards && !debugEllipsoids {
        return vec4f(0.0, 0.5, 0.5, 1.0);
    }
    let scale = 0.82 * input.maximumSize;
    let eye = vec3f(0.0, 0.0, -max(scale.z, 10.0));
    let ray = normalize(vec3f(input.maximumSize.xy * input.offset, 1.0) - eye);
    let intersection = intersectEllipsoid(eye, ray, scale, input.sliceBrightness.x);
    if !intersection.hit {
        if debugBillboards {
            return vec4f(0.0, 0.5, 0.5, 1.0);
        }
        discard;
    }
    if debugEllipsoids {
        return input.sliceBrightness.y * input.color;
    }

    let light = normalize(vec3f(-0.2, 1.0, -0.7));
    let diffuse = clamp(dot(intersection.normal, light), 0.0, 1.0);
    let reflection = dot(light, -ray);
    let specular = reflection * reflection;
    let intensity = 0.5 * (0.6 * (0.75 * diffuse + 0.25 * specular) + 0.4 * cloudTexture(intersection.point)) + 0.5;
    let brightness = intensity * clamp(input.sliceBrightness.y, 0.1, 1.0);
    let noise = sampleNoise(uniforms.noiseDimensions.w * intersection.point);

    let facing = clamp(dot(intersection.normal, -ray), 0.0, 1.0);
    let edge = 0.5 - facing;
    var alpha = 1.3 * (facing * facing * facing - noise.x);
    alpha -= min(edge * noise.y, 0.0);
    alpha -= 0.8 * (edge + 0.25) * noise.z;
    let shading = clamp(mix(1.0 - 0.8 * noise.x * noise.x, 1.0, diffuse * alpha) + 0.2, 0.3, 1.0);
    let color = vec4f(vec3f(mix(0.5, shading * brightness, 1.15)), clamp(alpha, 0.0, 1.0)) * input.color;
    if color.a < 0.01 {
        discard;
    }
    return color;
}

fn cloudDepth(input: CloudVertex) -> f32 {
    if uniforms.logDepth.z == 0.0 {
        return input.position.z;
    }
    if input.depthFromNear < 1.0 || input.depthFromNear > uniforms.logDepth.w {
        discard;
    }
    return clamp(log2(input.depthFromNear) * uniforms.logDepth.y, 0.0, 1.0);
}

struct CloudFragment {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

@fragment fn fragment(input: CloudVertex) -> CloudFragment {
    return CloudFragment(cloudColor(input), cloudDepth(input));
}

@fragment fn oit(input: CloudVertex) -> TranslucencyOutput {
    return encodeTranslucency(cloudColor(input), cloudDepth(input), input.position.z);
}
