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
    @location(0) positionHigh: vec3f,
    @location(1) positionLow: vec3f,
    @location(6) sizeAndOutline: vec2f,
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

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

fn unpackRgb(encoding: f32) -> vec3f {
    let packed = u32(encoding);
    return vec3f(f32(packed >> 16u), f32((packed >> 8u) & 255u), f32(packed & 255u)) / 255.0;
}

@vertex fn vertex(point: Point, @builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
    let corners = array<vec2f, 4>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0),
    );
    let corner = corners[vertexIndex];
    let relative = translateRelativeToEye(point.positionHigh, point.positionLow, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
    let eye = uniforms.modelViewRelativeToEye * vec4f(relative, 1.0);
    var eyeDistanceSquared = 0.0;
    if HAS_DISTANCE_OPTIONS || uniforms.depth.x > 0.0 {
        eyeDistanceSquared = select(
            dot(eye.xyz, eye.xyz), uniforms.depth.y, uniforms.depth.y >= 0.0,
        );
    }

    let alphas = unpackRgb(point.colors.w);
    let packedShowAndAlpha = u32(point.translucency.x);
    let size = point.sizeAndOutline.x + 2.0 * point.sizeAndOutline.y;
    var opacity = 1.0;
    var scaledSize = size * uniforms.viewport.z;
    var disableDepth = uniforms.depth.x;
    var hiddenByDistance = false;
    var splitDirection = 0.0;
    if HAS_DISTANCE_OPTIONS {
        opacity = distanceScale(
            vec4f(point.translucency.z, f32(packedShowAndAlpha & 255u) / 255.0,
                  point.translucency.w, point.translucency.y / 255.0),
            eyeDistanceSquared,
        );
        scaledSize *= distanceScale(point.scale, eyeDistanceSquared);
        disableDepth = select(disableDepth, point.distancesAndSplit.z, point.distancesAndSplit.z != 0.0);
        hiddenByDistance = eyeDistanceSquared < point.distancesAndSplit.x || eyeDistanceSquared > point.distancesAndSplit.y;
        splitDirection = point.distancesAndSplit.w;
    }
    let paddedSize = max(1.0, scaledSize + 3.0);
    let inner = point.sizeAndOutline.x / max(size, 0.000001);

    var clip = uniforms.projection * eye;
    let clipInDepth = clip.w > 0.0 && clip.z >= -clip.w && clip.z <= clip.w;
    var fromNearPlusOne = clip.w - uniforms.depth.z + 1.0;
    if clipInDepth && (disableDepth < 0.0 || (eyeDistanceSquared > 0.0 && eyeDistanceSquared < disableDepth)) {
        clip.z = -clip.w;
        fromNearPlusOne = 1.0;
    }
    let useLogDepth = uniforms.logarithmicDepth.y != 0.0;
    let projectedZ = select(clip.z, clamp(clip.z, -abs(clip.w), abs(clip.w)), useLogDepth);
    let windowZ = (projectedZ + clip.w) * 0.5;
    let validDepth = !useLogDepth || (fromNearPlusOne >= 1.0 && fromNearPlusOne <= uniforms.depth.w);
    let windowDepth = windowZ / select(clip.w, 1.0, clip.w == 0.0);
    var nativeZ = windowZ;
    if useLogDepth && validDepth {
        // Both triangles have constant depth. Set it in the vertex stage so
        // depth testing can reject occluded fragments before shading them.
        nativeZ = log2(fromNearPlusOne) * uniforms.logarithmicDepth.x * clip.w;
    }
    clip = vec4f(
        clip.xy + corner * (paddedSize / uniforms.viewport.xy) * clip.w,
        nativeZ,
        clip.w,
    );
    if !validDepth || (packedShowAndAlpha >> 8u) == 0u || (alphas.x == 0.0 && alphas.y == 0.0) ||
       scaledSize <= 0.0 || opacity < 0.004 ||
        hiddenByDistance {
        clip = vec4f(2.0, 2.0, 0.0, 1.0);
    }

    return VertexOutput(
        clip,
        corner * 0.5,
        vec4f(unpackRgb(point.colors.x), alphas.x * opacity),
        vec4f(unpackRgb(point.colors.y), alphas.y * opacity),
        vec4f(unpackRgb(point.colors.z), alphas.z),
        vec4f(inner, 2.0 / paddedSize, splitDirection, windowDepth),
    );
}

fn pointColor(input: VertexOutput) -> vec4f {
    if HAS_DISTANCE_OPTIONS && ((input.shape.z < 0.0 && input.position.x > uniforms.viewport.w) ||
        (input.shape.z > 0.0 && input.position.x < uniforms.viewport.w)) {
        discard;
    }
    let distance = length(input.offset);
    let maxDistance = max(0.0, 0.5 - input.shape.y);
    let circle = 1.0 - smoothstep(maxDistance, 0.5, distance);
    let inner = input.shape.x;
    var fill = circle;
    if inner != 1.0 {
        fill = select(0.0, 1.0 - smoothstep(maxDistance * inner, 0.5 * inner, distance), inner > 0.0);
    }
    let color = mix(input.outline, input.color, fill);
    return vec4f(color.rgb, color.a * circle);
}

fn fragmentColor(input: VertexOutput) -> vec4f {
    let color = pointColor(input);
    if color.a < 0.005 {
        discard;
    }
    return color;
}

@fragment fn opaque(input: VertexOutput) -> @location(0) vec4f {
    let color = pointColor(input);
    if color.a < 0.995 {
        discard;
    }
    return color;
}

fn translucentColor(input: VertexOutput) -> vec4f {
    let color = pointColor(input);
    if color.a < 0.005 || color.a >= 0.995 {
        discard;
    }
    return color;
}

// Match the color passes for coplanar primitives. Replaying the entire
// sprite in both passes lets the last point overwrite an overlapping rim.
@fragment fn pickOpaque(input: VertexOutput) -> @location(0) vec4f {
    if pointColor(input).a < 0.995 {
        discard;
    }
    return input.pickColor;
}

@fragment fn pickTranslucent(input: VertexOutput) -> @location(0) vec4f {
    let alpha = pointColor(input).a;
    if alpha <= 0.0 || alpha >= 0.995 {
        discard;
    }
    return input.pickColor;
}

@fragment fn pick(input: VertexOutput) -> @location(0) vec4f {
    if pointColor(input).a < 0.005 {
        discard;
    }
    return input.pickColor;
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
    return fragmentColor(input);
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
    return encodeTranslucency(fragmentColor(input), input.position.z, input.shape.w);
}

@fragment fn translucent(input: VertexOutput) -> @location(0) vec4f {
    return translucentColor(input);
}

@fragment fn oitTranslucent(input: VertexOutput) -> TranslucencyOutput {
    return encodeTranslucency(translucentColor(input), input.position.z, input.shape.w);
}
