struct Uniforms {
    modelViewProjection: mat4x4f,
    modelView: mat4x4f,
    normal: mat3x3f,
    pickColor: vec4f,
    color: vec4f,
    modelColor: vec4f,
    viewportAndPattern: vec4f,
    depth: vec4f,
    line: vec4f,
    EDGE_EXAGGERATION_UNIFORMS
}

struct EdgeVertex {
    EDGE_ATTRIBUTES
}

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) @interpolate(flat) color: vec4f,
    @location(1) @interpolate(flat) kind: f32,
    @location(2) eyeDepth: f32,
    @location(3) @interpolate(linear) distanceAlongLine: f32,
    @location(4) @interpolate(flat) featureId: u32,
}

struct FragmentOutput {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

struct EdgeAttachments {
    @location(0) color: vec4f,
    @location(1) id: vec4f,
    @location(2) depth: vec4f,
    @builtin(frag_depth) logDepth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

@vertex fn vertex(input: EdgeVertex) -> VertexOutput {
    var eye = uniforms.modelView * vec4f(input.position, 1.0);
    var otherEye = uniforms.modelView * vec4f(input.other, 1.0);
    var clip = uniforms.modelViewProjection * vec4f(input.position, 1.0);
    var otherClip = uniforms.modelViewProjection * vec4f(input.other, 1.0);
    EDGE_EXAGGERATION_POSITIONS
    let dimensions = uniforms.viewportAndPattern.xy;
    let screen = (clip.xy / clip.w * 0.5 + 0.5) * dimensions;
    let otherScreen = (otherClip.xy / otherClip.w * 0.5 + 0.5) * dimensions;
    var direction = otherScreen - screen;
    if direction.x < 0.0 || (abs(direction.x) < 0.001 && direction.y < 0.0) {
        direction = -direction;
    }
    let perpendicular = vec2f(-direction.y, direction.x) / max(length(direction), 0.000001);
    let distance = EDGE_DISTANCE;
    var kind = round(input.edgeType * 255.0);
    if kind == 1.0 {
        let normalA = normalize(uniforms.normal * input.normalA);
        let normalB = normalize(uniforms.normal * input.normalB);
        let toEye = normalize(-eye.xyz);
        let otherToEye = normalize(-otherEye.xyz);
        if dot(normalA, toEye) * dot(normalB, toEye) > 0.00025 ||
            dot(normalA, otherToEye) * dot(normalB, otherToEye) > 0.00025 {
            kind = 0.0;
        }
    }

    if uniforms.depth.w != 0.0 {
        clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
    }
    let offset = perpendicular * (input.side * uniforms.viewportAndPattern.z) * clip.w / dimensions;
    clip = vec4f(clip.xy + offset, (clip.z + clip.w) * 0.5, clip.w);
    let color = EDGE_COLOR;
    return VertexOutput(clip, color * uniforms.modelColor, kind, -eye.z, distance, EDGE_FEATURE_ID);
}

fn checkLine(input: VertexOutput) {
    let bit = u32(floor(input.distanceAlongLine)) & 15u;
    if input.kind < 0.5 || input.color.a <= 0.0 ||
        (u32(uniforms.viewportAndPattern.w) & (1u << bit)) == 0u {
        discard;
    }
}

fn depthAt(input: VertexOutput) -> f32 {
    if uniforms.depth.w == 0.0 {
        return input.position.z;
    }
    let depth = input.eyeDepth - uniforms.depth.x + 1.0;
    if depth < 1.0 || depth > uniforms.depth.y {
        discard;
    }
    return log2(depth) * uniforms.depth.z;
}

@fragment fn edge(input: VertexOutput) -> FragmentOutput {
    checkLine(input);
    return FragmentOutput(input.color, depthAt(input));
}

@fragment fn edgeMrt(input: VertexOutput) -> EdgeAttachments {
    checkLine(input);
    let depth = input.position.z;
    let packed = fract(depth * vec4f(1.0, 255.0, 65025.0, 16581375.0));
    let packedDepth = packed - packed.yzww * vec4f(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
    let id = select(0u, input.featureId, input.featureId <= 0xffffffu);
    let bytes = vec3u(id & 255u, (id >> 8u) & 255u, id >> 16u);
    let edgeInfo = vec4f(input.kind, vec3f(bytes)) / 255.0;
    return EdgeAttachments(input.color, edgeInfo, packedDepth, depthAt(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
    checkLine(input);
    return FragmentOutput(uniforms.pickColor, depthAt(input));
}

@fragment fn snap(input: VertexOutput) -> FragmentOutput {
    checkLine(input);
    let bytes = vec4u(round(uniforms.pickColor * 255.0));
    let low = bytes.r | (bytes.g << 8u);
    let high = bytes.b | (bytes.a << 8u);
    return FragmentOutput(vec4f(f32(low), f32(high), 1.0, input.eyeDepth), depthAt(input));
}
