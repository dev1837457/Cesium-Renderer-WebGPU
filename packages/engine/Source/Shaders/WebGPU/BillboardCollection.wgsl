struct Uniforms {
    projection: mat4x4f,
    modelViewRelativeToEye: mat4x4f,
    modelView3D: mat4x4f,
    cameraHigh: vec4f,
    cameraLow: vec4f,
    viewport: vec4f,
    logarithmicDepth: vec4f,
    parameters: vec4f,
    highlight: vec4f,
    batch: vec4f,
}

struct Billboard {
    @location(0) corner: vec2f,
    @location(1) positionHigh: vec3f,
    @location(2) positionLow: vec3f,
    @location(14) scaleAndRotation: vec2f,
    @location(3) compressed0: vec4f,
    @location(4) compressed1: vec4f,
    @location(5) compressed2: vec4f,
    @location(6) eyeOffset: vec4f,
    @location(7) scaleByDistance: vec4f,
    @location(8) pixelOffsetScale: vec4f,
    @location(9) distances: vec4f,
    @location(13) splitDirection: f32,
    SDF_ATTRIBUTE
    BATCH_ATTRIBUTE
}

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) @interpolate(flat) color: vec4f,
    @location(2) @interpolate(flat) pickColor: vec4f,
    @location(3) @interpolate(flat) outline: vec4f,
    @location(4) @interpolate(flat) parameters: vec3f,
    BATCH_VARYING
}

struct FragmentOutput {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var atlasSampler: sampler;
BATCH_TEXTURE

fn unpackRgb(encoding: f32) -> vec3f {
    let packed = u32(encoding);
    return vec3f(f32(packed >> 16u), f32((packed >> 8u) & 255u), f32(packed & 255u)) / 255.0;
}

@vertex fn vertex(input: Billboard) -> VertexOutput {
    let offsets = vec3u(input.compressed0.xyz);
    let style = vec3u(vec3f(input.compressed1.xy, input.compressed2.w));
    let flags = u32(input.compressed2.z);
    let origin = vec2f(f32((offsets.x >> 5u) & 3u), f32((offsets.x >> 3u) & 3u)) - 1.0;
    let visible = ((offsets.x >> 2u) & 1u) != 0u && (flags >> 16u) != 0u;
    let pixelOffset = vec2f(f32(offsets.x >> 7u) - 32768.0, 32768.0 - f32(offsets.y >> 8u));
    let translation = vec2f(
        f32(offsets.z >> 8u) - 32768.0,
        f32(((offsets.y & 255u) << 8u) | (offsets.z & 255u)) - 32768.0,
    ) * 0.25;

    let relative = translateRelativeToEye(input.positionHigh, input.positionLow, uniforms.cameraHigh.xyz, uniforms.cameraLow.xyz);
    var eye = uniforms.modelViewRelativeToEye * vec4f(relative, 1.0);
    var eyePosition = eye.xyz + vec3f(input.eyeOffset.xy, 0.0);
    if input.eyeOffset.z != 0.0 {
        eyePosition += normalize(eye).xyz * input.eyeOffset.z;
    }
    eye = vec4f(eyePosition, eye.w);
    let distance = select(dot(eye.xyz, eye.xyz), uniforms.parameters.y, uniforms.parameters.y >= 0.0);
    let scale = distanceScale(input.scaleByDistance, distance);
    let opacity = distanceScale(
        vec4f(input.compressed1.z, f32(style.x & 255u) / 255.0,
              input.compressed1.w, f32(style.y & 255u) / 255.0),
        distance,
    );

    let imageSize = vec2f(f32(style.x >> 8u), f32(style.z >> 2u));
    let halfSize = imageSize * input.scaleAndRotation.x * scale * 0.5;
    let local = halfSize * (input.corner * 2.0 - 1.0);
    var angle = input.scaleAndRotation.y;
    if (flags & 1u) != 0u {
        let axis = octDecodePacked(style.y >> 8u);
        let projected = (uniforms.modelView3D * vec4f(axis, 0.0)).xy;
        let norm = max(dot(projected, projected), 0.000001);
        angle += sign(-projected.x) * acos(clamp(sign(projected.y) * projected.y * projected.y / norm, -1.0, 1.0));
    }
    var rotated = local;
    if angle != 0.0 {
        let sine = sin(angle);
        let cosine = cos(angle);
        let rotation = mat2x2f(vec2f(cosine, sine), vec2f(-sine, cosine));
        rotated = rotation * local;
    }
    let sizeOffset = origin * abs(halfSize) + rotated;
    let sizeInMeters = (flags & 2u) != 0u;
    if sizeInMeters {
        eye = vec4f(eye.xy + sizeOffset, eye.zw);
    }
    let screenOffset = select(sizeOffset, vec2f(0.0), sizeInMeters) +
        translation * scale + pixelOffset * distanceScale(input.pixelOffsetScale, distance);
    var clip = uniforms.projection * eye;
    clip = vec4f(clip.xy + (2.0 * uniforms.viewport.z / uniforms.viewport.xy) * screenOffset * clip.w, clip.zw);

    let configuredDepth = input.distances.z;
    let disableDepth = select(uniforms.parameters.x, configuredDepth, configuredDepth != 0.0);
    var fromNear = clip.w - uniforms.logarithmicDepth.x + 1.0;
    if clip.w > 0.0 && abs(clip.z) <= clip.w &&
        (disableDepth < 0.0 || (distance > 0.0 && distance < disableDepth)) {
        clip.z = -clip.w;
        fromNear = 1.0;
    }
    if uniforms.logarithmicDepth.w != 0.0 {
        clip.z = clamp(clip.z, -abs(clip.w), abs(clip.w));
    }
    clip.z = (clip.z + clip.w) * 0.5;
    if !visible || scale == 0.0 || opacity == 0.0 || distance < input.distances.x || distance > input.distances.y {
        clip = vec4f(2.0, 2.0, 0.0, 1.0);
    }

    let atlasSize = uniforms.batch.yz;
    let packedOrigin = unpackUV(input.compressed0.w);
    let packedRange = unpackUV(input.eyeOffset.w);
    // The atlas rectangles are stored in whole texels before packing.
    let originUv = select(packedOrigin, round(packedOrigin * atlasSize) / atlasSize, atlasSize <= vec2f(2048.0));
    let rangeUv = select(packedRange, round(packedRange * atlasSize) / atlasSize, atlasSize <= vec2f(2048.0));
    let uv = originUv + input.corner * rangeUv;
    let sdf = SDF_DATA;
    let outline = u32(sdf.y);
    return VertexOutput(
        clip,
        vec2f(uv.x, 1.0 - uv.y),
        vec4f(unpackRgb(input.compressed2.x), f32(flags >> 16u) * (opacity / 255.0)),
        vec4f(unpackRgb(input.compressed2.y), f32((flags >> 8u) & 255u) / 255.0),
        vec4f(unpackRgb(sdf.x), f32(outline >> 16u) * (opacity / 255.0)),
        vec3f(fromNear, input.splitDirection, f32((outline >> 8u) & 255u) / 255.0),
        BATCH_VALUE
    );
}

fn glyphColor(uv: vec2f, input: VertexOutput, smoothing: f32) -> vec4f {
    let distance = textureSample(atlas, atlasSampler, uv).r;
    let edge = uniforms.parameters.w;
    let outlineWidth = input.parameters.z;
    let fill = smoothstep(edge - smoothing, edge + smoothing, distance);
    let outlineEdge = clamp(edge - outlineWidth, 0.0, edge);
    let outline = smoothstep(outlineEdge - smoothing, outlineEdge + smoothing, distance);
    let color = mix(input.outline, input.color, fill);
    return select(vec4f(input.color.rgb, input.color.a * fill),
                  vec4f(color.rgb, color.a * outline), outlineWidth > 0.0);
}

fn billboardColor(input: VertexOutput) -> vec4f {
    let texel = textureSample(atlas, atlasSampler, input.uv);
    var color = texel * input.color;
    if uniforms.parameters.z != 0.0 {
        let smoothing = max(fwidth(texel.r), 0.00001);
        let offset = 0.354 * (dpdx(input.uv) + dpdy(input.uv));
        color = (glyphColor(input.uv, input, smoothing) +
                 glyphColor(input.uv + offset, input, smoothing) +
                 glyphColor(input.uv - offset, input, smoothing) +
                 glyphColor(input.uv + vec2f(offset.x, -offset.y), input, smoothing) +
                 glyphColor(input.uv + vec2f(-offset.x, offset.y), input, smoothing)) * 0.2;
    }
    if (input.parameters.y < 0.0 && input.position.x > uniforms.viewport.w) ||
       (input.parameters.y > 0.0 && input.position.x < uniforms.viewport.w) {
        discard;
    }
    return color * uniforms.highlight;
}

fn depthAt(input: VertexOutput) -> f32 {
    if uniforms.logarithmicDepth.w == 0.0 {
        return input.position.z;
    }
    if input.parameters.x < 1.0 || input.parameters.x > uniforms.logarithmicDepth.y {
        discard;
    }
    return log2(input.parameters.x) * uniforms.logarithmicDepth.z;
}

fn fragmentColorOutput(input: VertexOutput) -> FragmentOutput {
    let color = billboardColor(input);
    if color.a < 0.005 {
        discard;
    }
    return FragmentOutput(color, depthAt(input));
}

@fragment fn opaque(input: VertexOutput) -> FragmentOutput {
    let color = billboardColor(input);
    if color.a < 0.995 {
        discard;
    }
    return FragmentOutput(color, depthAt(input));
}

fn translucentColorOutput(input: VertexOutput) -> FragmentOutput {
    let color = billboardColor(input);
    if color.a < 0.005 || color.a >= 0.995 {
        discard;
    }
    return FragmentOutput(color, depthAt(input));
}

@fragment fn pick(input: VertexOutput) -> FragmentOutput {
    if billboardColor(input).a < 0.005 {
        discard;
    }
    return FragmentOutput(PICK_COLOR, depthAt(input));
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
