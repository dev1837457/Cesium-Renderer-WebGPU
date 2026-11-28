struct Uniforms {
    modelViewRelativeToEye: mat4x4f,
    projection: mat4x4f,
    cameraHigh: vec4f,
    cameraLow: vec4f,
    viewport: vec4f,
    depth: vec4f,
    options: vec4f,
    color: vec4f,
    secondaryColor: vec4f,
    highlight: vec4f,
}

struct Line {
    widthShowAndDistances: vec4f,
    pickColor: vec4f,
    centerHigh: vec4f,
    centerLowAndRadius: vec4f,
}

struct PolylineVertex {
    LINE_ATTRIBUTES
}

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) distanceAlongLine: f32,
    @location(1) @interpolate(linear) transverse: f32,
    @location(2) @interpolate(flat) pickColor: vec4f,
    @location(3) @interpolate(flat) width: f32,
    @location(4) @interpolate(flat) angle: f32,
    @location(5) logDepth: f32,
    @location(6) positionEC: vec3f,
}

struct FragmentOutput {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var<storage, read> lines: array<Line>;

fn relative(high: vec3f, low: vec3f) -> vec3f {
    return translateRelativeToEye(high, low, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
}

@vertex fn vertex(input: PolylineVertex) -> VertexOutput {
    let spec = input.texCoordExpandAndBatchIndex;
    let line = lines[u32(spec.w)];
    let width = line.widthShowAndDistances.x + 0.5;

    let worldCenter = relative(line.centerHigh.xyz, line.centerLowAndRadius.xyz);
    let radius = line.centerLowAndRadius.w;
    let distanceSquared = select(
        max(0.0, dot(worldCenter, worldCenter) - radius * radius),
        uniforms.options.x,
        uniforms.options.x >= 0.0,
    );
    let nearFar = line.widthShowAndDistances.zw;
    let inRange = distanceSquared >= nearFar.x * nearFar.x && distanceSquared <= nearFar.y * nearFar.y;

    let current = (uniforms.modelViewRelativeToEye * vec4f(LINE_POSITION, 1.0)).xyz;
    let previous = (uniforms.modelViewRelativeToEye * vec4f(PREVIOUS_POSITION, 1.0)).xyz;
    let next = (uniforms.modelViewRelativeToEye * vec4f(NEXT_POSITION, 1.0)).xyz;
    let usePrevious = spec.z < 0.0;
    let join = polylineJoin(
        current, previous, next, usePrevious, spec.y, width,
        uniforms.projection, uniforms.viewport.xyz, uniforms.depth.x,
    );
    var clip = join.clip;
    if uniforms.depth.w != 0.0 {
        clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
    }
    clip.z = (clip.z + clip.w) * 0.5;
    if !join.visible || !inRange || line.widthShowAndDistances.y == 0.0 || width < 1.0 {
        clip = vec4f(2.0, 2.0, 0.0, 1.0);
    }

    let angle = atan2(join.direction.x, join.direction.y) - 1.570796327;
    return VertexOutput(
        clip, spec.x, clamp(spec.y, 0.0, 1.0), line.pickColor, width,
        floor(angle / 0.7853981634 + 0.5) * 0.7853981634,
        -join.eye.z - uniforms.depth.x + 1.0,
        join.eye,
    );
}

fn material(input: VertexOutput) -> vec4f {
    let uv = vec2f(input.distanceAlongLine, input.transverse);
    let color = SAMPLE_POLYLINE_MATERIAL;
    return color * uniforms.highlight;
}

fn depthAt(input: VertexOutput) -> f32 {
    if uniforms.depth.w == 0.0 {
        return input.position.z;
    }
    if input.logDepth < 1.0 || input.logDepth > uniforms.depth.y {
        discard;
    }
    return log2(input.logDepth) * uniforms.depth.z;
}

fn fragmentColorOutput(input: VertexOutput) -> FragmentOutput {
    let color = material(input);
    if color.a < 0.005 {
        discard;
    }
    return FragmentOutput(color, depthAt(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
    if material(input).a < 0.005 {
        discard;
    }
    return FragmentOutput(input.pickColor, depthAt(input));
}

@fragment fn fragment(input: VertexOutput) -> FragmentOutput {
    return fragmentColorOutput(input);
}

@fragment fn oit(input: VertexOutput) -> TranslucencyOutput {
    let output = fragmentColorOutput(input);
    return encodeTranslucency(output.color, output.depth, input.position.z);
}
