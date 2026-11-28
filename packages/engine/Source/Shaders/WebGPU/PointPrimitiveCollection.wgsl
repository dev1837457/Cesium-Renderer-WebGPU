struct Uniforms {
    projection: mat4x4f,
    modelViewRelativeToEye: mat4x4f,
    cameraHigh: vec4f,
    cameraLow: vec4f,
    viewport: vec4f,
    depth: vec4f,
    logarithmicDepth: vec4f,
}

struct Point {
    @location(0) highAndSize: vec4f,
    @location(1) lowAndOutline: vec4f,
    @location(2) colors: vec4f,
    @location(3) translucency: vec4f,
    @location(4) scale: vec4f,
    @location(5) distancesAndSplit: vec4f,
}

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) offset: vec2f,
    @location(1) @interpolate(flat) color: vec4f,
    @location(2) @interpolate(flat) outline: vec4f,
    @location(3) @interpolate(flat) pickColor: vec4f,
    @location(4) @interpolate(flat) shape: vec4f,
}

struct FragmentOutput {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

fn unpackRgb(encoding: f32) -> vec3f {
    let packed = u32(encoding);
    return vec3f(f32(packed >> 16u), f32((packed >> 8u) & 255u), f32(packed & 255u)) / 255.0;
}

@vertex fn vertex(point: Point, @builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
    let corners = array<vec2f, 6>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
        vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    );
    let corner = corners[vertexIndex];
    let relative = translateRelativeToEye(point.highAndSize.xyz, point.lowAndOutline.xyz, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
    let eye = uniforms.modelViewRelativeToEye * vec4f(relative, 1.0);
    let eyeDistanceSquared = select(
        dot(eye.xyz, eye.xyz), uniforms.depth.y, uniforms.depth.y >= 0.0,
    );

    let alphas = unpackRgb(point.colors.w);
    let packedShowAndAlpha = u32(point.translucency.x);
    let opacity = distanceScale(
        vec4f(point.translucency.z, f32(packedShowAndAlpha & 255u) / 255.0,
              point.translucency.w, point.translucency.y / 255.0),
        eyeDistanceSquared,
    );
    let size = point.highAndSize.w + 2.0 * point.lowAndOutline.w;
    let scaledSize = size * uniforms.viewport.z * distanceScale(point.scale, eyeDistanceSquared);
    let paddedSize = max(1.0, scaledSize + 3.0);
    let inner = point.highAndSize.w / max(size, 0.000001);

    var clip = uniforms.projection * eye;
    let clipInDepth = clip.w > 0.0 && clip.z >= -clip.w && clip.z <= clip.w;
    var fromNearPlusOne = clip.w - uniforms.depth.z + 1.0;
    let disableDepth = select(uniforms.depth.x, point.distancesAndSplit.z, point.distancesAndSplit.z != 0.0);
    if clipInDepth && (disableDepth < 0.0 || (eyeDistanceSquared > 0.0 && eyeDistanceSquared < disableDepth)) {
        clip.z = -clip.w;
        fromNearPlusOne = 1.0;
    }
    if uniforms.logarithmicDepth.y != 0.0 {
        clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
    }
    clip = vec4f(
        clip.xy + corner * (paddedSize / uniforms.viewport.xy) * clip.w,
        (clip.z + clip.w) * 0.5,
        clip.w,
    );
    if (packedShowAndAlpha >> 8u) == 0u || scaledSize <= 0.0 || opacity < 0.004 ||
        eyeDistanceSquared < point.distancesAndSplit.x || eyeDistanceSquared > point.distancesAndSplit.y {
        clip = vec4f(2.0, 2.0, 0.0, 1.0);
    }

    return VertexOutput(
        clip,
        corner * 0.5,
        vec4f(unpackRgb(point.colors.x), alphas.x * opacity),
        vec4f(unpackRgb(point.colors.y), alphas.y * opacity),
        vec4f(unpackRgb(point.colors.z), alphas.z),
        vec4f(inner, 2.0 / paddedSize, point.distancesAndSplit.w, fromNearPlusOne),
    );
}

fn pointColor(input: VertexOutput) -> vec4f {
    if (input.shape.z < 0.0 && input.position.x > uniforms.viewport.w) ||
        (input.shape.z > 0.0 && input.position.x < uniforms.viewport.w) {
        discard;
    }
    let distance = length(input.offset);
    let maxDistance = max(0.0, 0.5 - input.shape.y);
    let circle = 1.0 - smoothstep(maxDistance, 0.5, distance);
    let inner = input.shape.x;
    let fill = select(0.0, 1.0 - smoothstep(maxDistance * inner, 0.5 * inner, distance), inner > 0.0);
    let color = mix(input.outline, input.color, fill);
    return vec4f(color.rgb, color.a * circle);
}

fn pointDepth(input: VertexOutput) -> f32 {
    if uniforms.logarithmicDepth.y == 0.0 {
        return input.position.z;
    }
    let depth = input.shape.w;
    if depth < 1.0 || depth > uniforms.depth.w {
        discard;
    }
    return log2(depth) * uniforms.logarithmicDepth.x;
}

fn fragmentColorOutput(input: VertexOutput) -> FragmentOutput {
    let color = pointColor(input);
    if color.a < 0.005 {
        discard;
    }
    return FragmentOutput(color, pointDepth(input));
}

@fragment fn opaque(input: VertexOutput) -> FragmentOutput {
    let color = pointColor(input);
    if color.a < 0.995 {
        discard;
    }
    return FragmentOutput(color, pointDepth(input));
}

fn translucentColorOutput(input: VertexOutput) -> FragmentOutput {
    let color = pointColor(input);
    if color.a < 0.005 || color.a >= 0.995 {
        discard;
    }
    return FragmentOutput(color, pointDepth(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
    if pointColor(input).a < 0.005 {
        discard;
    }
    return FragmentOutput(input.pickColor, pointDepth(input));
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
    return fragmentColorOutput(input);
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
    let output = fragmentColorOutput(input);
    return encodeTranslucency(output.color, output.depth, input.position.z);
}

@fragment fn translucent(input: VertexOutput) -> FragmentOutput {
    return translucentColorOutput(input);
}

@fragment fn oitTranslucent(input: VertexOutput) -> TranslucencyOutput {
    let output = translucentColorOutput(input);
    return encodeTranslucency(output.color, output.depth, input.position.z);
}
