// Eight stable, four-bit radix passes on eye-space Z. Each group ranks its
// 128 elements using one four-word mask per bucket. Equal depths retain the
// original splat order, independent of workgroup scheduling.
@group(0) @binding(0) var<uniform> row: vec4f;
@group(0) @binding(1) var<uniform> shift: u32;
@group(0) @binding(2) var<storage, read> positions: array<f32>;
@group(0) @binding(3) var<storage, read_write> source: array<vec2u>;
@group(0) @binding(4) var<storage, read_write> destination: array<vec2u>;
@group(0) @binding(5) var<storage, read_write> ranks: array<u32>;
@group(0) @binding(6) var<storage, read_write> offsets: array<u32>;
@group(0) @binding(7) var<storage, read_write> indices: array<u32>;
var<workgroup> flags: array<atomic<u32>, 64>;
var<workgroup> totals: array<u32,16>;

@compute @workgroup_size(128)
fn keys(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&source)) { return; }
    let i = id.x * 3u;
    let z = dot(row, vec4f(positions[i], positions[i+1u], positions[i+2u], 1.0));
    let bits = bitcast<u32>(select(z, 0.0, z == 0.0));
    // Map IEEE sign-magnitude to unsigned ascending order.
    let key = bits ^ select(0x80000000u, 0xffffffffu, (bits >> 31u) != 0u);
    source[id.x] = vec2u(key, id.x);
}

@compute @workgroup_size(128)
fn histogram(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32,
             @builtin(workgroup_id) group: vec3u) {
    let valid = id.x < arrayLength(&source);
    let bit = 1u << (local % 32u);
    var bucket = 0u;
    if (valid) {
        bucket = (source[id.x].x >> shift) & 15u;
        atomicOr(&flags[bucket * 4u + local / 32u], bit);
    }
    workgroupBarrier();
    if (local < 16u) {
        var count = 0u;
        for (var j = 0u; j < 4u; j++) {
            count += countOneBits(atomicLoad(&flags[local * 4u + j]));
        }
        offsets[group.x * 16u + local] = count;
    }
    if (valid) {
        var rank = countOneBits(atomicLoad(&flags[bucket * 4u + local / 32u]) & (bit - 1u));
        for (var j = 0u; j < local / 32u; j++) {
            rank += countOneBits(atomicLoad(&flags[bucket * 4u + j]));
        }
        ranks[id.x] = rank;
    }
}

@compute @workgroup_size(16)
fn prefix(@builtin(local_invocation_index) bucket: u32) {
    var count = 0u;
    for (var i = bucket; i < arrayLength(&offsets); i += 16u) {
        let n = offsets[i];
        offsets[i] = count;
        count += n;
    }
    totals[bucket] = count;
    workgroupBarrier();
    var base = 0u;
    for (var j = 0u; j < bucket; j++) { base += totals[j]; }
    for (var i = bucket; i < arrayLength(&offsets); i += 16u) {
        offsets[i] += base;
    }
}

@compute @workgroup_size(128)
fn reorder(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&source)) { return; }
    let item = source[id.x];
    let bucket = (item.x >> shift) & 15u;
    let index = offsets[(id.x / 128u) * 16u + bucket] + ranks[id.x];
    if (shift == 28u) {
        indices[index] = item.y;
    } else {
        destination[index] = item;
    }
}
