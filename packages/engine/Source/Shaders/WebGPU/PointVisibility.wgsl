// Preserve source order, including pick IDs and equal-depth ties.
struct Camera {
    projection: mat4x4f,
    view: mat4x4f,
    high: vec4f,
    low: vec4f,
    viewport: vec4f,
}
struct Block {
    bits: vec4u,
    offset: u32,
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> points: array<u32>;
@group(0) @binding(2) var<storage, read_write> blocks: array<Block>;
@group(0) @binding(3) var<storage, read_write> visible: array<u32>;
@group(0) @binding(4) var<storage, read_write> args: vec4u;
var<workgroup> mask: array<atomic<u32>, 4>;

fn position(i: u32) -> vec3f {
    return bitcast<vec3f>(vec3u(points[i], points[i+1u], points[i+2u]));
}

@compute @workgroup_size(128)
fn classify(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
    let stride = u32(camera.viewport.w);
    let base = id.x * stride;
    if (base < arrayLength(&points)) {
        let relative = (position(base) - camera.high.xyz) + (position(base + 3u) - camera.low.xyz);
        let eye = camera.view * vec4f(relative, 1.0);
        let clip = camera.projection * eye;
        // Depth and log-depth depend on the current Cesium sub-frustum.
        let width = bitcast<f32>(points[base+6u]) + 2.0 * bitcast<f32>(points[base+7u]);
        let pad = (max(0.0, width) * camera.viewport.z + 5.0) / camera.viewport.xy;
        if (clip.w > 0.0 && all(abs(clip.xy) <= clip.w * (vec2f(1.0) + pad))) {
            atomicOr(&mask[local / 32u], 1u << (local % 32u));
        }
    }
    workgroupBarrier();
    if (local == 0u) {
        blocks[id.x / 128u].bits = vec4u(atomicLoad(&mask[0]), atomicLoad(&mask[1]),
                                         atomicLoad(&mask[2]), atomicLoad(&mask[3]));
    }
}

var<workgroup> partial: array<u32, 128>;

@compute @workgroup_size(128)
fn prefix(@builtin(local_invocation_index) lane: u32) {
    let size = arrayLength(&blocks);
    let span = (size + 127u) / 128u;
    let end = min(size, (lane + 1u) * span);
    var count = 0u;
    for (var i = lane * span; i < end; i++) {
        blocks[i].offset = count;
        count += dot(countOneBits(blocks[i].bits), vec4u(1u));
    }
    partial[lane] = count;
    workgroupBarrier();
    // Scan the partial totals. Each lane owns a contiguous span of blocks.
    for (var step = 1u; step < 128u; step *= 2u) {
        var addend = 0u;
        if (lane >= step) { addend = partial[lane - step]; }
        workgroupBarrier();
        partial[lane] += addend;
        workgroupBarrier();
    }
    let base = partial[lane] - count;
    for (var i = lane * span; i < end; i++) {
        blocks[i].offset += base;
    }
    if (lane == 127u) { args = vec4u(4u, partial[lane], 0u, 0u); }
}

@compute @workgroup_size(128)
fn compact(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
    let block = blocks[id.x / 128u];
    let lane = local / 32u;
    let bit = 1u << (local % 32u);
    if ((block.bits[lane] & bit) == 0u) { return; }
    var offset = block.offset + countOneBits(block.bits[lane] & (bit - 1u));
    for (var i = 0u; i < lane; i++) {
        offset += countOneBits(block.bits[i]);
    }
    let stride = u32(camera.viewport.w);
    for (var i = 0u; i < stride; i++) {
        visible[offset * stride + i] = points[id.x * stride + i];
    }
}
