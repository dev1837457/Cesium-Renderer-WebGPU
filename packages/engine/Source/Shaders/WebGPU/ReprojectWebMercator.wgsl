struct Reprojection {
    rows: array<vec4f, 16>,
}

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
}

@group(0) @binding(0) var<uniform> reprojection: Reprojection;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var imageSampler: sampler;

@vertex
fn vertex(@location(0) position: vec2f, @builtin(vertex_index) index: u32) -> VertexOutput {
    let row = index / 2u;
    let mercatorT = reprojection.rows[row / 4u][row % 4u];
    var output: VertexOutput;
    output.position = vec4f(position * 2.0 - 1.0, 0.0, 1.0);
    output.uv = vec2f(position.x, 1.0 - mercatorT);
    return output;
}

@fragment
fn fragment(input: VertexOutput) -> @location(0) vec4f {
    return textureSample(image, imageSampler, input.uv);
}
